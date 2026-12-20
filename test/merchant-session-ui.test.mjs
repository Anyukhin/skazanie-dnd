import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { memoryStorage, merchantSession } from './kit/merchant-session.mjs'

const session = readFileSync(new URL('../src/useGameSession.ts', import.meta.url), 'utf8')
const shop = readFileSync(new URL('../src/MerchantView.tsx', import.meta.url), 'utf8')

test('пропавший ответ после покупки и новые котировки не приводят ко второй покупке', async () => {
  const { context, render } = merchantSession()
  const receipts = new Map()
  const requests = []
  const view = () => ({ merchant: { id: 'shop' }, actor_id: 'hero', expected_state_version: 1 + receipts.size })
  context.transportFetch = async (_url, init) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(init.body)
      requests.push(body)
      receipts.set(body.idempotency_key, body)
      if (requests.length === 1) throw new TypeError('Связь оборвалась после оплаты')
    }
    return { ok: true, json: async () => ({ merchant_view: view(), authoritative_state: context.stateRef.current }) }
  }
  const buy = () => render().buyFromMerchant('shop', 'hero', 'torch', 1)
  await buy()
  await render().loadMerchant('shop', 'hero')
  await buy()
  assert.equal(receipts.size, 1, 'одна покупка даже после обновления витрины')
  assert.deepEqual(requests[1], requests[0], 'повтор несёт прежний ключ и исходную версию цен')
  await buy()
  assert.equal(receipts.size, 2, 'после подтверждения можно сознательно купить второй факел')
})

test('после закрытия витрины восстанавливается лишь та же сделка того же игрока', async () => {
  const window = { localStorage: memoryStorage(), sessionStorage: memoryStorage() }
  const requests = []
  const attempt = async (action, { accountId, campaign, actor = 'hero', merchant = 'shop' } = {}) => {
    const page = merchantSession({ accountId, campaign, window, transportFetch: async (_url, init) => {
      requests.push(JSON.parse(init.body))
      throw new TypeError('Нет ответа')
    } })
    page.context.merchantView = { merchant: { id: merchant }, actor_id: actor, expected_state_version: 12 + requests.length }
    await action(page.render(), merchant, actor)
    return requests.at(-1)
  }
  const buy = (hook, shop, actor) => hook.buyFromMerchant(shop, actor, 'torch', 1)
  const original = await attempt(buy)
  for (const change of [{ accountId: 'other' }, { campaign: 'OTHER' }, { actor: 'ally' }, { merchant: 'another' }]) {
    assert.notEqual((await attempt(buy, change)).idempotency_key, original.idempotency_key)
  }
  for (const action of [
    (hook, shop, actor) => hook.buyFromMerchant(shop, actor, 'torch', 2),
    (hook, shop, actor) => hook.buyFromMerchant(shop, actor, 'rope', 1),
    (hook, shop, actor) => hook.sellToMerchant(shop, actor, 'private-item', 2),
    (hook, shop, actor) => hook.appraiseWithMerchant(shop, actor, 'private-item'),
    (hook, shop, actor) => hook.purchaseMerchantService(shop, actor, 'repair'),
    (hook, shop, actor) => hook.bargainWithMerchant(shop, actor),
  ]) {
    const first = await attempt(action)
    assert.notEqual(first.idempotency_key, original.idempotency_key)
    assert.deepEqual(await attempt(action), first, first.command.command_type)
  }
  assert.deepEqual(await attempt(buy), original, 'возврат после смены героя, кампании и аккаунта')
  assert.equal(new Set(requests.map((request) => request.idempotency_key)).size, 11)
  for (const storage of [window.localStorage, window.sessionStorage]) {
    assert.doesNotMatch(JSON.stringify([...storage.entries]), /account-a|OLD|hero|ally|shop|private-item|torch|repair|command_type/u)
  }
})

