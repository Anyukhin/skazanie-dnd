import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'
registerHooks({resolve(s,c,next) {
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s += '.ts'
  return next(s,c)
}})
const { buildings, blocked } = await import('./buildings.ts')
const { lineClear } = await import('./navigation.ts')
const { furnish } = await import('./interiors-layout.ts')
const { streets, exitsRelocated } = await import('./interiors-streets.ts')
const { landscape } = await import('./vegetation.ts')
const { northernFar } = await import('./northern-trees.ts')
const { roadDistance, waterAt } = await import('./terrain.ts')
const { places } = await import('./world.ts')
const square = places.find(p => p.id === 'astohan-mittlayd')
const homes = buildings.filter(b => b.placeId === square.id)
const lots = streets()
const props = homes.flatMap(b => lots[buildings.indexOf(b)].map(p => {
  const c=Math.cos(b.yaw), s=Math.sin(b.yaw)
  const x=b.x+p.x*c+p.z*s, z=b.z-p.x*s+p.z*c
  return {x,z,b,p,r:Math.hypot(p.w,p.d)/2,label:p.key+' / '+b.name}
}))

test('Митглайд — посадки и грузы оставляют тракт, торг и входы свободными', () => {
  for (const a of props.filter(a => a.p.relocated)) {
    const {x,z,b,r,label,p}=a
    assert.ok(!waterAt(x,z) && roadDistance(x,z)>r+2.45,label)
    const radius=Math.hypot(x-square.x,z-square.z)
    assert.ok(radius>r+6,label)
    assert.ok(Math.hypot(x-b.x,z-b.z)+r<Math.hypot(b.width,b.depth)/2+16,label)
    for (const q of props) {
      if (q!==a) assert.ok(Math.hypot(x-q.x,z-q.z)>r+q.r+.09,label+' / '+q.label)
    }
    for (const other of homes) {
      const c=Math.cos(other.yaw), s=Math.sin(other.yaw)
      const u=Math.abs((x-other.x)*c-(z-other.z)*s)
      const v=(x-other.x)*s+(z-other.z)*c, d=other.depth/2
      assert.ok(Math.hypot(Math.max(0,u-other.width/2),Math.max(0,Math.abs(v)-d))>r+.45,label)
      assert.ok(u>r+1.55 || v<d || v>d+r+6,label+' / '+other.name)
    }
    assert.ok(exitsRelocated(0,0,p.w <= p.d ? .1 : 0,p.d < p.w ? .1 : 0,p.w,p.d),label)
  }
})

test('У каждого дерева в клумбе есть дальняя модель и только одна преграда для старых позиций', () => {
  const forest=landscape(), plants=forest.cells.flat()
  const beds=props.filter(a => a.p.key==='detail_garden_bed')
  assert.ok(beds.length>0)
  for (const {x,z,p,label} of beds) {
    const tree=plants.find(q => Math.hypot(x-q.x,z-q.z)<.001 && q.height>3)
    assert.ok(tree && Object.hasOwn(northernFar,tree.species),label)
    assert.ok(p.relocated && p.h>.45 && !forest.blocked(x,z),label)
  }
})

function occupied(x,z) {
  return blocked(x,z,.32) || props.some(({p,b,x:u,z:v})=>{
    const c=Math.cos(b.yaw), s=Math.sin(b.yaw), dx=x-u, dz=z-v
    const [w,d]=p.turn%2?[p.d,p.w]:[p.w,p.d]
    return Math.hypot(Math.max(0,Math.abs(dx*c-dz*s)-w/2),Math.max(0,Math.abs(dx*s+dz*c)-d/2))<.32
  })
}

test('Участки оставляют запас для телеги, проход через пороги и маршруты у фасадов', () => {
  for (const b of homes) {
    assert.ok(roadDistance(b.x,b.z)>Math.hypot(b.width,b.depth)/2+3.2,b.name)
    const c=Math.cos(b.yaw), s=Math.sin(b.yaw)
    const point=(x,z)=>[b.x+x*c+z*s,b.z-x*s+z*c]
    const d=b.depth/2
    assert.ok(lineClear(point(0,d-1),point(0,d+3),occupied),b.name)
    for (const person of furnish(b).cast.filter(p=>p.outside)) {
      let from=point(person.x,person.z)
      assert.ok(!occupied(...from),person.info.name)
      for (const [x,z] of person.route??[]) {
        const to=point(x,z)
        assert.ok(lineClear(from,to,occupied),person.info.name+' / '+b.name)
        from=to
      }
    }
  }
})

test('Северный проход от площади огибает дом старосты в обе стороны', () => {
  const way=[[1064,755],[1052.74,755],[1052.74,730],[1053.76,730],[1053.76,710]]
  for (const route of [way,way.toReversed()]) {
    for (let i=1;i<route.length;i++) {
      assert.ok(lineClear(route[i-1],route[i],occupied),String(route[i]))
    }
  }
})
