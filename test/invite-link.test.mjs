import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [invite] } = await compileClientModules(['src/invite-link.ts'])

test('персональная ссылка отделена от обычной и не отправляет секрет в запросе страницы', () => {
  const origin = 'https://world.example.org'
  const token = 'A_0-'.repeat(10) + 'abc'
  const link = new URL(invite.recoveryLink(origin, 'local-2', token))
  assert.equal(link.search, '?room=local-2')
  assert.equal(invite.readInvitation(link), null)
  assert.deepEqual(invite.readRecovery(link), { room: 'LOCAL-2', token })
  assert.equal(invite.readRecovery(new URL(invite.inviteLink(origin, 'local-2', token))), null)
  for (const suffix of ['#return=', '#return=' + token, '?room=ABC#return=x', '?room=ABC#return=' + token + '&invite=x']) {
    assert.deepEqual(invite.readRecovery(new URL(origin + suffix)), { room: '', token: '' })
  }
})

test('локальный адрес узнаётся: по нему друзья извне не войдут', () => {
  for (const host of ['localhost', 'LOCALHOST', 'game.localhost', '127.0.0.1', '127.8.8.8', '[::1]', '10.0.0.5', '192.168.1.20', '172.16.0.1', '172.31.255.1', '169.254.3.3', '0.0.0.0']) {
    assert.equal(invite.isLocalHost(host), true, host)
  }
  for (const host of ['skazanie.example.org', 'abc.a.pinggy.link', '8.8.8.8', '172.32.0.1', '192.169.1.1', '11.0.0.1']) {
    assert.equal(invite.isLocalHost(host), false, host)
  }
})

test('адрес для друзей: схема и узел, без пути; локальное и мусор — отказ', () => {
  assert.equal(invite.publicOriginFrom('  https://abc.a.pinggy.link/?room=X#invite=1 '), 'https://abc.a.pinggy.link')
  assert.equal(invite.publicOriginFrom('abc.a.pinggy.link'), 'https://abc.a.pinggy.link', 'без схемы — https')
  assert.equal(invite.publicOriginFrom('http://play.example.org:8787/x'), 'http://play.example.org:8787')
  for (const bad of ['', '   ', 'localhost:8787', 'http://127.0.0.1:8787', 'http://192.168.1.5:8787', 'ftp://example.org', 'просто текст', 'javascript:alert(1)']) {
    assert.equal(invite.publicOriginFrom(bad), null, bad)
  }
})

test('ссылка: комната в запросе, секрет — во фрагменте', () => {
  const link = invite.inviteLink('https://abc.a.pinggy.link', 'WORLD-1 A', 'to/ken+1')
  assert.equal(link, 'https://abc.a.pinggy.link?room=WORLD-1%20A#invite=to%2Fken%2B1')
  const url = new URL(link)
  assert.equal(url.searchParams.get('room'), 'WORLD-1 A')
  assert.equal(url.search.includes('ken'), false, 'секрет не уходит на сервер с запросом страницы')
})

test('гостевой вход требует комнаты и непустого приглашения во фрагменте', () => {
  const origin = 'http://127.0.0.1:18846'
  const url = new URL(invite.inviteLink(origin, 'local-2', 'token/+1'))
  assert.equal(url.origin, origin)
  assert.deepEqual(invite.readInvitation(url), { room: 'LOCAL-2', token: 'token/+1' })
  for (const suffix of ['', '?room=X', '#invite=x', '?room=X&invite=x', '?room=X#invite=', '?room=%20#invite=x']) {
    assert.equal(invite.readInvitation(new URL(origin + suffix)), null, suffix)
  }
})

test('подсказка про другой браузер на том же компьютере относится только к loopback', () => {
  for (const host of ['localhost', 'game.localhost', '127.0.0.1', '127.1.2.3', '[::1]']) assert.ok(invite.isLoopback(host), host)
  for (const host of ['192.168.1.1', '10.0.0.1', '0.0.0.0', 'example.org', '127.0.0.999']) assert.ok(!invite.isLoopback(host), host)
})
