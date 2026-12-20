import {registerHooks} from 'node:module'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
registerHooks({resolve(s,c,next){
  if(s.startsWith('.')&&!s.endsWith('.ts')&&!s.endsWith('.js'))s+='.ts'
  return next(s,c)
}})
const {blocked,cameraBlocked,wallBlocked,floorAt,floorHeight,isStair,innGeometry,stairObstacles,furnishInnFloor}=await import('./inn-floor.ts')

test('Стол лоцмана ограничивает камеру, но доступен для чтения из своей комнаты',()=>{
  const desk=furnishInnFloor().props.find(p=>p.info?.name==='Промеры лоцмана')
  assert.ok(desk)
  const x=1125-desk.z,z=212+desk.x
  assert.ok(cameraBlocked(x,z,1))
  for(let i=0;i<=20;i++)assert.equal(wallBlocked(1123.87+(x-1123.87)*i/20,210.93+(z-210.93)*i/20,1,0),false)
  assert.equal(wallBlocked(1124,212.85,1),true)
})

test('Подъём, проход к обеим комнатам и спуск непрерывны',()=>{
  let x=1121.35,z=207.43,floor=0,h=0
  const path=[[1128.55,207.43],[1128.55,211],[1123.8,211],[1128.55,211],
    [1128.55,214.75],[1124.2,214.75],[1124.2,215.24],[1122.1,215.24],[1124.2,215.24],[1124.2,214.75],[1128.55,214.75],[1128.55,207.43],[1121.35,207.43]]
  let changes=0
  for(const [a,b] of path){
    const u=x,v=z,n=Math.ceil(Math.hypot(a-u,b-v)/.13)
    for(let i=1;i<=n;i++){
      const tx=u+(a-u)*i/n,tz=v+(b-v)*i/n,next=floorAt(tx,tz,floor,x)
      assert(!blocked(tx,tz,next,.29,x,z),JSON.stringify({tx,tz,next}))
      const y=floorHeight(tx,tz,next)
      assert(Math.abs(y-h)<.1)
      if(next!==floor){assert(isStair(tx,tz));changes++}
      x=tx;z=tz;floor=next;h=y
    }
    if(x===1128.55)assert.equal(h,4)
  }
  assert.equal(floor,0)
  assert.equal(changes,2)
})

test('У марша нет бокового входа, а старую позицию можно покинуть в сторону нижнего зала',()=>{
  assert.equal(blocked(1104,216),false)
  assert.equal(blocked(1104,216,1),true)
  for(const floor of [0,1])assert(blocked(1124.95,208.27,floor))
  assert(blocked(1126.1,207.43,0,.29,1126,207.43))
  assert(!blocked(1125.9,207.43,0,.29,1126,207.43))
  assert.equal(floorAt(1125.9,207.43,0,1126),0)
  assert.equal(floorAt(1126.1,207.43,0,1126),0)
  assert(blocked(1123,207.43,1))
  assert(cameraBlocked(1124,212.85,1,0))
  assert(!cameraBlocked(1127.7,211,1,0))
  assert(!cameraBlocked(1127.7,214.75,1,0))
})

test('Серверные прямоугольники соответствуют мебели, стенам и лестнице',()=>{
  const geometry=JSON.parse(readFileSync(new URL('../../rust/crates/sk-rules/src/geometry/stormberg.json',import.meta.url)))
  const round=o=>JSON.parse(JSON.stringify(o,(_,v)=>typeof v==='number'?+v.toFixed(6):v))
  assert.deepEqual(geometry.upperFloors[0],round(innGeometry))
  for(const p of stairObstacles)assert(geometry.obstacles.some(q=>q.x===round(p).x&&q.z===round(p).z&&q.relocated))
  const {props}=furnishInnFloor()
  assert.equal(props.filter(p=>p.key.startsWith('bed_')&&p.info).length,3)
  assert(props.some(p=>p.info?.action==='Читать'))
})
