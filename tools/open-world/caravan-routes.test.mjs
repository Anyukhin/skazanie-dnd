import { test } from 'node:test'
import assert from 'node:assert/strict'
import { obstacle, issue, deck } from './road-clearance.mjs'
const { sampleCaravan, caravanRoutes } = await import('./caravan-routes.ts')
const { toWorld, toAtlas } = await import('./world-space.ts')
const { roads, roadDistance } = await import('./terrain-grid.ts')
const { bridgeAt } = await import('./terrain.ts')

const meetings = {
  'stormberg/ash-watch':[980.36,186.50],
  'stormberg/mirror-lake':[1017.55,343.73],
  'mirror-lake/mittlayd':[1229.94,667.74],
}

function offset({worldX,worldZ,yaw},side,along) {
  const c=Math.cos(yaw),s=Math.sin(yaw)
  return toAtlas(worldX+side*c+along*s,worldZ-side*s+along*c)
}

test('Западная башня не пропускает телегу по исходной оси тракта',()=>{
  const {points}=roads.find(r=>r.to==='astohan-ash-watch')
  assert.ok(points.some((p,i)=>i&&issue(points[i-1],p,true)?.includes('стена')))
})

test('Стоянки караванов на суше совпадают со встречами, у обочины есть место для привала',()=>{
  assert.deepEqual(caravanRoutes.map(r=>r.id).sort(),Object.keys(meetings).sort())
  for(const r of caravanRoutes){
    const [start,rest,end]=r.stops
    assert.equal(start.meters,0)
    assert.equal(end.meters,r.length)
    assert.ok(rest.meters>5&&rest.meters<r.length-5)
    const [x,z]=meetings[r.id]
    assert.ok(Math.hypot(rest.x-x,rest.z-z)<.2)
    for(const stop of r.stops){
      const p=sampleCaravan(r,stop.meters)
      assert.ok(Math.hypot(stop.x-p.x,stop.z-p.z)<1e-6)
      assert.equal(bridgeAt(p.x,p.z),false)
      assert.equal(obstacle(p.x,p.z,true),undefined)
      if(stop===rest){
        const camp=offset(p,3,0)
        assert.equal(obstacle(...camp,true),undefined)
        assert.equal(bridgeAt(...camp),false)
      }
    }
  }
})

test('На шести конечных площадках упряжка может развернуться в радиусе 4,7 м',()=>{
  for(const r of caravanRoutes)for(const m of [0,r.length]){
    const p=sampleCaravan(r,m)
    for(let i=0;i<120;i++){
      const angle=Math.PI*i/60
      const rim=offset(p,4.7*Math.cos(angle),4.7*Math.sin(angle))
      const failure=issue([p.x,p.z],rim,false)
      assert.equal(failure,undefined,`${r.id}, ${m} м — ${failure}`)
    }
  }
})

for(const r of caravanRoutes)test(r.id+' — просвет, поворот, уклон и настил по всей длине упряжки',()=>{
  // Обе колеи и углы телеги 1,68 × 3 м. Лошадь идёт в 3 м от оси
  // в каждом направлении, поэтому её след продолжается за стоянкой.
  let previous, crossed=false
  const tracks=[[0,0]]
  for(const side of [-.84,.84])for(const along of [-1.5,0,1.5])tracks.push([side,along])
  for(const side of [-.712,.712])for(const along of [-.88,.88])tracks.push([side,along])
  for(const side of [-.45,.45])for(const along of [-1.1,1.1])tracks.push([side,along])
  for(let m=-5;m<=r.length+5;m+=.2){
    const p=sampleCaravan(r,m)
    const [u,v]=toWorld(p.x,p.z)
    assert.ok(Math.hypot(u-p.worldX,v-p.worldZ)<1e-6)
    assert.ok(roadDistance(p.x,p.z)<2.8)
    const samples=tracks.map(([side,along])=>offset(p,side,along))
    if(previous){
      const a=previous.p
      assert.ok(Math.abs(Math.hypot(p.worldX-a.worldX,p.worldZ-a.worldZ)-.2)<.001)
      const delta=p.yaw-a.yaw
      assert.ok(Math.abs(Math.atan2(Math.sin(delta),Math.cos(delta)))<=.2/6)
      assert.ok((p.worldX-a.worldX)*Math.sin(p.yaw)+(p.worldZ-a.worldZ)*Math.cos(p.yaw)>.199)
      samples.forEach((point,i)=>{
        const failure=issue(previous.samples[i],point,i===0)
        assert.equal(failure,undefined,`${m.toFixed(2)} м, след ${i} — ${failure}`)
        if(bridgeAt(...point)&&deck(...point)){
          assert.ok(roadDistance(...point)<=2.8)
          crossed=true
        }
      })
    }
    previous={p,samples}
  }
  if(r.id==='mirror-lake/mittlayd')assert.ok(crossed)
})
