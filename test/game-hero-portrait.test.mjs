import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ GameHeroPortrait, portraitCache }, { appearanceChoices }] } = await compileClientModules([
  'src/GameHeroPortrait.tsx', 'src/character-creation/appearance.ts',
])
function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

const sprite = '/assets/party-portraits.png'
const look = appearanceChoices('tiefling').presets[0].look
const hero = { character: 'Вера Летняя', characterClass: 'wizard', species: 'Тифлинг', appearanceV1: look,
  portrait: sprite, portraitPosition: '100% 0%' }

function frame(changes) {
  return renderToStaticMarkup(createElement(GameHeroPortrait,
    { player: { ...hero, ...changes }, className: 'hud-portrait down' }, createElement('b', null, '0/10')))
}

test('медальон сразу показывает выбранный облик, сохраняя слой хитов и состояние павшего героя', () => {
  const html = frame()
  assert.match(html, /class="hud-portrait down" data-face="appearance"/)
  assert.match(html, /<svg.*<\/svg><b>0\/10<\/b>/)
  assert.doesNotMatch(html, /party-portraits|background-image|hero-face-initials/)
  assert.equal(frame({ portrait: '', abilityGeneration: { speciesOptionId: 'tiefling' } }), html)
  assert.notEqual(frame({ species: 'Человек' }), html)
  assert.notEqual(frame({ appearanceV1: { ...look, hair: 'bald' } }), html)
})

test('свои портреты, прежний спрайт и инициалы не теряются', () => {
  for (const patch of [{ portraitCustom: true }, { portrait: '/assets/preset.png' }, { portrait: 'blob:file' }]) {
    const html = frame(patch)
    assert.ok(html.includes(patch.portrait ?? sprite))
    assert.doesNotMatch(html, /<svg/)
  }
  assert.match(frame({ portraitCustom: true }), /background-size:cover/)
  for (const appearanceV1 of [undefined, { ...look, version: 2 }]) {
    assert.match(frame({ appearanceV1 }), /party-portraits.png.*background-position:100% 0%/)
    assert.match(frame({ appearanceV1, portrait: '' }), /hero-face-initials.*ВЛ/)
  }
})

test('общая очередь пропускает снятые запросы, переживает ошибку модели и освобождает сцену', async () => {
  const captured = [], received = []
  const closed = deferred()
  let opened = 0
  const queue = portraitCache(async signal => {
    opened++
    signal.addEventListener('abort', closed.resolve)
    return async portrait => {
      captured.push(portrait)
      if (portrait === 'missing') throw Error('Нет GLB')
      return 'png:' + portrait
    }
  })
  const subscribe = id => queue.subscribe(id, id, url => received.push(url))
  const detach = subscribe('first')
  subscribe('first')
  detach()
  subscribe('gone')()
  subscribe('missing')
  subscribe('second')
  await closed.promise
  assert.deepEqual(captured, ['first', 'missing', 'second'])
  assert.deepEqual(received, ['png:first', 'png:second'])
  assert.equal(queue.get('missing'), undefined)
  subscribe('first')
  assert.equal(received.at(-1), 'png:first')
  assert.equal(opened, 1)
})

test('отключение WebGL не кэширует ошибку и не подменяет портрет при смене героя', async () => {
  const closed = deferred()
  const started = deferred()
  const pending = deferred()
  const received = []
  let attempts = 0
  const cache = portraitCache(async signal => {
    if (++attempts === 1) throw Error('WebGL недоступен')
    signal.addEventListener('abort', closed.resolve)
    return async id => { started.resolve(); return id === 'old' ? pending.promise : 'new' }
  })
  const subscribe = id => cache.subscribe(id, id, url => received.push(url))
  subscribe('old')
  await Promise.resolve()
  const detach = subscribe('old')
  await started.promise
  detach()
  subscribe('new')
  pending.resolve('old')
  await closed.promise
  assert.deepEqual(received, ['new'])
})
