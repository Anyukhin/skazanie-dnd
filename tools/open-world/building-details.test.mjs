import { registerHooks } from 'node:module'
import { readFile } from 'node:fs/promises'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { Box3, Vector3, Matrix4, Raycaster } from 'three'
import test from 'node:test'
import assert from 'node:assert/strict'
registerHooks({resolve(specifier,context,next) {
  if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) specifier += '.ts'
  return next(specifier,context)
}})
const { buildings }=await import('./buildings.ts')
const { buildingDetails, attachDetails }=await import('./building-details.ts')
const { upperStorey } = await import('./building-storeys.ts')
const loader = new GLTFLoader()
async function load(file) {
  const b = await readFile(new URL(file,import.meta.url))
  return (await loader.parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'')).scene
}
const kit = await load('./building-details.glb')
const roofs = await load('./building-kit.glb')
const seeds = [0,1,7,13,170,12707,33883]
const settlements = new Set(['astohan-stormberg','astohan-mittlayd','astohan-redstone','astohan-willow-ford'])
const { heightAt } = await import('./terrain.ts')

test('Детали из Blender собраны под крышей, исходные модели крыш не меняются',()=>{
  const used = new Set()
  for (const seed of seeds) for (const b of buildings) {
    const parts = buildingDetails(b, buildings, seed)
    const roof = roofs.getObjectByName('Realm_'+b.model+'Roof').clone()
    if (!settlements.has(b.placeId)) assert.deepEqual(parts, [])
    attachDetails(kit,b,roof,buildings,seed)
    if (!parts.length) {
      assert.equal(roof.children.length,0)
      continue
    }
    for (const p of parts) {
      used.add(p.name)
      if (['Kiln','Cowl','Twins'].includes(p.name)) {
        const { position } = roof.geometry.attributes
        const rise = upperStorey(b)?.rise ?? 0
        const rim = new Box3(), point = new Vector3()
        for (let i=0;i<position.count;i++) {
          point.fromBufferAttribute(position,i)
          if (Math.abs(point.y+rise-p.y)<.001) rim.expandByPoint(point)
        }
        assert.ok(rim.getCenter(point).distanceTo(new Vector3(p.x,p.y-rise,p.z)) < .001, b.name)
      }
    }
    assert.equal(roof.children.length,1)
    const mesh = roof.children[0]
    assert.equal(mesh.material,roof.material)
    assert.ok(mesh.geometry.attributes.color.count > 0)
    assert.ok(mesh.geometry.attributes.position.array.every(Number.isFinite))
  }
  assert.equal(used.size,kit.children.length)
})

const { streets } = await import('./interiors-streets.ts')
const lots = streets()
// Высокие предметы во дворах проверяем в том же масштабе, что и уличный реквизит.
const streetsWithDetails = buildings.filter(b => settlements.has(b.placeId))
const obstacles = streetsWithDetails.flatMap(b => {
  const world = new Matrix4().makeRotationY(b.yaw).setPosition(b.x,b.y,b.z)
  return lots[buildings.indexOf(b)].filter(p => p.h+p.y > 2.25).map(p => {
    const pose = new Matrix4().makeRotationY(p.turn*Math.PI/2).setPosition(p.x,p.y+p.h/2,p.z)
    const bounds = new Box3().setFromCenterAndSize(new Vector3(),new Vector3(p.w,p.h,p.d))
    return { bounds: bounds.applyMatrix4(pose).applyMatrix4(world), name: p.key }
  })
})

