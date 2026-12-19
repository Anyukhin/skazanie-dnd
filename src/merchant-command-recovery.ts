export type MerchantCommand =
  | { command_type: 'BarterItems'; actor_id: string; offer: Array<{ item_id: string; quantity: number }>; request: Array<{ stock_id: string; quantity: number }>; gold_cp: number; expected_payout_cp?: number }
  | { command_type: 'BargainWithMerchant'; actor_id: string }
  | { command_type: 'BuyItem'; actor_id: string; stock_id: string; quantity: number }
  | { command_type: 'SellItem'; actor_id: string; item_id: string; quantity: number }
  | { command_type: 'AppraiseItem'; actor_id: string; item_id: string }
  | { command_type: 'PurchaseMerchantService'; actor_id: string; service_id: string }

type PendingTrade = {
  requestId: string
  expectedStateVersion: number
}

// Маршрут торговли может вернуть 400 и при сбое хранилища после commit.
// Только отказ правила (sk-rules/validate/trade.rs) закрывает попытку.
const tradeRefusals = new Set([
  'INVALID_BARTER_PAYMENT', 'INVALID_BARTER_ITEMS', 'DUPLICATE_BARTER_ITEM', 'BARTER_PRICE_MISMATCH', 'INVALID_TRANSACTION_TOTAL',
  'ACTOR_DEFEATED', 'APPRAISAL_NOT_REQUIRED', 'BARGAIN_ALREADY_RESOLVED', 'CARRYING_CAPACITY_EXCEEDED',
  'COMBAT_ACTIVE', 'CURRENCY_LIMIT_EXCEEDED', 'EXPECTED_STATE_VERSION_REQUIRED', 'INSUFFICIENT_FUNDS',
  'INSUFFICIENT_ITEMS', 'INSUFFICIENT_MERCHANT_FUNDS', 'INSUFFICIENT_STOCK', 'INVALID_QUANTITY',
  'INVENTORY_FULL', 'INVENTORY_QUANTITY_EXCEEDED', 'ITEM_ALREADY_APPRAISED', 'ITEM_ATTUNED',
  'ITEM_EQUIPPED', 'ITEM_NOT_APPRAISABLE', 'ITEM_NOT_SELLABLE', 'MERCHANT_NOT_PRESENT',
  'MERCHANT_PURSE_LIMIT_EXCEEDED', 'MERCHANT_STOCK_FULL', 'MERCHANT_UNAVAILABLE', 'PRICE_UNAVAILABLE',
  'SERVICE_NOT_FOUND', 'SERVICE_REFUSED_BY_REPUTATION', 'SERVICE_UNAVAILABLE', 'STOCK_LIMIT_EXCEEDED',
])

export function merchantCommandRejected(status: number, code: string | undefined, retry: boolean) {
  if (!code) return false
  // Доступ к герою и наличие торговца проверяются до поиска прежней сделки.
  if (status === 403 || (status === 404 && code === 'MERCHANT_NOT_FOUND')) return !retry
  if (status === 409) return code === 'STATE_VERSION_CONFLICT' || code === 'IDEMPOTENCY_CONFLICT'
  if (status === 404) return code === 'STOCK_NOT_FOUND' || code === 'ITEM_NOT_FOUND'
  return status === 400 && tradeRefusals.has(code)
}

async function fingerprint(browser: Window, fields: unknown[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(fields))
  if (browser.crypto?.subtle) {
    const digest = await browser.crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  }
  // В локальной сети по HTTP нет SubtleCrypto. FNV-1a 128 нужен лишь
  // для поиска записи, права и совпадение команды проверяет сервер.
  let hash = 0x6c62272e07bb014262b821756295c58dn
  for (const byte of bytes) hash = BigInt.asUintN(128, (hash ^ BigInt(byte)) * 0x1000000000000000000013bn)
  return hash.toString(16).padStart(32, '0')
}

async function merchantPrefix(browser: Window, accountId: string, campaignId: string, merchantId: string, actorId: string) {
  const scope = await fingerprint(browser, [accountId, campaignId.toUpperCase(), merchantId, actorId])
  return `skazanie-merchant-v1:${scope}:`
}

/** После обновления цен из потока не теряем подсказку о пропавшем ответе. */
export async function hasPendingMerchantCommand(browser: Window, accountId: string, campaignId: string, merchantId: string, actorId: string) {
  try {
    const prefix = await merchantPrefix(browser, accountId, campaignId, merchantId, actorId)
    const tab = browser.sessionStorage
    for (let index = 0; index < tab.length; index += 1) {
      if (tab.key(index)?.startsWith(prefix)) return true
    }
  } catch { /* Посмотреть цены можно и без доступа к хранилищу. */ }
  return false
}

function readTrade(storage: Storage, key: string): PendingTrade | null {
  const raw = storage.getItem(key)
  if (!raw) return null
  const value = JSON.parse(raw)
  if (typeof value?.requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/u.test(value.requestId)
    || !Number.isSafeInteger(value.expectedStateVersion) || value.expectedStateVersion < 0) {
    throw new Error('Повреждён номер сделки')
  }
  return { requestId: value.requestId, expectedStateVersion: value.expectedStateVersion }
}

/**
 * Номер и исходную версию цен записываем до POST. Восстановление возможно
 * только при явном повторе того же действия. В хранилище не попадают ни
 * сама команда, ни идентификаторы участников, ни содержимое комнаты.
 */
export async function beginMerchantCommand(
  browser: Window,
  intent: { accountId: string; campaignId: string; merchantId: string; command: MerchantCommand },
  expectedStateVersion: number,
  newKey: () => string,
) {
  const { accountId, campaignId, merchantId, command } = intent
  if (!accountId || !campaignId) throw new Error('Сначала войдите в кампанию.')
  try {
    const prefix = await merchantPrefix(browser, accountId, campaignId, merchantId, command.actor_id)
    const intentId = await fingerprint(browser, [accountId, campaignId.toUpperCase(), merchantId, command])
    const key = prefix + intentId
    const { localStorage: shared, sessionStorage: tab } = browser
    // Блокировка нужна лишь на время чтения и записи, без ожидания HTTP.
    const locked = async <T>(run: () => T) => browser.navigator?.locks
      ? browser.navigator.locks.request(key, run)
      : run()
    return await locked(() => {
      // Подтверждение в другом окне не должно лишить эту вкладку повтора,
      // если именно её ответ потерян. Старая вкладка не затирает новую сделку.
      const active = readTrade(shared, key)
      const previous = readTrade(tab, key)
      // Без Web Locks две вкладки могут одновременно увидеть пустой слот.
      // Одно намерение по одной версии цен тогда получает одинаковый номер.
      // Подтверждённая сделка продвигает версию, следующая получит другой.
      const pending = previous ?? active ?? {
        requestId: browser.navigator?.locks ? newKey() : `merchant-${intentId}-${expectedStateVersion}`,
        expectedStateVersion,
      }
      const value = JSON.stringify(pending)
      if (!previous) tab.setItem(key, value)
      try {
        if (!active) shared.setItem(key, value)
      } catch (error) {
        if (!previous) tab.removeItem(key)
        throw error
      }
      return {
        ...pending,
        retry: Boolean(previous || active),
        finish: () => locked(() => {
          for (const storage of [shared, tab]) {
            if (readTrade(storage, key)?.requestId === pending.requestId) storage.removeItem(key)
          }
        }),
      }
    })
  } catch {
    throw new Error('Не удалось сохранить номер сделки. Разрешите сайту хранить данные в браузере. Запрос не отправлен.')
  }
}
