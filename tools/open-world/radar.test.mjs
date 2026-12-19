import {registerHooks} from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'
registerHooks({resolve(s,c,next){
  if(s.endsWith('.json'))return {...next(s,c),importAttributes:{type:'json'}}
  if(s.startsWith('.')&&!/\.[cm]?[jt]s$/.test(s))s+='.ts'
  return next(s,c)
}})
const {battleLayer,terrainInk,zoomIndex}=await import('./radar.ts')
const {toWorld}=await import('./world-space.ts')
const {roads}=await import('./terrain-grid.ts')

test('Мини-карта сохраняет масштаб на границах и меняет его на одну ступень за прокрутку',()=>{
  assert.equal(zoomIndex(0,-120),0)
  assert.equal(zoomIndex(2,120),3)
  assert.equal(zoomIndex(4,120),4)
  assert.equal(zoomIndex(4,-1),3)
})

test('Дороги идут по тракту, море и суша различаются у Штормберга',()=>{
  const path=roads[0].points
  const road=terrainInk(...path[0])
  assert.deepEqual(terrainInk(...path[Math.floor(path.length/2)]),road)
  const [r,,b]=terrainInk(1330,100)
  assert.ok(b>r)
  const [red,,blue]=terrainInk(1104,201)
  assert.ok(red>blue)
})

test('Мини-карта боя берёт только текущие открытые клетки и живых участников проекции',()=>{
  const actor={x:2,y:1,kind:'enemy',alive:true,side:1}
  const combat={center:{x:1104,z:201},originCell:{x:1,y:1},heroId:'self',
    cells:[{x:1,y:1,blocked:false},{x:2,y:1,blocked:true}],
    actors:[{...actor,id:'self',kind:'hero',x:1},{...actor,id:'hidden',x:3},
      {...actor,id:'dead',alive:false},{...actor,id:'seen',point:{x:3.1,z:1.524}},
      {...actor,id:'ally',kind:'hero',x:1,side:2}]}
  const {cells,markers}=battleLayer(combat)
  const [x,z]=toWorld(1104,201)
  assert.equal(cells.length,2)
  assert.equal(cells[1].blocked,true)
  assert.equal(markers.length,2)
  assert.equal(markers[0].enemy,true)
  assert.ok(Math.abs(markers[0].x-x-1.576)<1e-8)
  assert.equal(markers[1].enemy,false)
  assert.ok(Math.abs(markers[1].z-z-.762)<1e-8)
  assert.deepEqual(battleLayer({...combat,cells:[]}),{cells:[],markers:[]})
})