test('Пристройки оставляют проходы и вывески открытыми на разных сидах',()=>{
  for (const seed of seeds) {
    const placed = [...obstacles]
    for (const b of streetsWithDetails) {
      const parts = buildingDetails(b,streetsWithDetails,seed)
      const door = new Box3(new Vector3(-1.1,0,b.depth/2-1),new Vector3(1.1,2.35,b.depth/2+2.5))
      assert.deepEqual(parts, buildingDetails(b,streetsWithDetails.toReversed(),seed))
      const sign = new Box3().setFromCenterAndSize(new Vector3(0,3.38,b.depth/2+.805),new Vector3(3.12,.975,.02))
      const world = new Matrix4().makeRotationY(b.yaw).setPosition(b.x,b.y,b.z)
      for (const p of parts) {
        const detail = kit.getObjectByName('Town_'+p.name).clone()
        detail.scale.y = p.scaleY ?? 1
        detail.position.set(p.x,p.y,p.z)
        detail.rotation.y = p.yaw
        const bounds = new Box3().setFromObject(detail)
        assert.ok(!bounds.intersectsBox(door),b.name+' / вход')
        if (b.kind !== 'house') assert.ok(!bounds.intersectsBox(sign),b.name)
        bounds.applyMatrix4(world)
        for (let ix=0;ix<=4;ix++) for (let iz=0;iz<=4;iz++) {
          const x = bounds.min.x + (bounds.max.x-bounds.min.x)*ix/4
          const z = bounds.min.z + (bounds.max.z-bounds.min.z)*iz/4
          assert.ok(bounds.min.y-heightAt(x,z)>2.35,b.name+' / '+p.name+' / '+seed)
        }
        for (const other of streetsWithDetails) {
          if (other.id === b.id) continue
          const pose = new Matrix4().makeRotationY(other.yaw).setPosition(other.x,other.y+5,other.z)
          const block = new Box3().setFromCenterAndSize(new Vector3(),new Vector3(other.width+1.4,10,other.depth+1.4))
          assert.ok(!bounds.intersectsBox(block.applyMatrix4(pose)),b.name+' / '+other.name)
        }
        for (const existing of placed) {
          assert.ok(!bounds.intersectsBox(existing.bounds),b.name+' / '+existing.name)
        }
        placed.push({bounds,name:b.name})
      }
    }
  }
})

test('Жилые кварталы получают детали по соседству, отдельные посты и культовые здания остаются без них',()=>{
  const counts = new Map()
  for (const b of buildings) {
    if (buildingDetails(b,buildings).length) counts.set(b.placeId,(counts.get(b.placeId)??0)+1)
  }
  assert.deepEqual(counts,new Map([
    ['astohan-stormberg',50],['astohan-mittlayd',9],['astohan-redstone',6],['astohan-willow-ford',4],
  ]))
  const house = {...buildings.find(b=>b.model==='Oak'&&b.kind==='house'),placeId:'new-village'}
  const other = {...house,id:'neighbor',x:house.x+30}
  assert.ok(buildingDetails(house,[house,other]).length)
  assert.deepEqual(buildingDetails(house,[house,{...other,x:house.x+51}]),[])
  assert.deepEqual(buildingDetails(house,[house,{...other,placeId:'other'}]),[])
  assert.deepEqual(buildingDetails({...house,kind:'temple'},[house,other]),[])
})

test('Кровля эркера под скатом не выступает поверх черепицы с обеих сторон',()=>{
  const models = new Set()
  const ray = new Raycaster()
  const point = new Vector3(), down = new Vector3(0,-1,0)
  for (const seed of seeds) for (const b of streetsWithDetails) {
    const oriel = buildingDetails(b,buildings,seed).find(p=>p.name==='Oriel')
    if (!oriel || b.model.endsWith('High') || models.has(b.model)) continue
    const roof = roofs.getObjectByName('Realm_'+b.model+'Roof').clone()
    attachDetails(kit,b,roof,buildings,seed)
    const { position } = roof.children[0].geometry.attributes
    for (const side of [-1,1]) {
      let checked = 0
      for (let i=0;i<position.count;i++) {
        point.fromBufferAttribute(position,i)
        const offset = Math.abs(point.x)-b.width/2
        if (offset<0 || offset>.62 || point.y<5.8) continue
        ray.set(new Vector3(side*Math.abs(point.x),16,point.z),down)
        const surface = ray.intersectObject(roof,false)[0]
        if (!surface) continue
        assert.ok(surface.point.y>point.y,b.name+' '+side+' '+(point.y-surface.point.y))
        checked++
      }
      assert.ok(checked>0,b.name)
    }
    models.add(b.model)
  }
  assert.deepEqual(models,new Set(['Oak','Tile','Hall']))
})

