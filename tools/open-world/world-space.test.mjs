import {registerHooks} from 'node:module'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
registerHooks({resolve(s,c,next){
  if(s.startsWith('.')&&!s.endsWith('.ts')&&!s.endsWith('.js'))s+='.ts'
  return next(s,c)
}})
const {toWorld,toAtlas,worldDistance,worldAreaScale,worldScale,worldZones}=await import('./world-space.ts')
const {roads,width,depth}=await import('./terrain-grid.ts')
const city=JSON.parse(readFileSync(new URL('../../rust/crates/sk-rules/src/geometry/stormberg.json',import.meta.url)))
const close=(a,b,tol=1e-7)=>assert.ok(Math.abs(a-b)<tol,`${a} ≠ ${b}`)

test('Переходы между площадками не пересекаются и не меняют ориентацию поверхности',()=>{
  assert.deepEqual(city.space,{scale:worldScale,zones:worldZones})
  for (const [i,[a,b,c,d,r]] of worldZones.entries()) {
    for(const [e,f,g,h,s] of worldZones.slice(i+1)){
      const gap=Math.hypot(Math.max(0,a-f,e-b),Math.max(0,c-h,g-d))
      assert.ok(gap>=r+s,`${a},${c} — ${e},${g}`)
    }
  }
  for(let x=0;x<=width;x+=4)for(let z=0;z<=depth;z+=4) {
    const [u,v]=toWorld(x,z)
    const [a,b]=toAtlas(u,v)
    close(a,x);close(b,z)
    const [ax,az]=toWorld(x+.001,z),[bx,bz]=toWorld(x,z+.001)
    const area=((ax-u)*(bz-v)-(bx-u)*(az-v))*1e6
    assert.ok(area>.999)
    close(area,worldAreaScale(x,z),.001)
  }
})

test('Застройка, причалы, проходы и боевые площадки перенесены без изменения масштаба',()=>{
  for(const p of [...city.places,...city.buildings,...city.piers,...city.warehouses,...city.fortifications,
    {x:1177,z:361,radius:20},{x:970,z:334,radius:20},{x:631,z:998,radius:14},
    {x:1017.25,z:602.5,radius:14},{x:1046.7,z:670.3,radius:14},{x:837,z:794,radius:14},{x:870,z:752,radius:14}]) {
    const [x,z]=toWorld(p.x,p.z)
    const w=p.radius??p.width/2,d=p.radius??p.depth/2
    const c=Math.cos(p.yaw??0),s=Math.sin(p.yaw??0)
    for(const a of [-w,w])for(const b of [-d,d]) {
      const dx=a*c+b*s,dz=b*c-a*s
      const [u,v]=toWorld(p.x+dx,p.z+dz)
      close(u-x,dx);close(v-z,dz)
    }
  }
  close(worldDistance(640,750,644,750),5)
  close(worldDistance(1104,224,1104,220),4)
})

test('Все тракты растянуты между поселениями, оба внутренних пути сохранены',t=>{
  let before=0,after=0,local=0
  for (const {from,to,points} of roads) {
    let a=0,b=0
    for(let i=1;i<points.length;i++){
      const [x,z]=points[i-1],[u,v]=points[i]
      const mx=(x+u)/2,mz=(z+v)/2
      const d=worldDistance(x,z,u,v)
      close(d,worldDistance(u,v,x,z))
      close(d,worldDistance(x,z,mx,mz)+worldDistance(mx,mz,u,v),.003)
      a+=Math.hypot(x-u,z-v);b+=d
    }
    if(to==='astohan-ash-watch'||to==='astohan-eldrin-heart'){close(a,b);local++}
    else assert.ok(b/a>=1.2&&b/a<=1.305,`${from} → ${to} ${b/a}`)
    t.diagnostic(`${from} → ${to} · ${a.toFixed(1)} → ${b.toFixed(1)} м`)
    before+=a;after+=b
  }
  assert.equal(local,2)
  assert.ok(after/before>=1.24&&after/before<=1.26)
  t.diagnostic(`Всего ${before.toFixed(2)} → ${after.toFixed(2)} м`)
})
