import test from 'node:test'
import { readFileSync } from 'node:fs'
import { Group, Vector3, Quaternion } from 'three'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [meeting, maps, motion, models] } = await compileClientModules([
  'src/npc-meeting-motion.ts', 'src/tactical-map-client.ts', 'src/resident-motion.ts', 'src/actor-models.ts',
], { args: ['--resolveJsonModule', '--noUncheckedSideEffectImports', 'false'] })
const { planNpcMeeting, sampleNpcMeeting, isMeetingPathClear } = meeting
function scene(width = 5, height = 1) {
  const map = maps.tacticalMapFromCells(Array.from({ length: width * height }, (_, i) =>
    ({ x: i % width, y: Math.floor(i / width), type: 'floor', revealed: true })))
  const first = { id: 'one', x: 0, y: 0, yaw: .3, label: 'Лада', activity: { kind: 'watch' } }
  const second = { id: 'two', x: width - 1, y: 0, yaw: -1 }
  return { map, first, second, actors: [first, second], kind: 'support', lines: ['Постой.', 'Слушаю.'] }
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, [a, b].join(' ≠ '))

test('безопасный путь, остановка перед собеседником, две реплики и возвращение на пост', () => {
  const input = scene()
  const original = structuredClone(input.actors)
  const plan = planNpcMeeting(input)
  assert.ok(plan)
  const at = t => sampleNpcMeeting(plan, t)
  const talk = at(plan.approachEnd + .5)
  assert.equal(talk.speaker, 0)
  assert.equal(at(plan.replyStart - .2).speaker, null)
  assert.equal(at(plan.replyStart + .4).speaker, 1)
  near(talk.first.x, 3)
  near(talk.second.x, 4)
  near(Math.sin(talk.first.yaw), 1)
  near(Math.sin(talk.second.yaw), -1)
  assert.equal(talk.first.walking, false)
  assert.ok(talk.first.hand > .2)
  const end = at(plan.duration)
  assert.equal(end.done, true)
  near(end.first.x, 0)
  near(Math.sin(end.first.yaw), Math.sin(input.first.yaw))
  near(end.second.yaw, input.second.yaw)
  assert.deepEqual(input.actors, original)
  let prev = at(0).first
  for (let t = .02; t <= plan.duration; t += .02) {
    const next = at(t).first
    const dx = next.x - prev.x
    assert.ok(Math.abs(dx) < .02)
    if (Math.abs(dx) > .0001) {
      near(Math.sin(next.yaw), Math.sign(dx))
      near(next.distance - prev.distance, Math.abs(dx))
    }
    prev = next
  }
})

test('стена, запертая дверь, мебель, крупный сосед, туман и бой исключают встречу', () => {
  for (const block of [
    ({ map }) => { map.edges['1,0,e'] = { kind: 'wall', blocksMove: true } },
    ({ map }) => { map.edges['1,0,e'] = { kind: 'door', doorId: 'oak' }; map.doors.push({ id: 'oak', state: 'locked' }) },
    ({ map }) => { map.props.push({ assetId: 'chair', x: 2.5, y: .5, footprint: [], blocksSight: true }) },
    ({ map }) => { map.layers.revealed[0] &= ~4 },
    ({ map }) => { map.layers.passable[0] &= ~4 },
    ({ map }) => { map.hazards[2] = 'pit' },
    ({ actors }) => { actors.push({ id: 'third', x: 1, y: 0, footprint: { size: 2 } }) },
    ({ actors }) => { actors.pop() },
    ({ second }) => { second.visible = false },
    ({ first }) => { first.defeated = true },
  ]) {
    const input = scene(), plan = planNpcMeeting(input)
    block(input)
    assert.equal(isMeetingPathClear(plan, input.map, input.actors), false, String(block))
    assert.equal(planNpcMeeting(input), null, String(block))
  }
  assert.equal(planNpcMeeting({ ...scene(), combat: true }), null)
})

test('обходит третьего человека без срезания угла, не идёт по стойке', () => {
  const input = scene(4, 2)
  input.actors.push({ id: 'third', x: 1, y: 0 })
  const plan = planNpcMeeting(input)
  assert.ok(plan.path.some(p => p.y === 1))
  assert.ok(plan.path.every(p => p.x !== 1 || p.y !== 0))
  const bar = scene(4)
  bar.map.props.push({ assetId: 'bar_counter', footprint: [{ x: 1, y: 0 }], blocksMove: true })
  const across = planNpcMeeting(bar)
  assert.equal(across.mover, 1)
  assert.deepEqual(across.path.at(-1), { x: 2, y: 0 })
  bar.map.props[0].blocksSight = true
  assert.equal(isMeetingPathClear(across, bar.map, bar.actors), false)
})

