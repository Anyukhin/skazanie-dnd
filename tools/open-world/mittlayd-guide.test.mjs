import {registerHooks} from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'
registerHooks({resolve(s,c,n){
  if(s.endsWith('.json'))return {...n(s,c),importAttributes:{type:'json'}}
  if(s.startsWith('.')&&!s.endsWith('.ts')&&!s.endsWith('.js'))s+='.ts'
  return n(s,c)
}})
const {localDestination,cityPath,portageGoal,lowerWharf,willowPier,receiverGoal,scalesGoal}=await import('./city-guide.ts')
const {blocked,buildings,inside}=await import('./buildings.ts')
const {lineClear}=await import('./navigation.ts')
const {landscape}=await import('./vegetation.ts')
const {streets}=await import('./interiors-streets.ts')
const {furnish}=await import('./interiors-layout.ts')
const {docks,bankAt,haulBankAt}=await import('./ferry-trip.ts')
const village='astohan-mittlayd'
test('Митглайд — жители направляют к местным дверям с площади',()=>{
  for(const [text,name] of [['Где Герд?',/Мельница/],['Где Йост?',/Жернова/],['Как пройти в гильдию?',/Гильдия/],['Где купить муку?',/Мучная/],['Где кузница?',/Кузница/]]){
    const goal=localDestination(text,village)
    assert.match(goal?.name??'',name,text)
    assert.ok(cityPath([1064,755],goal,(x,z)=>blocked(x,z,.31))?.length,text)
  }
  assert.equal(localDestination('Где алхимик?',village),undefined)
  assert.equal(localDestination('Спасибо за ночлег',village),undefined)
})

test('Ларс и паром ведут на южный причал, пристань Штормберга остаётся морской',()=>{
  for(const text of ['Как пройти к переправе?', 'Где Ларс?', 'Ищу причал', 'Как нам переправиться?', 'Как добраться до пристани?', 'Где паром?']){
    const goal=localDestination(text,village)
    assert.deepEqual([goal?.x,goal?.z],[docks.south.x,docks.south.z],text)
  }
  assert.equal(localDestination('Спасибо Ларсу за переправу',village),undefined)
  assert.equal(localDestination('Дорого ли стоит паром?',village),undefined)
  assert.equal(localDestination('Где причал?','astohan-stormberg')?.id,'stormberg-pier')
})

test('От площади, Фемы и Герда можно пройти на посадку без пересечения мебели, стен, деревьев и воды',()=>{
  const forest=landscape(),lots=streets()
  const rooms=buildings.filter(b=>b.placeId===village||b.placeId==='astohan-willow-ford').map(b=>({
    b,street:lots[buildings.indexOf(b)],floor:furnish(b).props.filter(p=>!p.y),
    c:Math.cos(b.yaw),s:Math.sin(b.yaw),
  }))
  const occupied=(x,z)=>blocked(x,z,.31)||forest.blocked(x,z)||rooms.some(({b,street,floor,c,s})=>{
    const u=(x-b.x)*c-(z-b.z)*s,v=(x-b.x)*s+(z-b.z)*c
    const props=inside(x,z)===b?floor:street
    return props.some(p=>{
      const [w,d]=p.turn%2?[p.d,p.w]:[p.w,p.d]
      return Math.hypot(Math.max(0,Math.abs(u-p.x)-w/2),Math.max(0,Math.abs(v-p.z)-d/2))<.29
    })
  })
  const passenger=localDestination('Как пройти к переправе?',village)
  const cargo=localDestination('Где грузовая пристань?',village)
  assert.equal(haulBankAt(cargo.x,cargo.z),'upstream')
  assert.equal(bankAt(passenger.x,passenger.z),'south')
  assert.equal(localDestination('Как попасть на Низовую пристань?',village),cargo)
  const inn=localDestination('Где Йост?',village)
  const starts=[[1064,755],[1063.7,734.85],[1046.8,742.2]]
  const walks=[[portageGoal,lowerWharf],[willowPier,receiverGoal],[receiverGoal,scalesGoal],[scalesGoal,willowPier]]
    .flatMap(([a,b])=>[[[a.x,a.z],b],[[b.x,b.z],a]])
  for(const [start,goal] of [...starts.flatMap(p=>[[p,passenger],[p,cargo]]),[[cargo.x,cargo.z],inn],...walks]){
    const path=cityPath(start,goal,occupied)
    assert.ok(path?.length,String(start))
    let from=start
    for(const to of path){
      assert.ok(lineClear(from,to,occupied),from+' → '+to)
      from=to
    }
    assert.deepEqual(from,[goal.x,goal.z])
  }
})
