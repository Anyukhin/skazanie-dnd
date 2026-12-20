import { strict as assert } from 'node:assert'
import test from 'node:test'
import {compileClientModules} from './kit/client-ts.mjs'

const {modules:[{docks,bankAt,ferryTrip},{worldAction}]}=await compileClientModules([
  'tools/open-world/ferry-trip.ts','src/open-world-party.ts',
])

test('Паром принимает только выбор исходного берега, без подмены героя и точки высадки',()=>{
  for(const from of ['north','south']){
    const command={type:'ferry',seq:7,from}
    assert.deepEqual(worldAction({...command,actor_id:'other',x:1,z:2,path:[{x:0,z:0}]},[]),command)
    const {x,z}=docks[from]
    assert.equal(bankAt(x,z),from)
    assert.equal(bankAt(x+4.51,z),undefined)
  }
  for(const from of ['east',undefined,1])assert.equal(worldAction({type:'ferry',seq:4,from},[]),null)
  assert.equal(bankAt(1037,656),undefined)
})

test('Оба рейса при любой фазе погрузки завершаются на другом берегу, посадка и сход только у причала',()=>{
  for(const from of ['south','north'])for(let phase=0;phase<48;phase+=.5){
    const trip=ferryTrip(from,phase)
    const stages=new Set()
    let time=phase
    for(let i=0;i<430;i++){
      const state=trip(.08)
      assert.ok(state.time>=time)
      time=state.time
      stages.add(state.stage)
      if(state.stage==='boarding')assert.equal(time%48,docks[from].phase+2.5)
      if(state.stage==='landing'||state.stage==='done'){
        assert.notEqual(state.to,from)
        assert.equal((time+2.5)%48,docks[state.to].phase)
      }
      if(state.stage==='done')break
    }
    assert.deepEqual([...stages].slice(-4),['boarding','sailing','landing','done'])
  }
})
