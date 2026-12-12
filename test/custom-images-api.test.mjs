import { addPlayer, createCampaign, expectStatus, registerUser, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { auditStorage } from './kit/rooms.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { deflateSync } from 'node:zlib'

// Свои картинки (этап В5 плана docs/vision-plan.md): игрок загружает портрет
// своего героя и картинку своей вещи, второй игрок видит адрес в проекции и
// получает файл; чужой герой — 403, подделка и битый файл — 400; повтор
// ключа, «вернуть прежнюю», перезапуск и аудит хранилища.

const CODE = 'CUSTOM-IMAGES'

// Тестовые картинки собираются здесь байтами: бинарных файлов в репозитории нет.
const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})
function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
function chunk(kind, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(kind, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}
function png(width, height, [r, g, b], extra = []) {
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) raw.set([r, (g + x) & 0xff, (b + y) & 0xff], y * (width * 3 + 1) + 1 + x * 3)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), ...extra, chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const hero = (id, x) => ({
  id, name: id, character: id, characterClass: 'fighter', level: 3,
  hp: 30, maxHp: 30, armor: 15, speed: 30, proficiency: 2,
  abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
  inventory: [{ id: `${id}-sword`, name: id === 'hero-a' ? 'Меч' : 'Кинжал', type: 'weapon', quantity: 1, weight: 3, description: 'Меч', properties: '', rarity: 'обычный', equipped: false }],
  portrait: '/assets/party-portraits.png', portraitPosition: '0% 0%',
  x, y: 2,
})

function imagePath(target, heroId, itemId, key) {
  const params = new URLSearchParams({ target, ...(heroId ? { hero_id: heroId } : {}), ...(itemId ? { item_id: itemId } : {}), ...(key ? { idempotency_key: key } : {}) })
  return `/api/campaigns/${CODE}/custom-images?${params}`
}

async function upload(client, { target = 'hero', heroId, itemId, key, bytes, method = 'POST' }) {
  const response = await client.fetch(imagePath(target, heroId, itemId), {
    method,
    headers: { 'Content-Type': 'image/png', ...(key ? { 'X-Idempotency-Key': key } : {}) },
    ...(bytes ? { body: bytes } : {}),
  })
  const text = await response.text()
  let body = null
  try { body = text ? JSON.parse(text) : null } catch { /* сырой ответ — в тексте */ }
  return { status: response.status, body, text }
}

const room = async (client) => expectStatus(await client.get(`/api/rooms/${CODE}`)).state
const heroIn = (state, id) => state.players.find((player) => player.id === id)
const itemIn = (state, heroId, itemId) => heroIn(state, heroId).inventory.find((item) => item.id === itemId)

