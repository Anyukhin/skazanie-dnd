import {registerHooks} from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'
import {haulDocks,haulDestination} from './ferry-trip.ts'

registerHooks({resolve(s,c,next){
  if(s.endsWith('.json'))return {...next(s,c),importAttributes:{type:'json'}}
  if(s.startsWith('.')&&!/\.[a-z]+$/i.test(s))s+='.ts'
  return next(s,c)
}})

const {haulMenu,stationAt,stationId,openHaulMenu}=await import('./haul-menu.ts')

test('Волок открывается по накладной, обратно можно уехать на любой стадии, в том числе после завершения спутником',()=>{
  const stage=n=>({route:'willow',stage:n,done:n===13,choices:[]})
  for(let n=2;n<=13;n++){
    const order=stage(n)
    assert.ok(haulMenu('upstream',order).trip)
    assert.ok(haulMenu('downstream',order).trip)
    assert.equal(Boolean(haulMenu('portage',order).trip),n>=4)
    assert.ok(haulMenu('willow',order).trip)
  }
  assert.ok(haulMenu('willow').trip)
  assert.equal(haulMenu('portage',{route:'cargo',stage:5}).trip,undefined)
  assert.equal(haulMenu('downstream',stage(4)).goal.id,'mittlayd-portage')
  assert.equal(haulMenu('willow',stage(5)).goal.id,'willow-receiver')
  assert.equal(haulMenu('receiver',stage(6)).goal.id,'willow-scales')
  assert.equal(haulMenu('scales',stage(7)).goal.id,'willow-receiver')
  assert.equal(haulMenu('receiver',stage(8)).goal.id,'willow-pier')
  assert.equal(haulMenu('portage',stage(9)).goal.id,'mittlayd-lower-wharf')
  assert.equal(haulMenu('downstream',stage(9)).goal,undefined)
  assert.match(haulMenu('upstream',stage(11)).goal.name,/Жернова/)
})

test('У весов доступна улика из накладной. До подтверждения и во время команды кнопки заблокированы',async t=>{
  const button=()=>({dataset:{}})
  globalThis.document={createElement:button}
  t.after(()=>{delete globalThis.document})
  const more=button(),words={},others=[],commands=[]
  const choices=['willow-two','willow-three','willow-four'].map(id=>({id,label:id}))
  let order={route:'willow',stage:6,resident_id:'willow-scales',choices,line:'Выберите гирю.',hint:'Три зарубки.'}
  assert.equal(stationId(stationAt(606.5,990,order)),'scales')
  assert.equal(stationAt(607.61,990,order),undefined)
  assert.equal(stationAt(618,986.5,order),undefined)
  let ready=false,sync,done
  const link={
    stock:{append:b=>others.push(b),replaceChildren:()=>{others.length=0}},
    errands:()=>({'last-milling':order}),ready:()=>ready,
    subscribe:fn=>{sync=fn;return ()=>{sync=undefined}},
    advance:(...args)=>{commands.push(args);return new Promise(resolve=>{done=resolve})},
  }
  const close=openHaulMenu('scales',link,false,more,words,assert.fail,assert.fail)
  assert.ok([more,...others].every(b=>b.disabled))
  ready=true
  sync()
  assert.equal(words.textContent,order.line)
  assert.deepEqual([more,...others].map(b=>b.dataset.choice).filter(Boolean),choices.map(c=>c.id))
  others.find(b=>b.textContent==='Свериться с накладной').onclick()
  assert.match(words.textContent,/Три зарубки/)
  const pending=others.find(b=>b.dataset.choice==='willow-four').onclick()
  assert.ok([more,...others].every(b=>b.disabled))
  assert.deepEqual(commands,[['last-milling','willow-scales','willow-four']])
  order={...order,stage:7,resident_id:'willow-receiver',choices:[{id:'willow-load',label:'Принять груз'}],hint:'Заберите муку.'}
  sync()
  done('За перевес взяли меру.')
  await pending
  assert.equal(stationId(stationAt(618,986.5,order)),'receiver')
  assert.match(words.textContent,/За перевес взяли меру/)
  assert.match(more.textContent,/Стол Ренаты/)
  assert.equal(more.disabled,false)
  close()
  assert.equal(sync,undefined)
})

test('Без заказа на дальний рейс остаётся обратный путь. После обмена или завершения спутником можно вернуться',()=>{
  for(const order of [undefined,{route:'mill'},{route:'river'}]){
    assert.equal(haulMenu('upstream',order).trip,undefined)
    assert.ok(haulMenu('downstream',order).trip)
  }
  const choice={id:'exchange-cargo',label:'Принять муку'}
  const order={route:'cargo',stage:3,resident_id:'mittlayd-lower-wharf',choices:[choice],line:'Рожь привезли?'}
  assert.equal(haulMenu('downstream',order).exchange,choice)
  assert.match(haulMenu('downstream',order).trip,/без обмена/)
  assert.ok(haulMenu('upstream',order).trip)
  assert.equal(haulMenu('upstream',order).exchange,undefined)
  for(const stage of [2,4,5,6,7]){
    const changed={route:'cargo',stage,done:stage===7,choices:[]}
    assert.ok(haulMenu('upstream',changed).trip)
    assert.equal(haulMenu('downstream',changed).exchange,undefined)
    assert.match(haulMenu('downstream',changed).trip,/Вернуться в Митглайд/)
  }
})

test('Грузовой рейс ждёт подтверждения и высадки в любом порядке, отказ не запускает движение',async t=>{
  const messages=[],restored=[]
  const parent={postMessage:data=>messages.push(data)}
  const handlers={}
  globalThis.window={parent,addEventListener:(type,fn)=>{handlers[type]=fn}}
  globalThis.location={origin:'http://localhost',search:'?party=1'}
  const element=()=>({append(){},setAttribute(){},replaceChildren(){}})
  globalThis.document={createElement:element,getElementById:element}
  t.after(()=>{delete globalThis.window;delete globalThis.location;delete globalThis.document})
  const {partyLink}=await import('./party-link.ts')
  const link=partyLink({sync(){}},(x,z)=>restored.push([x,z]),()=>{})
  const receive=data=>handlers.message({source:parent,origin:location.origin,data:{channel:'skazanie:stormberg',...data}})
  const state=bank=>receive({type:'state',hero:{id:'runa',...haulDocks[bank]}})
  state('upstream')
  for(const from of ['upstream','downstream','portage','willow']){
    const to=haulDestination(from)
    const trip=link.crossRiver(from,haulDocks[to])
    const {seq,type,from:bank}=messages.at(-1)
    assert.deepEqual([type,bank],['ferry',from])
    const ack=()=>receive({type:'ack',seq})
    if(from==='upstream')ack()
    else state(to)
    assert.equal(link.ready(),false)
    if(from==='upstream')state(to)
    else ack()
    await trip
    state(to)
    assert.equal(link.ready(),true)
    assert.equal(restored.length,1,'До окончания рейса нельзя переставлять модель на берег')
  }
  const rejected=link.crossRiver('upstream',haulDocks.downstream)
  receive({type:'error',seq:messages.at(-1).seq,message:'Погрузка запрещена'})
  await assert.rejects(rejected,/запрещена/)
  assert.equal(link.ready(),true)
})
