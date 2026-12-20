import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ showTitleMenu, invitationTarget, labRoomCode }, { AuthScreen }] } =
  await compileClientModules(['src/entry-route.ts', 'src/AuthScreen.tsx'])

const origin = 'http://localhost'
const link = '/?combatLab=1&sandbox=1&labRoom=ABC012DE34'
const address = path => new URL(path, origin)

test('меню открывается после обычного входа, но не перекрывает комнату, восстановление и тестовые маршруты', () => {
  for (const path of ['/', '/?setup=first', '/?menu=1']) assert.equal(showTitleMenu(address(path)), true, path)
  for (const path of ['/game', '/?room=ABC', '/?room=ABC#invite=x', '/?room=ABC#return=x', '/?menu=1&room=ABC',
    '/?combatLab=1', '/?sandbox=1', '/?demo=1', '/?menu=0', '/#owner=x', link]) {
    assert.equal(showTitleMenu(address(path)), false, path)
  }
})

test('приглашение на стенд не подменяет адрес кампании и не переносит параметры на другой сайт', () => {
  assert.equal(labRoomCode(address(link)), 'ABC012DE34')
  assert.deepEqual(invitationTarget(origin + link, origin), { href: link })
  assert.deepEqual(invitationTarget(origin + '/?room=ABC#invite=xyz', origin), { href: origin + '?room=ABC#invite=xyz' })
  assert.ok(invitationTarget('https://example.org' + link, origin).error)
  for (const path of [link + '&room=ABC', link + '#invite=xyz', link + '&labRoom=ABC012DE34',
    link + '1', '/?labRoom=ABC012DE34', '/?combatLab=1&sandbox=1&labRoom=__________']) {
    assert.equal(labRoomCode(address(path)), undefined, path)
  }
})

test('прямая ссылка комнаты открывает никнейм только в режиме друзей', t => {
  globalThis.location = address(link)
  t.after(() => { delete globalThis.location })
  const screen = friendsMode => renderToStaticMarkup(createElement(AuthScreen, { friendsMode, loading: false, setupRequired: false }))
  assert.match(screen(true), /Боевой стенд.*Никнейм/)
  assert.doesNotMatch(screen(true), /type="password"|type="email"/)
  assert.match(screen(false), /type="password"/)
  assert.doesNotMatch(screen(undefined), /<input/)
})
