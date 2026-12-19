import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'
registerHooks({resolve(s,c,next){
  if (s.endsWith('.json')) return {...next(s,c), importAttributes:{type:'json'}}
  if (s.startsWith('.') && !s.endsWith('.ts') && !s.endsWith('.js')) s+='.ts'
  return next(s,c)
}})
const {worldDelta,worldOffset,pathHeading}=await import('./navigation.ts')
const {toWorld,worldDistance,worldScale}=await import('./world-space.ts')
const {roads}=await import('./terrain-grid.ts')
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} ≠ ${b}`)

test('Одинаковое нажатие перемещает героя на те же метры в городе, поле и переходной полосе',()=>{
  for (const [x,z] of [[1104,224],[640,750],[1064,755],[1055,405],[1080,575]]) {
    const [a,b]=toWorld(x,z)
    const p=worldOffset(x,z,.09,-.12)
    const [u,v]=toWorld(...p)
    close(u-a,.09)
    close(v-b,-.12)
    close(worldDistance(x,z,...p),.15)
    const [dx,dz]=worldDelta(x,z,...p)
    close(dx,.09)
    close(dz,-.12)
  }
})

test('Управление по дороге проходит все участки без ускорения и перескока точек',()=>{
  for (const {points,from,to} of roads) {
    let p=points[0]
    for (const q of points.slice(1)) {
      let steps=0
      while (Math.hypot(...worldDelta(...p,...q))>.24) {
        const [dx,dz]=pathHeading(...p,q)
        const d=Math.hypot(dx,dz), step=Math.min(d,.16)
        const next=worldOffset(...p,dx*step/d,dz*step/d)
        close(worldDistance(...p,...next),step)
        p=next
        assert.ok(++steps<200,from+' → '+to)
      }
    }
  }
})

test('Пакет в пути хранит координаты атласа, расходует физические метры и восстанавливает позицию вне боя',async t=>{
  const sent=[], restored=[], handlers={}
  const parent={postMessage:data=>sent.push(data)}
  globalThis.window={parent,addEventListener:(type,fn)=>{handlers[type]=fn}}
  globalThis.location={origin:'http://localhost',search:'?party=1'}
  const element=()=>({append(){},setAttribute(){},replaceChildren(){}})
  globalThis.document={createElement:element,getElementById:element}
  t.after(()=>{delete globalThis.window;delete globalThis.location;delete globalThis.document})
  const {partyLink}=await import('./party-link.ts')
  const link=partyLink({sync(){}},(x,z)=>restored.push([x,z]),()=>{})
  const receive=data=>handlers.message({source:parent,origin:location.origin,data:{channel:'skazanie:stormberg',...data}})
  const state=(x,remaining_m,combat=null)=>receive({type:'state',hero:{id:'runa',x,z:750},
    turns:{actor_id:'runa',round:1,speed_m:9,remaining_m},locked:!!combat,combat})
  state(640,9)
  link.step(644,750)
  close(link.remaining(),9-4*worldScale)
  link.step(640+7/worldScale,750)
  const {type,path,seq}=sent.at(-1)
  assert.equal(type,'move')
  assert.deepEqual(path[0],{x:644,z:750})
  close(link.remaining(),2)
  receive({type:'ack',seq})
  state(640+7/worldScale,2)
  close(link.remaining(),2)
  state(646,2,{locationId:'camp'})
  assert.equal(link.canWalk(),false)
  state(645,2)
  assert.equal(link.canWalk(),true)
  assert.deepEqual(restored.at(-1),[645,750])
})
