import assert from 'node:assert/strict'
import test from 'node:test'
import {compileClientModules} from './kit/client-ts.mjs'

const {modules:[{worldAction}]}=await compileClientModules(['src/open-world-party.ts'])

test('Для дальнего рейса карта передаёт только исходную пристань, а приём груза остаётся отдельной командой',()=>{
  for(const from of ['upstream','downstream','portage','willow']){
    const request={type:'ferry',from,seq:7}
    assert.deepEqual(worldAction({...request,actor_id:'other',path:[{x:1,z:2}],stage:4,reward_cp:99},[]),request)
  }
  assert.equal(worldAction({type:'ferry',from:'lower-wharf',seq:7},[]),null)
  const exchange={type:'errand',seq:8,errandId:'last-milling',residentId:'mittlayd-lower-wharf',choiceId:'exchange-cargo'}
  assert.deepEqual(worldAction({...exchange,receipt:'cargo',reward_cp:99},[]),exchange)
})