test('оборванный ответ не снимает ожидание, явный отказ сохраняет причину и разрешает новую попытку', async () => {
  const requests = []
  const replies = [
    [502, { error: 'Ошибка сервера' }],
    [200, null],
    [400, { error: 'Сбой при сохранении проекции' }],
    [400, { code: 'EVENT_STORE_ERROR', error: 'Сбой хранилища после записи' }],
    [401, { error: 'Сеанс завершён' }],
    [403, { code: 'ACTOR_FORBIDDEN', error: 'Герой недоступен' }],
    [429, { code: 'MERCHANT_RATE_LIMITED', error: 'Слишком часто' }],
    [400, { code: 'INSUFFICIENT_FUNDS', error: 'Не хватает монет' }],
    [409, { code: 'STATE_VERSION_CONFLICT', error: 'Котировки обновились' }],
    [409, { code: 'STATE_VERSION_CONFLICT', error: 'Котировки обновились' }],
  ]
  const { render, context, writes } = merchantSession({ transportFetch: async (_url, init) => {
    const [status, result] = replies[requests.length]
    requests.push(JSON.parse(init.body))
    return { status, ok: status === 200, json: async () => result }
  } })
  for (let index = 0; index < replies.length; index += 1) {
    context.merchantView.expected_state_version += 1
    await render().buyFromMerchant('shop', 'hero', 'torch', 1)
    if (replies[index][1]?.code !== 'STATE_VERSION_CONFLICT') assert.deepEqual(requests[index], requests[0])
    if (replies[index][1]?.code === 'INSUFFICIENT_FUNDS') assert.equal(writes.findLast(([name]) => name === 'setMerchantError')[1], 'Не хватает монет')
    if (replies[index][1]?.code === 'STATE_VERSION_CONFLICT') {
      assert.notEqual(requests[index].idempotency_key, requests[index - 1].idempotency_key)
      assert.equal(requests[index].command.expected_state_version, context.merchantView.expected_state_version)
    }
  }
})

test('две вкладки повторяют одну сделку, поздний ответ не сбрасывает следующую', async () => {
  const localStorage = memoryStorage()
  const tab = () => ({ localStorage, sessionStorage: memoryStorage() })
  const first = tab()
  const second = tab()
  const requests = []
  let release
  let reportSent
  const sent = new Promise((resolve) => { reportSent = resolve })
  const held = new Promise((resolve) => { release = resolve })
  const buy = (window, version, reply) => {
    const { render, context } = merchantSession({ window, transportFetch: async (_url, init) => {
      requests.push(JSON.parse(init.body))
      if (reply === 'held') { reportSent(); await held }
      if (reply === 'lost') throw new TypeError('Потерян ответ')
      return { ok: true, json: async () => ({ merchant_view: context.merchantView, authoritative_state: context.stateRef.current }) }
    } })
    context.merchantView.expected_state_version = version
    return render().buyFromMerchant('shop', 'hero', 'torch', 1)
  }
  const pending = buy(first, 1, 'held')
  await sent
  await buy(second, 2, 'ok')
  assert.deepEqual(requests[1], requests[0])
  await buy(second, 2, 'lost')
  assert.notEqual(requests[2].idempotency_key, requests[0].idempotency_key)
  release()
  await pending
  await buy(tab(), 3, 'ok')
  assert.deepEqual(requests[3], requests[2])
  await buy(second, 3, 'ok')
  assert.deepEqual(requests[4], requests[2], 'вкладка с потерянным ответом сохраняет свой повтор')
})

test('по HTTP без Web Locks и Web Crypto два окна с пустым хранилищем получают один ключ на версию цен', async () => {
  const buy = async (version) => {
    let request
    const page = merchantSession({
      window: { localStorage: memoryStorage(), sessionStorage: memoryStorage() },
      transportFetch: async (_url, init) => { request = JSON.parse(init.body); throw new TypeError('Нет ответа') },
    })
    page.context.merchantView.expected_state_version = version
    await page.render().buyFromMerchant('shop', 'hero', 'torch', 1)
    return request.idempotency_key
  }
  const [first, concurrent] = await Promise.all([buy(2), buy(2)])
  assert.equal(first, concurrent)
  assert.notEqual(await buy(3), first)
})

test('если браузер не разрешил запомнить сделку, нет ни POST, ни ложного ожидания', async () => {
  for (const unavailable of ['localStorage', 'sessionStorage']) {
    const window = { localStorage: memoryStorage(), sessionStorage: memoryStorage() }
    window[unavailable].setItem = () => { throw new Error('Хранилище недоступно') }
    let sent = false
    const page = merchantSession({ window, transportFetch: async () => { sent = true } })
    await page.render().buyFromMerchant('shop', 'hero', 'torch', 1)
    assert.equal(sent, false)
    assert.match(page.writes.findLast(([name]) => name === 'setMerchantError')[1], /номер сделки.*не отправлен/u)
    assert.equal(window.localStorage.entries.size + window.sessionStorage.entries.size, 0)
    assert.equal(page.context.merchantBusyRef.current, false)
  }
})

