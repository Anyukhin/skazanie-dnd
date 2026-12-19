import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ initialSession }, { AuthScreen }] } = await compileClientModules(['src/auth-client.ts', 'src/AuthScreen.tsx'])

test('ярлык очищается до сети, вход владельца общий для повторных монтирований', async t => {
  globalThis.location = new URL('http://localhost/#owner=test%2Bkey')
  globalThis.history = { replaceState: (_, __, path) => { location.href = new URL(path, location).href } }
  globalThis.window = { confirm: () => false }
  t.after(() => { delete globalThis.location; delete globalThis.history; delete globalThis.window })
  const guest = { role: 'player', guest: true }
  const admin = { role: 'admin' }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(location.hash, '')
    calls.push(path)
    if (path === '/api/auth/me') return Response.json({ user: guest, friendsMode: true })
    assert.equal(options.method, 'POST')
    assert.deepEqual(JSON.parse(options.body), { key: 'test+key' })
    return Response.json({ user: admin })
  })
  assert.deepEqual((await initialSession()).user, guest)
  assert.deepEqual(calls, ['/api/auth/me'])
  window.confirm = () => true
  location.hash = '#owner=test%2Bkey'
  const session = initialSession()
  for (const result of await Promise.all([session, session])) assert.deepEqual(result.user, admin)
  assert.deepEqual(calls, ['/api/auth/me', '/api/auth/me', '/api/auth/owner'])
  location.hash = '#owner=test%2Bkey&invite=abc'
  assert.ok((await initialSession()).error)
  assert.equal(location.hash, '')
  assert.deepEqual(calls.slice(3), ['/api/auth/me'])
  location.hash = '#owner=test%2Bkey'
  globalThis.fetch.mock.mockImplementation(async path => path === '/api/auth/me'
    ? Response.json({ user: null, friendsMode: true })
    : Response.json({ error: 'test+key' }, { status: 401 }))
  const failed = await initialSession()
  assert.match(failed.error, /ярлык/)
  assert.doesNotMatch(failed.error, /test/)
  assert.equal(location.hash, '')
})

test('друзья видят только выбор роли или никнейм, при ошибке проверки вход закрыт', t => {
  globalThis.location = new URL('http://localhost/')
  t.after(() => { delete globalThis.location })
  const screen = friendsMode => renderToStaticMarkup(createElement(AuthScreen, { friendsMode, loading: false, setupRequired: false }))
  assert.match(screen(true), /Игрок.*Администратор/)
  assert.match(screen(false), /type="password"/)
  assert.doesNotMatch(screen(undefined), /<input/)
  location.href = 'http://localhost/?room=ABC#invite=test'
  assert.match(screen(true), /Никнейм/)
  assert.doesNotMatch(screen(true), /аккаунт|Пароль|почта|Администратор/)
  assert.match(screen(false), /Войти в свой аккаунт/)
})
