import assert from 'node:assert/strict'
import { wait } from '../.agent-tasks/browser.mjs'
import { materializeCatalogItem } from '../test/kit/fixtures.mjs'
import { frame } from './open-world-errands.mjs'

export async function prepareWeapon(state) {
  Object.assign(state.mechanics.positions.mirta.world, { x: 1100.25, z: 214 })
  state.players[0].inventory.push(await materializeCatalogItem('srd_5_2_1:dagger', {
    id: 'street-dagger', equipped: true, quantity: 1,
  }))
}

export async function turnCamera(page, street, weapon, i) {
  // Северо-запад к водоносам либо разворот к пустому югу площади.
  const dx = weapon && !i ? 0 : street || weapon ? -60 : 683
  const dy = street || weapon ? 50 : 0
  for (const [type, offset, buttons] of [['mousePressed', 0, 1], ['mouseMoved', 1, 1], ['mouseReleased', 1, 0]]) {
    await page.command('Input.dispatchMouseEvent', { type, x: 340 + dx * offset, y: 450 + dy * offset, buttons, button: 'left', clickCount: 1 })
  }
}

// Читаем кратковременные эффекты во время записи. Сохраняем ссылку на документ, чтобы заметить смену карты.
export async function watchStreet(page) {
  await page.evaluate(frame => {
    const doc = document.querySelector(frame).contentDocument
    const obs = window.streetWatch = { doc, damage: [], alarms: [], flight: false }
    function sample() {
      if (doc.querySelector('#world').dataset.fieldFlight > 0) obs.flight = true
      const damage = [...doc.querySelectorAll('.field-spell-damage:not([hidden])')].map(n => Number(n.textContent.slice(1)))
      if (damage.length > obs.damage.length) obs.damage = damage
      for (const el of doc.querySelectorAll('[data-street-alarm]:not([hidden])')) {
        if (el.getClientRects().length && !obs.alarms.includes(el.textContent)) obs.alarms.push(el.textContent)
      }
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }, frame)
}

export async function field(page) {
  return page.evaluate(frame => {
    const { doc, ...fx } = window.streetWatch
    const { charge, scorches, combat } = doc.querySelector('#world').dataset
    const active = document.querySelector('.initiative-ribbon.combat li[aria-current=step] button')
    return { ...fx, charge, scorches, combat, same: doc === document.querySelector(frame)?.contentDocument,
      active: active?.innerText, title: active?.title, turn: active?.getAttribute('aria-label') }
  }, frame)
}

export async function checkInitiative(page, state) {
  await page.waitForSelector('.open-world-party[data-combat="true"]')
  await page.waitForSelector('.initiative-ribbon.combat li[aria-current=step] button')
  const view = await field(page)
  console.log('Бой', view, state.mechanics.combat?.turn, state.scene.location_id)
  assert.ok(state.mechanics.combat?.active)
  assert.equal(state.scene.location_id, 'astohan-stormberg')
  assert.ok(view.same && view.combat === 'true')
  const combat = state.mechanics.combat
  const id = combat.initiative[combat.active_index].actor_id
  const name = state.players.find(p => p.id === id)?.character ?? state.enemies.find(p => p.id === id)?.name
  assert.ok(name && view.turn?.includes(name), 'На ленте должен быть указан тот, чей ход подтверждён сервером')
}

export async function attack(page, snap) {
  await page.evaluate(frame => document.querySelector(frame).contentWindow.focus(), frame)
  const ctrl = { key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17 }
  await wait(800)
  await page.command('Input.dispatchKeyEvent', { type: 'keyDown', ...ctrl, modifiers: 2 })
  try {
    for (const y of [497, 449, 530, 405]) {
      for (const x of [600, 628, 580, 665, 540, 700, 500, 740]) {
        await page.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers: 2 })
        const hint = await page.evaluate(frame => document.querySelector(frame).contentDocument
          .querySelector('.field-spell-hint[data-warning=true]:not([hidden])')?.textContent, frame)
        if (!hint?.includes('Нильс')) continue
        console.log('Ctrl', x, y, hint)
        await wait(1350)
        await snap(page, 'attack')
        for (const type of ['mousePressed', 'mouseReleased']) {
          await page.command('Input.dispatchMouseEvent', { type, x, y, modifiers: 2, button: 'left', clickCount: 1 })
        }
        return
      }
    }
    throw Error('Нет подсказки для атаки Нильса')
  } finally {
    await page.command('Input.dispatchKeyEvent', { type: 'keyUp', ...ctrl })
  }
}