test('свой портрет и картинка вещи: права, проверка файла, видимость второму игроку, повтор, возврат и перезапуск', { timeout: runnerTimeout(120_000) }, async (t) => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-custom-images-api-' })
  const { client: gm } = await setupAdmin(server)
  await createCampaign(gm, { code: CODE, name: 'Свои картинки', state: {
    sessionCode: CODE, campaign: 'Свои картинки', partyMemberIds: ['hero-a', 'hero-b'], activePlayerId: 'hero-a',
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    players: [hero('hero-a', 1), hero('hero-b', 2)], enemies: [],
    scene: { turn: 1, title: 'Двор', location: 'Двор' }, engine_mode: 'enforce',
  } })
  const a = await addPlayer(server, gm, CODE, { heroIds: ['hero-a'] })
  const b = await addPlayer(server, gm, CODE, { heroIds: ['hero-b'] })
  const outsider = await registerUser(server)

  const portrait = png(96, 96, [200, 40, 40], [chunk('tEXt', Buffer.from('Comment\0GPS 55.75N 37.61E'))])
  const uploaded = await upload(a.client, { heroId: 'hero-a', key: 'portrait-a-1', bytes: portrait })
  assert.equal(uploaded.status, 200, uploaded.text.slice(0, 600))
  const image = uploaded.body.image
  assert.equal(image.mime, 'image/png')
  assert.equal(image.width, 96)
  assert.match(image.hash, /^[0-9a-f]{64}$/u)
  assert.equal(image.url, `/api/campaigns/${CODE}/custom-images/${image.hash}`)
  assert.equal(heroIn(uploaded.body.state, 'hero-a').portrait, image.url)
  assert.equal(heroIn(uploaded.body.state, 'hero-a').portraitCustom, true)
  const picker = async client => expectStatus(await client.get('/api/campaigns?view=picker')).campaigns.find(card => card.code === CODE)
  const mine = await picker(a.client)
  assert.equal(mine.ownHeroes[0].portrait, image.url)
  assert.equal(mine.ownHeroes[0].portraitCustom, true)
  assert.equal(JSON.stringify(await picker(b.client)).includes(image.url), false)
  assert.equal(await picker(outsider.client), undefined)

  // Второй игрок видит адрес в проекции и получает файл — уже без EXIF/текста.
  const seen = heroIn(await room(b.client), 'hero-a')
  assert.equal(seen.portrait, image.url)
  assert.equal(seen.portraitPosition, 'center')
  const file = await b.client.fetch(image.url)
  assert.equal(file.status, 200)
  assert.equal(file.headers.get('content-type'), 'image/png')
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff')
  assert.match(file.headers.get('cache-control'), /private.*no-cache/u)
  const served = Buffer.from(await file.arrayBuffer())
  assert.equal(served.length, image.bytes)
  assert.ok(!served.includes(Buffer.from('GPS')), 'текстовый блок снят')
  assert.deepEqual(served.subarray(0, 8), portrait.subarray(0, 8))
  const cached = await b.client.fetch(image.url, { headers: { 'If-None-Match': file.headers.get('etag') } })
  assert.equal(cached.status, 304)
  // Чужому кампании файл не отдаётся; хеш, которого нет в проекции, — 404.
  assert.equal((await outsider.client.fetch(image.url)).status, 403)
  assert.equal((await b.client.fetch(`/api/campaigns/${CODE}/custom-images/${'0'.repeat(64)}`)).status, 404)
  assert.equal((await b.client.fetch(`/api/campaigns/${CODE}/custom-images/..%2F..%2Fskazanie.sqlite`)).status, 404)

  // Даже если при создании другой кампании импортирован адрес с тем
  // же хешем, такой файл в другую кампанию никто не загружал.
  const secondCode = 'ART-COPY'
  const copied = { ...image, url: image.url.replace(CODE, secondCode) }
  await createCampaign(gm, { code: secondCode, state: {
    sessionCode: secondCode, campaign: 'Копия', partyMemberIds: ['hero-a'], activePlayerId: 'hero-a',
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    players: [hero('hero-a', 1)], enemies: [], scene: { turn: 1, title: 'Двор', location: 'Двор' },
    mechanics: { custom_images: { heroes: { 'hero-a': copied } } },
  } })
  assert.equal((await gm.fetch(copied.url)).status, 404)

  // Права: чужой герой и чужая вещь — 403; посторонний — 403.
  const foreign = await upload(b.client, { heroId: 'hero-a', key: 'b-takes-a', bytes: png(64, 64, [0, 0, 255]) })
  assert.equal(foreign.status, 403, foreign.text)
  assert.equal(foreign.body.code, 'CUSTOM_IMAGE_FORBIDDEN')
  const foreignItem = await upload(b.client, { target: 'item', itemId: 'hero-a-sword', key: 'b-takes-sword', bytes: png(64, 64, [0, 0, 255]) })
  assert.equal(foreignItem.status, 403, foreignItem.text)
  assert.equal((await upload(outsider.client, { heroId: 'hero-a', key: 'outsider', bytes: png(64, 64, [0, 0, 255]) })).status, 403)

  // Файл проверяется по байтам: HTML и SVG с расширением .png, битый PNG, малый размер.
  const refused = async (bytes, code, status = 400) => {
    const result = await upload(a.client, { heroId: 'hero-a', key: `bad-${code}-${bytes.length}`, bytes })
    assert.equal(result.status, status, result.text)
    assert.equal(result.body.code, code)
  }
  await refused(Buffer.from('<!DOCTYPE html><html><script>alert(1)</script></html>'), 'CUSTOM_IMAGE_TYPE_UNSUPPORTED')
  await refused(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), 'CUSTOM_IMAGE_TYPE_UNSUPPORTED')
  await refused(png(96, 96, [1, 2, 3]).subarray(0, 60), 'CUSTOM_IMAGE_CORRUPT')
  await refused(png(16, 16, [1, 2, 3]), 'CUSTOM_IMAGE_TOO_SMALL')
  await refused(Buffer.alloc(2 * 1024 * 1024 + 10, 1), 'CUSTOM_IMAGE_TOO_LARGE', 413)
  assert.equal((await upload(a.client, { heroId: 'hero-a', bytes: png(64, 64, [9, 9, 9]) })).body.code, 'IDEMPOTENCY_KEY_REQUIRED')
  assert.equal(heroIn(await room(b.client), 'hero-a').portrait, image.url, 'отказы ничего не записали')

  // Повтор ключа — тот же коммит; тот же ключ с другим файлом — 409.
  const version = expectStatus(await gm.get(`/api/rooms/${CODE}`)).version
  const retry = await upload(a.client, { heroId: 'hero-a', key: 'portrait-a-1', bytes: portrait })
  assert.equal(retry.status, 200, retry.text)
  assert.equal(retry.body.duplicate, true)
  assert.equal(expectStatus(await gm.get(`/api/rooms/${CODE}`)).version, version)
  const conflict = await upload(a.client, { heroId: 'hero-a', key: 'portrait-a-1', bytes: png(64, 64, [0, 255, 0]) })
  assert.equal(conflict.status, 409, conflict.text)
  assert.equal(conflict.body.code, 'IDEMPOTENCY_CONFLICT')

  const wrongTarget = await upload(a.client, { target: 'item', itemId: 'hero-a-sword', key: 'portrait-a-1', bytes: portrait })
  assert.equal(wrongTarget.status, 409, wrongTarget.text)
  assert.equal(wrongTarget.body.code, 'IDEMPOTENCY_CONFLICT')

  // Картинка своей вещи — игроку; ведущему — любой вещи.
  const sword = await upload(a.client, { target: 'item', itemId: 'hero-a-sword', key: 'sword-a', bytes: png(128, 64, [10, 200, 10]) })
  assert.equal(sword.status, 200, sword.text)
  const shield = await upload(gm, { target: 'item', itemId: 'hero-b-sword', key: 'gm-sword-b', bytes: png(64, 128, [10, 10, 200]) })
  assert.equal(shield.status, 200, shield.text)
  const seenByB = await room(b.client)
  assert.equal(itemIn(seenByB, 'hero-a', 'hero-a-sword').image, sword.body.image.url)
  assert.equal(itemIn(seenByB, 'hero-a', 'hero-a-sword').imageCustom, true)
  assert.equal(itemIn(seenByB, 'hero-b', 'hero-b-sword').image, shield.body.image.url)
  assert.equal((await b.client.fetch(sword.body.image.url)).status, 200)

  // Сервер при передаче выдаёт вещи новый id. Картинка и право менять её
  // переходят новому хозяину вместе с вещью.
  expectStatus(await sendCommand(a.client, CODE, 'give-sword', {
    command_type: 'TransferItem', actor_id: 'hero-a', item_id: 'hero-a-sword', recipient_id: 'hero-b', quantity: 1,
  }))
  const given = heroIn(await room(b.client), 'hero-b').inventory.find((item) => item.image === sword.body.image.url)
  assert.ok(given?.id && given.id !== 'hero-a-sword', 'картинка перешла на новый экземпляр')
  const beforeRetry = expectStatus(await gm.get(`/api/rooms/${CODE}`)).version
  const oldUpload = { target: 'item', itemId: 'hero-a-sword', key: 'sword-a', bytes: png(128, 64, [10, 200, 10]) }
  for (const heroId of [undefined, 'hero-a']) {
    const replay = await upload(a.client, { ...oldUpload, heroId })
    assert.equal(replay.status, 200, replay.text)
    assert.equal(replay.body.duplicate, true)
    assert.equal(itemIn(replay.body.state, 'hero-b', given.id).image, sword.body.image.url)
  }
  assert.equal((await upload(a.client, { ...oldUpload, bytes: portrait })).status, 409)
  assert.equal((await upload(gm, oldUpload)).status, 409)
  assert.equal(expectStatus(await gm.get(`/api/rooms/${CODE}`)).version, beforeRetry)
  const former = await upload(a.client, { target: 'item', itemId: given.id, key: 'former', method: 'DELETE' })
  assert.equal(former.status, 403, former.text)

  // «Вернуть прежнюю»: портрет листа отряда; старый адрес больше не отдаётся.
  const reset = await upload(a.client, { heroId: 'hero-a', key: 'portrait-a-reset', method: 'DELETE' })
  assert.equal(reset.status, 200, reset.text)
  assert.equal(reset.body.image, null)
  const restored = heroIn(await room(b.client), 'hero-a')
  assert.equal(restored.portrait, '/assets/party-portraits.png')
  assert.equal(restored.portraitCustom, undefined)
  assert.equal((await b.client.fetch(image.url, { headers: { 'If-None-Match': file.headers.get('etag') } })).status, 404)
  const lateRetry = await upload(a.client, { heroId: 'hero-a', key: 'portrait-a-1', bytes: portrait })
  assert.equal(lateRetry.body.duplicate, true)
  assert.equal(lateRetry.body.image.url, image.url)
  assert.equal(heroIn(lateRetry.body.state, 'hero-a').portrait, restored.portrait, 'поздний повтор не возвращает снятый портрет')
  assert.equal((await b.client.fetch(image.url)).status, 404)
  const nothing = await upload(a.client, { heroId: 'hero-a', key: 'portrait-a-reset-again', method: 'DELETE' })
  assert.equal(nothing.status, 400, nothing.text)
  assert.equal(nothing.body.code, 'CUSTOM_IMAGE_ABSENT')

  // Ведущий меняет портрет чужого героя; перезапуск и replay его сохраняют.
  const gmPortrait = await upload(gm, { heroId: 'hero-b', key: 'gm-portrait-b', bytes: png(80, 80, [120, 60, 30]) })
  assert.equal(gmPortrait.status, 200, gmPortrait.text)
  await server.restart()
  const after = await room(a.client)
  assert.equal(heroIn(after, 'hero-b').portrait, gmPortrait.body.image.url)
  assert.equal(itemIn(after, 'hero-b', given.id).image, sword.body.image.url)
  const resetItem = await upload(b.client, { target: 'item', itemId: given.id, key: 'reset-item', method: 'DELETE' })
  assert.equal(resetItem.status, 200, resetItem.text)
  assert.equal((await a.client.fetch(sword.body.image.url)).status, 404)
  const afterFile = await a.client.fetch(gmPortrait.body.image.url)
  assert.equal(afterFile.status, 200)
  assert.equal(afterFile.headers.get('content-type'), 'image/png')
  await server.stop()
  const audit = await auditStorage(server)
  assert.deepEqual(audit.blockers, [], JSON.stringify(audit.blockers).slice(0, 800))
})
