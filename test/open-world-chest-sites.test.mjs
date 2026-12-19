import '../tools/open-world/generate-chest-sites.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

test('Сундуки на улице совпадают с картой сервера, перед крышкой можно встать', async () => {
  const {streets, exitsRelocated} = await import('../tools/open-world/interiors-streets.ts')
  const {buildings, blocked} = await import('../tools/open-world/buildings.ts')
  const {chestSites} = await import('../tools/open-world/chest-sites.ts')
  const {waterAt} = await import('../tools/open-world/terrain.ts')
  const {obstacles} = JSON.parse(readFileSync(new URL('../rust/crates/sk-rules/src/geometry/stormberg.json',import.meta.url)))
  const lots = streets()
  for (const site of chestSites) {
    const index = buildings.findIndex(b=>b.id===site.building)
    const b = buildings[index]
    const p = lots[index].find(prop=>prop.info?.chestId===site.id)
    assert.equal(b.placeId, site.zone)
    assert.equal(site.floor, 0)
    assert.equal(p.key,'chest_wood')
    assert.equal(p.info.action,'Обыскать')
    assert.equal('items' in site,false)
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw)
    assert.ok(Math.hypot(b.x+p.x*c+p.z*s-site.x, b.z-p.x*s+p.z*c-site.z)<1e-6)
    const wall = obstacles.find(o=>o.x===site.x && o.z===site.z)
    assert.ok(wall.relocated && wall.width===p.w && wall.depth===p.d)
    assert.ok(exitsRelocated(0,0,0,.1,p.w,p.d))
    const yaw = b.yaw+Math.PI*p.turn/2
    const x = site.x+1.2*Math.sin(yaw), z = site.z+1.2*Math.cos(yaw)
    assert.ok(!blocked(x,z) && !waterAt(x,z),site.id)
    for (const o of obstacles) {
      const dx=x-o.x,dz=z-o.z
      const u=Math.abs(dx*Math.cos(o.yaw)-dz*Math.sin(o.yaw))
      const v=Math.abs(dx*Math.sin(o.yaw)+dz*Math.cos(o.yaw))
      assert.ok(Math.hypot(Math.max(0,u-o.width/2),Math.max(0,v-o.depth/2))>(o.radius??0)+.29,site.id)
    }
  }
})

test('Уличные маршруты жителей обходят общие сундуки на всём пути', async () => {
  const {residents} = JSON.parse(readFileSync(new URL('../data/open-world-residents.json',import.meta.url)))
  const {chests} = JSON.parse(readFileSync(new URL('../data/world-chests-2014.json',import.meta.url)))
  const {obstacles} = JSON.parse(readFileSync(new URL('../rust/crates/sk-rules/src/geometry/stormberg.json',import.meta.url)))
  for (const site of chests.filter(p=>!p.locked)) {
    const wall = obstacles.find(o=>o.x===site.x && o.z===site.z)
    const c = Math.cos(wall.yaw), s = Math.sin(wall.yaw)
    for (const person of residents.filter(r=>r.outside)) {
      const route = person.route?.length ? person.route : [person]
      const points = route.map(({x,z})=>[(x-site.x)*c-(z-site.z)*s,(x-site.x)*s+(z-site.z)*c])
      for (const [i,a] of points.entries()) {
        const b = points[(i+1)%points.length]
        // Интервал прохождения прямоугольника с учётом радиуса прохожего.
        let enter = 0, leave = 1
        for (const [axis,extent] of [wall.width/2+.34, wall.depth/2+.34].entries()) {
          const delta = b[axis]-a[axis]
          if (!delta) {
            if (Math.abs(a[axis])>=extent) enter=2
            continue
          }
          const t = (-extent-a[axis])/delta, u = (extent-a[axis])/delta
          enter = Math.max(enter,Math.min(t,u))
          leave = Math.min(leave,Math.max(t,u))
        }
        assert.ok(enter>leave,person.name+' пересекает '+site.name)
      }
    }
  }
})

test('Ивовый Брод — от пристани и весов свободны прямые пути к приёмщице и подход к сундуку', async () => {
  const {lineClear} = await import('../tools/open-world/navigation.ts')
  const {blocked} = await import('../tools/open-world/buildings.ts')
  const {willowTrail} = await import('../tools/open-world/willow-ground.ts')
  const {chestSites} = await import('../tools/open-world/chest-sites.ts')
  const site = chestSites.find(s=>s.id==='world-chest-willow-ford')
  const {obstacles} = JSON.parse(readFileSync(new URL('../rust/crates/sk-rules/src/geometry/stormberg.json',import.meta.url)))
  const yard = obstacles.filter(o=>Math.abs(o.x-618)<12 && Math.abs(o.z-990)<10)
  const occupied = (x,z)=>blocked(x,z,.32) || yard.some(o=>{
    const dx=x-o.x,dz=z-o.z
    const u=Math.abs(dx*Math.cos(o.yaw)-dz*Math.sin(o.yaw))
    const v=Math.abs(dx*Math.sin(o.yaw)+dz*Math.cos(o.yaw))
    return Math.hypot(Math.max(0,u-o.width/2),Math.max(0,v-o.depth/2))<(o.radius??0)+.32
  })
  const receiver = [618,986.5]
  for (const point of [[623,995],[612,991],[614,987]]) {
    assert.ok(lineClear(point,receiver,occupied))
    assert.ok(lineClear(receiver,point,occupied))
  }
  const road = [618,993.18], approach = [site.x,site.z+1.2]
  assert.ok(willowTrail(...road)>0)
  assert.ok(willowTrail(site.x,site.z)<0)
  assert.ok(lineClear(road,approach,occupied))
  assert.ok(lineClear(approach,road,occupied))
})
