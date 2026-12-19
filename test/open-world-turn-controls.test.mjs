import test from 'node:test'
import assert from 'node:assert/strict'
import { turnControls } from '../tools/open-world/turn-controls.ts'

test('Пошаговая прогулка проверяет владельца хода и повтор независимо от DOM. Бой не перехватывает',async t=>{
  const previous = globalThis.document
  const mounted = new Set()
  globalThis.document = {
    body:{classList:{toggle(){}},append(node){mounted.add(node)}},
    createElement(){return {style:{},append(){},remove(){mounted.delete(this)}}},
  }
  t.after(()=>{if(previous)globalThis.document=previous;else delete globalThis.document})
  let turns=null,combat=null,ribbon=true
  const sent=[]
  const controls=turnControls({
    session:()=>({actor:'me'}),locked:()=>false,overlay:()=>false,combat:()=>combat,
    ribbon:()=>ribbon,turns:()=>turns,remaining:()=>9,ready:()=>true,
    turnAction:async action=>{sent.push(action)},
  },()=>{},assert.fail)
  controls.update(false)
  assert.equal(mounted.size,0)
  await Promise.all([controls.send('start'),controls.send('start')])
  turns={actor_id:'other',round:1}
  await controls.send('end')
  await controls.send('start')
  assert.deepEqual(sent,['start'])
  turns={actor_id:'me',round:1}
  await controls.send('end')
  combat={}
  await controls.send('stop')
  assert.deepEqual(sent,['start','end'])
  combat=null
  controls.update(true)
  await controls.send('stop')
  assert.deepEqual(sent,['start','end'])
  ribbon=false
  controls.update(false)
  assert.equal(mounted.size,1)
  await controls.send('stop')
  assert.deepEqual(sent,['start','end','stop'])
  ribbon=true
  controls.update(false)
  assert.equal(mounted.size,0)
})
