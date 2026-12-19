import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { OrthographicCamera } from 'three'

registerHooks({resolve(s,c,next){
  if (s.endsWith('.json')) return {...next(s,c),importAttributes:{type:'json'}}
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s+='.ts'
  return next(s,c)
}})
const { toWorld }=await import('./world-space.ts')
const { buildings }=await import('./buildings.ts')
const { furnish }=await import('./interiors-layout.ts')
const { residentActivity }=await import('./resident-activities.ts')
const { mittlaydGreetings, mittlaydAttention, mittlaydCall, mittlaydWorking, mittlaydStreetActivity, mittlaydExchanges, breadOutcome }=await import('./mittlayd-life.ts')
const { createChatter }=await import('./chatter.ts')
const town=buildings.filter(b=>b.placeId==='astohan-mittlayd')
const catalog=JSON.parse(readFileSync(new URL('../../data/open-world-residents.json',import.meta.url))).residents
  .filter(p=>p.location_id==='astohan-mittlayd')

test('Митглайд сохраняет жителей каталога и их места во все четыре времени суток',()=>{
  const seen=new Set()
  for (const b of town) {
    const {cast,props}=furnish(b)
    const words=cast.map(()=>new Set())
    const before=structuredClone(cast)
    for (const minute of [300,660,1080,1320,0]) {
      mittlaydGreetings(b.name,cast,minute)
      cast.forEach((p,i)=>{
        const id=b.id+'-resident-'+i
        const entry=catalog.find(row=>row.id===id)
        assert(entry,id)
        assert.deepEqual([p.info.name,p.role,p.outside],[entry.name,entry.role,entry.outside])
        const x=b.x+p.x*Math.cos(b.yaw)+p.z*Math.sin(b.yaw)
        const z=b.z-p.x*Math.sin(b.yaw)+p.z*Math.cos(b.yaw)
        assert(Math.hypot(entry.x-x,entry.z-z)<.001,id)
        seen.add(id)
        words[i].add(p.info.text)
        assert.deepEqual({...p,info:{...p.info,text:before[i].info.text}},before[i])
        const activity=residentActivity(b,p,props,i)
        if (p.outside) assert.equal(activity,undefined)
        if (p.info.name==='Йост') {
          assert(activity.seated)
          assert.equal(activity.yaw,Math.PI/2)
          assert(!props.some(q=>q.key==='stool' && Math.hypot(p.x-q.x,p.z-q.z)<.5))
        }
        if (p.info.name==='Фема') assert.equal(activity.kind,'serve')
        if (b.kind==='shop' && !p.outside) assert.equal(activity.kind,'sample')
        if (b.kind==='hall' && !p.outside) assert.equal(activity.kind,'coil')
      })
    }
    words.forEach((lines,i)=>assert.equal(lines.size,4,cast[i].info.name))
  }
  assert.equal(seen.size,catalog.length)
})

test('У пяти семей разные следы ремесла в доме',()=>{
  const stories=new Set()
  for (const b of town.filter(b=>b.kind==='house')) {
    const {props,cast}=furnish(b)
    assert.equal(cast.length,0)
    for (const key of ['bookcase_2','chest_wood','sk_table_round']) stories.add(props.find(p=>p.key===key).info.text)
  }
  assert.equal(stories.size,15)
})

test('Йост отвечает Феме через зал только пока оба видны',t=>{
  const subtitle={style:{},offsetWidth:200}
  Object.assign(globalThis,{document:{createElement:()=>subtitle,body:{append(){}}},innerWidth:1000,innerHeight:800})
  t.after(()=>{delete globalThis.document;delete globalThis.innerWidth;delete globalThis.innerHeight})
  const camera=new OrthographicCamera(-8,8,6,-6,.1,30)
  const inn=town.find(b=>b.kind==='tavern')
  const [x,z]=toWorld(inn.x,inn.z)
  camera.position.set(x,2,z+10)
  camera.updateMatrixWorld()
  const c=Math.cos(inn.yaw),s=Math.sin(inn.yaw)
  const pair=furnish(inn).cast.filter(p=>!p.outside)
    .map(p=>({x:inn.x+p.x*c+p.z*s,y:1.75,z:inn.z-p.x*s+p.z*c,name:p.info.name}))
  const play=createChatter()
  play(.2,camera,pair.slice(0,1))
  assert(subtitle.hidden)
  play(.2,camera,pair)
  assert(!subtitle.hidden)
  const question=subtitle.textContent
  play(3.5,camera,pair)
  assert.notEqual(subtitle.textContent,question)
  play(.1,camera,pair.slice(1))
  assert(subtitle.hidden)
})

