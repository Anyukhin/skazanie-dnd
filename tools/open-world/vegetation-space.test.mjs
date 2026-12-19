import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// До границы с WebGL проверяем настоящие посадки, отсев, выбор моделей
// и кэш при движении. Вместо отрисовки записываем очереди экземпляров.
const hooks=registerHooks({resolve(s,c,next){
  if (s.endsWith('.json')) return {...next(s,c),importAttributes:{type:'json'}}
  if(s==='./vegetation-models'||s==='./distant-meadow'){
    const source=s==='./vegetation-models' ? 'export const loadPlants=async scene=>scene.models'
      : 'export const distantMeadow=scene=>scene.far'
    return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(source)}
  }
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s+='.ts'
  return next(s,c)
}})
const {landscape,buildVegetation}=await import('./vegetation.ts')
const {worldPlant,extraGrass,patchBounds,distanceSquared,slopeAt}=await import('./vegetation-space.ts')
const {toWorld,toAtlas,worldScale}=await import('./world-space.ts')
const {heightAt}=await import('./terrain.ts')
hooks.deregister()

test('Площадь луга и наклон стеблей учитывают растяжение вне города',()=>{
  const count=(x,z)=>extraGrass(x,z,23,()=>.5).length/2
  assert.equal(count(1056,736),0)
  assert.equal(count(240,336),Math.round(23**2*(worldScale**2-1)))
  const slope=slopeAt([1,0],[4,1],[2,2],.5,-.5)
  assert.ok(Math.abs(3*slope[0]+slope[1]-.5)<1e-8)
  assert.ok(Math.abs(slope[0]+2*slope[1]+.5)<1e-8)
  for(const [x,z] of [[976,752],[1136,576],[904,384]]){
    const bounds=patchBounds(x,z,16)
    for(let i=0;i<=16;i++)for(let j=0;j<=16;j++)
      assert(distanceSquared(bounds,...toWorld(x+i,z+j))<.25)
  }
})

test('Одинаковые стволы и препятствия в атласе, кроны и травы в метрах сцены',async()=>{
  const atlas=landscape()
  const trees=atlas.cells.flat().filter(p=>['oak','pine','crown'].includes(p.species))
  const tree=trees.find(p=>p.x<540&&p.x>400&&p.z>350&&p.z<580)
  assert(tree)
  const batches={near:[],mid:[],far:[]}
  let wind,far
  const scene={
    far:(x,z)=>{far=[x,z]},
    models:{
      animate:(x,z)=>{wind=[x,z]},
      add:p=>batches.near.push(p),mid:p=>batches.mid.push(p),distant:p=>batches.far.push(p),flush(){},
    }
  }
  const forest=await buildVegetation(scene)
  const {x,z}=tree
  const expected=worldPlant(tree)
  assert.deepEqual([expected.x,expected.z],toWorld(x,z))
  assert.equal(expected.width,tree.width*worldScale)
  assert.equal(expected.height,tree.height)
  assert(forest.blocked(x,z))
  for(let i=0;i<trees.length;i+=19){
    const p=trees[i]
    assert.equal(forest.blocked(p.x,p.z),atlas.blocked(p.x,p.z))
  }
  for(const [distance,batch] of [[0,'near'],[-92,'mid'],[350,'far']]){
    for(const values of Object.values(batches))values.length=0
    const [ax,az]=toAtlas(expected.x+distance,expected.z)
    forest.update(ax,az,1,false,1,1,420,undefined,400)
    assert.deepEqual(wind,toWorld(ax,az))
    assert.deepEqual(far,[ax,az])
    const selected=batches[batch].find(p=>p.x===expected.x&&p.z===expected.z)
    assert.deepEqual(selected,expected,batch)
    if(distance===0){
      const grass=batches.near.filter(p=>p.species==='grass')
      assert(grass.length>20)
      for(const p of grass){
        assert(Math.hypot(p.x-wind[0],p.z-wind[1])<=35)
        assert(Math.abs(heightAt(...toAtlas(p.x,p.z))-p.height*.095-p.y)<1e-5)
      }
    }
  }
})