test('спор и поддержка различаются откликом, соседям не приходится переступать друг через друга', () => {
  const input = scene(2)
  const reaction = kind => {
    const plan = planNpcMeeting({ ...input, kind })
    const { second, first } = sampleNpcMeeting(plan, plan.approachEnd + 1.4)
    assert.equal(first.distance + second.distance, 0)
    return second
  }
  assert.ok(reaction('support').lean > 0)
  assert.ok(reaction('dispute').lean < 0)
  assert.ok(reaction('support').nod > reaction('dispute').nod)
})

test('при прерывании модель возвращает позу и координаты серверу', () => {
  const input = scene(), plan = planNpcMeeting(input), calls = []
  const model = { source: 'procedural', setPose(...args) { calls.push(args) }, update() {} }
  const life = motion.createResidentMotion(model, input.first, 0)
  const pose = sampleNpcMeeting(plan, 2).first
  assert.ok(life.frame(2, .03, undefined, false, undefined, pose).walking)
  assert.equal(calls[0][0], 'walk')
  near(calls[0][1], pose.distance * 2 % 1)
  const back = life.frame(2.03, .03, undefined, false)
  assert.equal(back.x, 0)
  assert.equal(calls.at(-1)[0], 'idle')
})

test('риг GLB удерживает опорную стопу, отвечает на жест и возвращает кости микшеру', async t => {
  const prior = { self: globalThis.self, createImageBitmap: globalThis.createImageBitmap }
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  t.after(() => {
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) delete globalThis[k]
      else globalThis[k] = v
    }
  })
  const input = scene()
  const actor = { ...input.first, kind: 'neutral', archetype: 'смотрительница' }
  const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url), 'utf8'))
  const model = await models.createActorModel(actor, { manifest, fetcher: async url =>
    new Response(readFileSync(new URL('../public' + url, import.meta.url))) })
  t.after(() => model.dispose())
  assert.equal(model.source, 'glb')
  const root = new Group()
  root.add(model)
  const hand = model.getObjectByName('hand_l'), neck = model.getObjectByName('neck_01')
  const rest = hand.quaternion.clone()
  const life = motion.createResidentMotion(model, actor, .3)
  const plan = planNpcMeeting(input)
  function frame(time) {
    const pose = sampleNpcMeeting(plan, time).first
    const state = life.frame(time, .016, undefined, false, undefined, pose)
    root.position.set(state.x + .5, 0, state.y + .5)
    root.rotation.y = state.yaw
    return pose
  }
  const turn = plan.legs[0]
  frame(turn.start)
  const foot = side => model.getObjectByName('foot_' + side).getWorldPosition(new Vector3())
  const planted = foot('r'), lifted = foot('l')
  frame(turn.start + (turn.end - turn.start) * .32)
  assert.ok(planted.distanceTo(foot('r')) < .02)
  assert.ok(foot('l').y > lifted.y + .025)
  const walk = plan.legs.find(leg => leg.to.x > leg.from.x)
  const stance = []
  for (let time = walk.start; time < walk.end; time += 1 / 120) {
    const pose = frame(time)
    const stride = pose.distance * 2 * 1.17 / model.modelHeight
    if (stride > 2.08 && stride < 2.38) stance.push(model.getObjectByName('foot_r').getWorldPosition(new Vector3()).x)
  }
  assert.ok(stance.length >= 5)
  assert.ok(Math.max(...stance) - Math.min(...stance) < .02)
  frame(plan.approachEnd)
  const neutral = hand.quaternion.clone()
  frame(plan.approachEnd + .91)
  assert.ok(hand.quaternion.angleTo(neutral) > .25)
  frame(plan.replyStart)
  const head = neck.getWorldQuaternion(new Quaternion())
  frame(plan.replyStart + 1.4)
  assert.ok(neck.getWorldQuaternion(new Quaternion()).angleTo(head) > .1)
  frame(plan.duration)
  life.release()
  assert.deepEqual(hand.quaternion.toArray(), rest.toArray())
})