test('Жители Митглайда сохраняют свои занятия, три въезда под охраной всю ночь',()=>{
  const shifts=[]
  for (const b of town) {
    const {cast,props}=furnish(b)
    cast.forEach((p,i)=>{
      const before=structuredClone(p)
      const activity=p.outside ? mittlaydStreetActivity(p) : residentActivity(b,p,props,i)
      assert(activity,p.info.name)
      assert(mittlaydWorking(p,300) && mittlaydWorking(p,1319))
      assert.equal(mittlaydWorking(p,1320),mittlaydWorking(p,299))
      shifts.push([activity.kind,mittlaydWorking(p,0)])
      assert.deepEqual(p,before)
    })
  }
  assert.deepEqual(shifts.map(([kind])=>kind).sort(),
    ['serve','drink','mend','sample','shoulder','smith','stretch','coil','lookout','sample','shoulder','patrol','patrol','patrol'].sort())
  assert.deepEqual(shifts.filter(([,active])=>active).map(([kind])=>kind).sort(),['coil','drink','patrol','patrol','patrol','stretch'])
})

test('Один поворот при встрече, пауза до конца беседы и возврат без ухода игрока',()=>{
  const p={}
  assert(mittlaydAttention(p,true,false,5))
  assert(!mittlaydAttention(p,true,false,7))
  assert(mittlaydAttention(p,true,true,15))
  assert(!mittlaydAttention(p,true,false,15.1))
  assert(!mittlaydAttention(p,false,false,16))
  assert(mittlaydAttention(p,true,false,18))
})

test('Фема и Йост различают обе развязки и сброс поручения в ту же минуту',()=>{
  const inn=town.find(b=>b.kind==='tavern')
  const cast=furnish(inn).cast.filter(p=>!p.outside)
  const lines=order=>{
    const outcome=breadOutcome(order)
    mittlaydGreetings(inn.name,cast,780,outcome)
    return [...cast.map(p=>p.info.text),mittlaydExchanges(780,outcome)[0].slice(2).join(' ')]
  }
  const ordinary=lines()
  assert.deepEqual(lines({done:false,choice_id:'deliver'}),ordinary)
  assert.deepEqual(lines({done:true,choice_id:'unknown'}),ordinary)
  const delivered=lines({done:true,choice_id:'deliver'})
  const bought=lines({done:true,choice_id:'buy-bread'})
  delivered.forEach((line,i)=>assert.equal(new Set([line,bought[i],ordinary[i]]).size,3))
  assert.match(delivered[2],/переправу/)
  assert.match(bought[2],/яблоко/)
  assert.deepEqual(lines(),ordinary)
  assert.notDeepEqual(mittlaydExchanges(1320),mittlaydExchanges(1319))
})

test('Оклик у мельницы слышен один раз, не звучит ночью и после расчёта',t=>{
  const mill=town.find(b=>b.name==='Мельница перевозчиков')
  const porter=furnish(mill).cast.find(p=>p.outside)
  const call=mittlaydCall(mill.name,porter,780)
  assert.match(call[2],/Герда/)
  assert.equal(mittlaydCall(mill.name,porter,0),undefined)
  assert.equal(mittlaydCall(mill.name,porter,780,'buy-bread'),undefined)
  assert.equal(mittlaydCall(mill.name,porter,780,'deliver'),undefined)
  const subtitle={style:{},offsetWidth:200}
  Object.assign(globalThis,{document:{createElement:()=>subtitle,body:{append(){}}},innerWidth:1000,innerHeight:800})
  t.after(()=>{delete globalThis.document;delete globalThis.innerWidth;delete globalThis.innerHeight})
  const camera=new OrthographicCamera(-8,8,6,-6,.1,30)
  camera.position.set(0,2,10)
  camera.updateMatrixWorld()
  const people=[{x:0,y:1.75,z:0,name:porter.info.name,call},{x:4,y:1.75,z:0,name:porter.info.name}]
  const play=createChatter()
  play(.2,camera,people)
  assert.equal(subtitle.textContent,call[2])
  play(3.3,camera,people)
  assert(subtitle.hidden)
  play(5,camera,people)
  assert(subtitle.hidden)
})
