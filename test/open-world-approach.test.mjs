import test from 'node:test'
import assert from 'node:assert/strict'
import { approachState, canInspect, planApproach, stillHere } from '../tools/open-world/approach.ts'

const frame = { floor: 0, combat: false, aiming: false, blocked: false }
const door = { kind: 'door', id: 'hall', name: 'Ратуша', x: 4, z: 0, porch: [4, 1.35], interior: [4, -1.15] }
const npc = { kind: 'npc', id: 'mint', name: 'Аста', x: 4, z: 0 }
const navigation = {
  delta: (x, z, u, v) => [(u - x) * 1.25, (v - z) * 1.25],
  offset: (x, z, dx, dz) => [x + dx / 1.25, z + dz / 1.25],
  route: (_, to) => [to],
  available: ([x, z]) => Math.hypot(x - 4, z) < 2,
}

test('Длина учитывает изгибы и масштаб, путь заканчивается снаружи до команды войти', () => {
  const plan = planApproach([0, 4.35], door, { ...navigation, route: (_, to) => [[0, 1.35], to] })
  assert.deepEqual(plan.path, [[0, 1.35], door.porch])
  assert.equal(plan.meters, 8.75)
  const state = approachState()
  state.choose(door, 0, 'walking')
  assert.equal(state.confirm(frame, door, true), undefined)
  state.arrive(true)
  assert.equal(state.moving(), false)
  assert.equal(state.selection().stage, 'ready')
  assert.equal(state.confirm(frame, door, false), undefined)
  assert.equal(state.confirm(frame, door, true), 'enter')
  state.choose(door, 0, 'entering')
  assert.equal(state.confirm(frame, door, true), undefined)
  state.arrive(true)
  assert.equal(state.selection(), undefined)
})

test('У жителя выбирается свободная сторона в радиусе разговора, занятая точка пропускается', () => {
  const attempts = []
  const plan = planApproach([0, 0], npc, { ...navigation, route: (_, end) => {
    attempts.push(end)
    return attempts.length === 1 ? null : [end]
  } })
  assert.equal(attempts.length, 2)
  assert.deepEqual(plan.path, [attempts[1]])
  assert.ok(Math.abs(Math.hypot(...navigation.delta(...plan.path[0], npc.x, npc.z)) - 1.55) < 1e-6)
  assert.deepEqual(planApproach([3, 0], npc, navigation), { path: [], meters: 0 })
  const state = approachState()
  state.choose(npc, 0, 'walking')
  state.arrive(true)
  assert.equal(state.confirm(frame, npc, true), 'talk')
})

test('Нельзя заменить цель одноимённой, продолжить после ухода, боя, прицела или смены этажа', () => {
  const state = approachState()
  state.choose(npc, 0, 'ready')
  for (const other of [undefined, {...npc,id:'other'}, {...npc,x:7}, {...npc,kind:'door'}]) {
    assert.equal(stillHere(npc, 0, frame, other), false)
    assert.equal(state.confirm(frame, other, true), undefined)
  }
  for (const patch of [{combat:true}, {aiming:true}, {blocked:true}, {floor:1}]) {
    const next = {...frame,...patch}
    assert.equal(state.confirm(next, npc, true), undefined)
    if (!patch.floor) assert.equal(canInspect(next), false)
  }
  assert.equal(stillHere(npc, 0, frame, {...npc,x:4.1}), true)
})

test('Отказ в проходе и отмена не переводят героя к разговору или входу', () => {
  for (const target of [door, npc]) {
    for (const route of [()=>null, ()=>[], ()=>[[Infinity,0]], ()=>[[1,1]]])
      assert.equal(planApproach([0,4],target,{...navigation,route}),null)
    const state=approachState()
    state.choose(target,0,'walking')
    state.arrive(false)
    assert.equal(state.selection().stage,'blocked')
    assert.equal(state.confirm(frame,target,true),undefined)
    state.choose(target,0,'walking')
    state.cancel()
    state.arrive(true)
    assert.equal(state.moving(),false)
    assert.equal(state.confirm(frame,target,true),undefined)
  }
})

test('У каждого входа есть видимая точка снаружи и отдельный проходимый порог. Стены и другой этаж скрывают подпись', async () => {
  const {registerHooks} = await import('node:module')
  const hooks = registerHooks({resolve(s,c,next){
    if (s.startsWith('.') && !/\.[a-z0-9]+$/i.test(s)) s += '.ts'
    return next(s,c)
  }})
  try {
    const { buildings, blocked, inside } = await import('../tools/open-world/buildings.ts')
    const { warehouseRooms } = await import('../tools/open-world/warehouse-room.ts')
    const { citadelRoom } = await import('../tools/open-world/citadel-room.ts')
    const { lineClear } = await import('../tools/open-world/navigation.ts')
    const { visibleEntrances, meetingDoor } = await import('../tools/open-world/inspection-doors.ts')
    const wall = (x,z) => blocked(x,z,0)
    for (const b of [...buildings,...warehouseRooms,citadelRoom]) {
      const door = meetingDoor(b.id)
      const start = [door.x,door.z]
      const target = visibleEntrances(start,0,inside,wall).find(p=>p.id===b.id)
      assert.ok(target, b.name)
      assert.deepEqual(target.porch,start)
      assert.equal(inside(...start),undefined)
      assert.equal(inside(...target.interior),b)
      assert.ok(lineClear(start,target.interior,(x,z)=>blocked(x,z,.31)),b.name)
      assert.deepEqual(visibleEntrances(target.interior,0,inside,wall),[])
      assert.deepEqual(visibleEntrances(start,1,inside,wall),[])
      assert.ok(!visibleEntrances(start,0,inside,()=>true).some(p=>p.id===b.id))
    }
    assert.equal(meetingDoor('unknown'),undefined)
  } finally { hooks.deregister() }
})

test('Подписи обходят портреты при смещении и масштабировании игрового окна', async () => {
  const { localHud, highlightLayout } = await import('../tools/open-world/world-highlight-layout.ts')
  // Реальный кадр у ратуши. Цель между левой кромкой поля и первой колонкой отряда.
  for (const [width,height,k,touch] of [[1440,828,1,false],[335,460,.8,true],[2560,1350,1.25,false]]) {
    const field = {left:0,top:0,right:width,bottom:height}
    const frame = {left:24,top:72,right:24+width*k,bottom:72+height*k}
    const rail = localHud({left:24+14*k,top:72+height*.3*k,right:24+72*k,bottom:72+height*.8*k},frame,width,height)
    const label = highlightLayout(71,.45*height,132,touch?42:31,field,[rail])
    assert.ok(label)
    assert.ok(label.left>=rail.right+6 && label.right<=width-6)
    assert.ok(label.pin>=7 && label.pin<=125)
    const other=highlightLayout(width-20,height*.45,132,31,field,[rail,label])
    assert.ok(other && other.right<=width-6)
    assert.ok(other.left>=label.right+6 || other.bottom<=label.top-6)
  }
})

test('У входа плашка ниже вывески, без места не закрывает органы управления', async () => {
  const { highlightLayout } = await import('../tools/open-world/world-highlight-layout.ts')
  const field={left:0,top:0,right:1440,bottom:828}
  const sign={left:600,top:254,right:800,bottom:313.45}
  for(const height of [31,42]){
    const label=highlightLayout(704,310,78,height,field,[sign],sign)
    assert.ok(label && label.top>=sign.bottom+6)
    assert.ok(label.left<704 && label.right>704)
    assert.equal(highlightLayout(704,310,78,height,field,[sign,field],sign),undefined)
  }
})
