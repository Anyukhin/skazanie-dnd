import assert from 'node:assert/strict'
import test from 'node:test'
import { Group } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [residents, lines] } = await compileClientModules([
  'src/board3d-residents.ts', 'src/resident-lines.ts',
], { args: ['--resolveJsonModule', '--noUncheckedSideEffectImports', 'false'] })
const scene = { key: 'a'.repeat(24), from: 'first', to: 'second', kind: 'support', lines: ['Ты как?', 'Всё в порядке.'] }

function board(askResidentScene = async () => scene) {
  const people = ['first', 'second'].map((id, i) => ({
    id, kind: 'neutral', label: i ? 'Йост' : 'Фема', activity: { kind: 'idle', text: 'У стойки' }, x: 1 + 3*i, y: 1,
  }))
  const actors = [...people, { id: 'hero', kind: 'hero', x: 1, y: 2 }]
  const map = { width: 7, height: 4, props: [], edges: {}, locationId: 'post',
    layers: { present: [255,255,255,255], revealed: [255,255,255,255], passable: [255,255,255,255], surface: [] } }
  const views = new Map(actors.map(a => [a.id, {
    root: new Group(), height: 1, restPose: 'idle', model: { source: 'procedural', setPose(){}, update(){} },
  }]))
  const props = { map, campaignId: 'room', animationActors: actors, focusActorId: 'hero', askResidentScene }
  const layer = residents.createResidentLayer(views)
  const hint = { textContent: '', style: {}, dataset: {} }
  async function frame(t) {
    layer.frame(props, true, t, .05, p => ({ x: 100 + p.x * 32, y: 100, visible:true }), 640, 480, hint)
    await new Promise(resolve => setImmediate(resolve))
    return hint.textContent
  }
  return { props, actors, views, frame, hint, layer }
}

test('двое подходят, обмениваются репликами и возвращаются без смены игровых клеток', async () => {
  const { actors, views, frame, hint } = board()
  const original = structuredClone(actors)
  const spoken = new Set(), phases = new Set()
  let max = 0
  for (let i=0;i<500;i++) {
    const line = await frame(i/20)
    if (hint.dataset.speaker) spoken.add(hint.dataset.speaker + ' ' + line)
    if (hint.dataset.meeting) phases.add(hint.dataset.meeting)
    max = Math.max(max,views.get('first').root.position.x)
  }
  assert.deepEqual([...phases], ['waiting','approach','talk','return'])
  assert.deepEqual([...spoken], ['Фема Ты как?', 'Йост Всё в порядке.'])
  assert.equal(max, 3.5)
  assert.equal(views.get('first').root.position.x, 1.5)
  assert.deepEqual(actors, original)
})

test('пауза, бой, разговор, другой уровень и занятый путь немедленно снимают визуальный сдвиг', async () => {
  for (const change of [
    p => {p.walk={combat:true}}, p => {p.talkingNpcId='first'}, p => {p.suspended=true}, p => {p.residentPaused=true},
    p => {p.map={...p.map,levelIndex:1}}, p => {p.animationActors=[...p.animationActors,{id:'guest',x:2,y:1,kind:'hero'}]},
    p => {p.map={...p.map,layers:{...p.map.layers,revealed:[0,0,0,0]}}},
  ]) {
    const { frame, props, views, hint } = board()
    await frame(0); await frame(1); await frame(1.05); await frame(3.2)
    assert.ok(views.get('first').root.position.x>1.5)
    change(props)
    await frame(3.3)
    assert.equal(views.get('first').root.position.x, 1.5)
    assert.ok(!hint.dataset.meeting)
    assert.equal(hint.dataset.speaker, '')
  }
})

test('частые версии не сбрасывают интервал, событие перебивает приветствие, один ключ не проигрывается дважды', async () => {
  let calls=0
  const {frame,props,hint}=board(async () => ++calls===1 ? {...scene,key:'b'.repeat(24),kind:'greeting'} : scene)
  let starts=0,last=''
  for(let i=0;i<600;i++){
    props.conditionVersion=i
    await frame(i/10)
    const kind=hint.dataset.kind
    if(kind==='support' && last!==kind) starts++
    if(i===40) assert.equal(kind,'greeting')
    if(i===70) assert.equal(kind,'support')
    last=kind
  }
  assert.equal(starts,1)
  assert.ok(calls>=3 && calls<=12)
})

test('скрытие отменяет запрос, запоздалый ответ не попадает в новую комнату',async()=>{
  let finish,signal
  const {frame,props,hint,layer}=board((_,s)=>new Promise(resolve=>{finish=resolve;signal=s}))
  await frame(0); await frame(1)
  layer.pause(hint)
  assert.ok(signal.aborted)
  finish(scene)
  props.campaignId='other'
  await frame(2); await frame(3); await frame(4)
  assert.ok(!hint.dataset.kind)
})

test('клиент принимает только ответ двух запрошенных участников и проверяет тип сцены',async t=>{
  const {props,actors}=board()
  const source=lines.createResidentLines('room','hero')
  t.after(()=>source.stop())
  source.update(props.map,actors)
  let result
  const ids=['first','second']
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url,'/api/rooms/room/ambient')
    assert.deepEqual(JSON.parse(init.body),{actor_id:'hero',npc_ids:ids,social_scene:true})
    return Response.json({scene:result})
  })
  for(const sample of [null,{...scene,from:'hidden'},{...scene,from:'second'},{...scene,key:'wrong'},{...scene,kind:'secret'},{...scene,lines:['x']}]) {
    result=sample
    assert.equal(await source.scene(ids,new AbortController().signal),undefined)
  }
  result=scene
  assert.deepEqual(await source.scene(ids,new AbortController().signal),scene)
  const pending=source.scene(ids,new AbortController().signal)
  source.update(props.map,actors.slice(1))
  source.update(props.map,actors)
  assert.equal(await pending,undefined,'повторное появление жителя не возвращает отозванный ответ')
})

test('если маршрут перекрыт, остаётся прежний разговор с места',async()=>{
  const { props, frame, hint }=board()
  let pairs=0
  props.map.props=[{assetId:'table',blocksMove:true,footprint:[0,1,2,3].flatMap(y=>[{x:2,y},{x:3,y}])}]
  props.askResidentPair=async()=>{pairs++;return ['Здравствуй!','Добрый день!']}
  await frame(0)
  await frame(1)
  await frame(1.05)
  assert.equal(pairs,1)
  assert.equal(hint.dataset.meeting,'')
})
