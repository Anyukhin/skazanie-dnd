import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

registerHooks({resolve(s,c,next){
  if (s.startsWith('.') && !/\.[a-z]+$/i.test(s)) s+='.ts'
  return next(s,c)
}})
const {moorings,harborAt,deckRects}=await import('../harbor.ts')
const {waterAt,heightAt}=await import('../terrain.ts')
const {blocked}=await import('../buildings.ts')
const {harborPropUrls}=await import('../harbor-props.ts')

test('Лодки помещаются на воде даже при качке и не пересекают причалы',()=>{
  const glb=readFileSync(new URL(harborPropUrls.detail_rowboat))
  const model=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)))
  const shape=model.accessors[model.meshes[0].primitives[0].attributes.POSITION]
  const extent=i=>Math.max(Math.abs(shape.min[i]),Math.abs(shape.max[i]))
  const hulls=moorings.map(([x,z,scale,yaw])=>{
    // Добавляем запас на крен и дифферент, учитываем поперечные швартовки.
    const a=extent(0)+.025,b=extent(2)+.016
    const c=Math.abs(Math.cos(yaw)),s=Math.abs(Math.sin(yaw))
    return {x,z,width:2*scale*(a*c+b*s),depth:2*scale*(a*s+b*c)}
  })
  for (const hull of hulls) {
    const {x,z,width,depth}=hull
    assert(waterAt(x,z))
    for (const p of [...deckRects,...hulls]) {
      if (p===hull) continue
      // Идти можно до отметки в 20 см от торца, но настил выступает дальше.
      const margin=deckRects.includes(p)?.2:0
      assert(Math.abs(x-p.x)>(width+p.width)/2+margin || Math.abs(z-p.z)>(depth+p.depth)/2+margin,
        'Занята стоянка лодки '+x+', '+z)
    }
  }
})

test('По малому молу можно выйти на соседний причал без прыжка',()=>{
  for (let k=0;k<=400;k++) {
    const z=197+k/20
    assert(harborAt(1216,z))
    assert(!blocked(1216,z,.34))
    assert.equal(heightAt(1216,z),1)
  }
  assert(!harborAt(1213,201))
  assert(!harborAt(1219,201))
})