for (const method of ['loadMerchant', 'executeMerchantCommand']) {
  for (const ok of [true, false]) {
    test(`${method}: ответ прежнего посещения кампании не меняет новую витрину (${ok ? 'успех' : 'отказ'})`, async () => {
      const { context, hook, writes, sent, respond } = merchantSession()
      const pending = method === 'loadMerchant'
        ? hook.loadMerchant('shop', 'hero')
        : hook.buyFromMerchant('shop', 'hero', 'torch', 1)
      await sent
      // В том числе возвращение в ту же кампанию: одного сравнения sessionCode мало.
      context.merchantEpoch.current += 1
      context.merchantBusyRef.current = true
      writes.length = 0
      respond({ ok, status: ok ? 200 : 409, json: async () => ({
        merchant_view: context.merchantView, room_version: 9, authoritative_state: { sessionCode: 'OLD' },
      }) })
      await pending
      assert.deepEqual(writes, [])
      assert.equal(context.roomVersion.current, 1)
      assert.equal(context.merchantBusyRef.current, true, 'старый finally не снимает блокировку нового запроса')
    })
  }
}

test('свежий ответ торговли применяется к своей кампании', async () => {
  const { context, hook, writes, respond } = merchantSession()
  const pending = hook.loadMerchant('shop', 'hero')
  respond({ ok: true, json: async () => ({ merchant_view: context.merchantView, room_version: 2, authoritative_state: { sessionCode: 'OLD' } }) })
  await pending
  assert.equal(context.roomVersion.current, 2)
  assert.ok(writes.some(([name]) => name === 'applyRemote'))
  assert.ok(writes.some(([name, view]) => name === 'setMerchantView' && view === context.merchantView))
  assert.equal(context.merchantBusyRef.current, false)
  const switchSource = session.slice(session.indexOf('  const switchCampaign ='), session.indexOf('  const loadMerchant ='))
  assert.match(switchSource, /merchantEpoch\.current \+= 1/u)
})

test('открытие обновляет котировки один раз, ответ сделки не вызывает лишний GET', () => {
  const start = shop.indexOf('    const autoLoadKey =')
  const end = shop.indexOf('  }, [busy,', start)
  assert.ok(start > 0 && end > start)
  const runEffect = new Function('sceneLocation', 'stateVersion', 'merchant', 'player', 'lastAutoLoadKey', 'busy', 'onLoad', 'viewMatchesContext', shop.slice(start, end))
  const loaded = []
  const cursor = { current: '' }
  const tick = (version, matches, busy = false) => runEffect('Рынок', version, { id: 'shop' }, { id: 'hero' }, cursor, busy, (...args) => loaded.push(args), matches)
  tick(1, true)
  tick(1, true)
  tick(2, true)
  assert.equal(loaded.length, 1, 'котировка после сделки уже свежая')
  tick(3, false, true)
  assert.equal(loaded.length, 1)
  tick(3, false)
  assert.deepEqual(loaded, [['shop', 'hero'], ['shop', 'hero']], 'чужое изменение требует обновления')
})

test('распроданный товар называется «Нет в наличии», а не «Нет котировки»', () => {
  // Плейтест 2026-10-04, MP-01: второй игрок видел у распроданного товара
  // «Нет котировки» и «Торговец пока не назвал цену» даже после обновления.
  const line = shop.split('\n').find((candidate) => candidate.includes('const stateLabel = soldOut'))
  assert.ok(line, 'статус карточки покупки не найден')
  const stateLabel = new Function('soldOut', 'tradeRefusal', 'quote', 'purchaseMax', 'stockAvailable', `${line.trim()}; return stateLabel`)
  assert.equal(stateLabel(true, '', undefined, 0, 0), 'Нет в наличии')
  assert.equal(stateLabel(true, 'Розыск', undefined, 0, 0), 'Нет в наличии')
  assert.equal(stateLabel(false, 'Розыск', { can_afford: true }, 0, 3), 'Отказано')
  assert.equal(stateLabel(false, '', undefined, 3, 3), 'Нет котировки')
  assert.equal(stateLabel(false, '', { can_afford: false }, 0, 3), 'Недостаточно монет')
  assert.equal(stateLabel(false, '', { can_afford: true }, 3, 3), '3 в наличии')
  assert.match(shop, /if \(soldOut\) return <div className="merchant-no-quote">Товар распродан<\/div>/u)
  assert.match(shop, /<QuoteBreakdown quote=\{quote\} quantity=\{quantity\} direction="buy" soldOut=\{soldOut\} \/>/u)
  assert.match(shop, /\{soldOut \? 'Нет в наличии' : !quote \? 'Нет котировки'/u)
})