test('В таверне и ратуше открыты верхние окна и просвет до кровли', async ()=>{
  const { extendBuilding } = await import('./building-storeys.ts')
  const storeys = await load('./building-storeys.glb')
  const special = buildings.filter(upperStorey)
  assert.deepEqual(special.map(b=>b.model).sort(),['Crown','Hall'])
  for (const b of special) {
    const part = name => roofs.getObjectByName('Realm_'+b.model+name).clone()
    const walls = [0,1,2,3].map(i=>part('Wall'+i))
    const roof = part('Roof'), far = part('Far')
    extendBuilding(storeys,b,walls,roof,far)
    roof.updateMatrixWorld()
    const ceiling = new Raycaster(new Vector3(1,1,.28),new Vector3(0,1,0)).intersectObject(roof)[0]
    assert.ok(ceiling && ceiling.point.y>7.7 && ceiling.point.y<8.1,b.name)
    const silhouette = new Box3().setFromObject(far)
    assert.ok(silhouette.min.y<0 && silhouette.max.y>10,b.name)
    for (const [i,wall] of walls.entries()) {
      wall.updateMatrixWorld()
      const a=i*Math.PI/2, outward=new Vector3(Math.sin(a),0,Math.cos(a))
      const half=(i%2 ? b.depth : b.width)/2
      const bays=Math.round(2*half/3.1)
      // Горизонтальные лучи изнутри пересекают кладку по краям каждого
      // окна и проходят между импостами. Внешние вывески за стеной не учитываем.
      const blocked = x => {
        const eye = new Vector3(x*Math.cos(a),5.88,-x*Math.sin(a))
        return new Raycaster(eye,outward,0,(i%2 ? b.width : b.depth)/2+.05).intersectObject(wall).length>0
      }
      for (let j=0;j<bays;j++) {
        const x=-half+(j+.5)*2*half/bays
        assert.ok(!blocked(x+.33),b.name+' '+i+' '+j)
        assert.ok(blocked(x+.87),b.name+' '+i+' '+j)
      }
    }
  }
})

test('Митглайд — проходы в десять домов и силуэты ремёсел с обеих сторон улицы', async () => {
  const { blocked } = await import('./buildings.ts')
  const { facadeName } = await import('./facades.ts')
  const { mountTradeSign } = await import('./mittlayd-architecture.ts')
  const trades = await load('./mittlayd-architecture.glb')
  const used = new Set()
  let checked = 0
  for (const b of buildings) {
    const wall = roofs.getObjectByName('Realm_' + facadeName(b)).clone()
    mountTradeSign(trades, b, wall)
    if (b.placeId !== 'astohan-mittlayd') {
      assert.equal(wall.children.length, 0)
      continue
    }
    checked++
    const d = b.depth / 2, c = Math.cos(b.yaw), s = Math.sin(b.yaw)
    for (const x of [-.54, 0, .54]) {
      for (let z = d - .95; z <= d + 2.5; z += .1) {
        assert.equal(blocked(b.x + c*x + s*z, b.z + c*z - s*x), false, b.name)
      }
      for (const y of [.15, 1, 2.14]) {
        const ray = new Raycaster(new Vector3(x, y, d+3), new Vector3(0,0,-1), 0, 4)
        assert.equal(ray.intersectObject(wall).length, 0, b.name)
      }
    }
    assert.equal(wall.children.length, b.kind === 'house' ? 0 : 1)
    if (!wall.children.length) continue
    const sign = wall.children[0]
    const bounds = new Box3().setFromObject(sign)
    assert.ok((bounds.min.x > 1.56 || bounds.max.x < -1.56) && bounds.min.y > 2.4 && bounds.min.z < d, b.name)
    // Маркизы над окнами могут пересечь щит даже при свободном входе.
    for (let y = 2.85; y < 3.42; y += .04) {
      const eye = new Vector3(sign.position.x, y, d+2.55)
      const ray = new Raycaster(eye, new Vector3(0,0,-1), 0, 2.12)
      assert.equal(ray.intersectObject(wall, false).length, 0, b.name)
    }
    if (b.model === 'Mill') assert.ok(bounds.max.y < 4)
    for (const side of [-1, 1]) {
      const eye = sign.position.clone()
      eye.x += side * 2
      const ray = new Raycaster(eye, new Vector3(-side,0,0), 0, 2)
      assert.ok(ray.intersectObject(sign).length, b.name)
    }
    used.add(sign.name)
  }
  assert.equal(checked, 10)
  assert.equal(used.size, 5)
})
