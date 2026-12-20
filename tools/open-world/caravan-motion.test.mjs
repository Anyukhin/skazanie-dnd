import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {AnimationMixer,Box3,Vector3,Euler} from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {caravanMotion,caravanPace,carriagePlane,yieldToWalker} from './caravan-motion.ts'

registerHooks({resolve(s,c,next){
  if(s.startsWith('.')&&!s.endsWith('.ts')&&!s.endsWith('.js'))s+='.ts'
  return next(s,c)
}})
const {caravanRoutes}=await import('./caravan-routes.ts')

test('Два полных рейса по каждому тракту, остановки, развороты без обратного хода колёс',()=>{
  for(const route of caravanRoutes){
    const step=.05
    let previous=caravanMotion(route,0),rests=0,turns=0
    for(let i=1;i<=Math.ceil((route.length/caravanPace+32)*4/step);i++){
      const p=caravanMotion(route,i*step)
      assert.ok(p.meters>=-1e-8&&p.meters<=route.length+1e-8)
      assert.ok(p.travelled>=previous.travelled-1e-8)
      assert.ok(Math.abs(p.meters-previous.meters)<=caravanPace*step+1e-8)
      assert.ok(Math.abs(p.heading-previous.heading)<step*.53)
      assert.ok(Math.abs(p.speed-previous.speed)<step)
      if(!p.speed&&previous.speed&&Math.abs(p.meters-route.stops[1].meters)<1e-8)rests++
      if(p.turn===1&&previous.turn<1)turns++
      if(p.turn>0&&p.turn<1)assert.equal(p.speed,0)
      previous=p
    }
    assert.equal(rests,4)
    assert.equal(turns,4)
  }
})

test('Обе колеи касаются дороги и при продольном, и при поперечном уклоне',()=>{
  for(const yaw of [0,.38,1.7,-2.61]){
    const terrain=(x,z)=>3+.22*x-.17*z
    const {height,pitch,roll}=carriagePlane(terrain,11,8,yaw,.88,.712)
    for(const x of [-.712,.712])for(const z of [-.88,.88]){
      const point=new Vector3(x,0,z).applyEuler(new Euler(pitch,yaw,roll,'YXZ'))
      const expected=terrain(11+point.x,8+point.z)
      assert.ok(Math.abs(expected-height-point.y)<1e-6)
    }
  }
})

test('Экспорт обоза содержит четыре колеса, стоянку и четырёхтактный шаг с опорой на землю',async()=>{
  const bytes=readFileSync(new URL('./caravan.glb',import.meta.url))
  const {scene,animations}=await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer,'')
  const wagon=scene.getObjectByName('Wain'),horse=scene.getObjectByName('Gelding')
  assert.ok(scene.getObjectByName('TradingPost'))
  assert.equal(wagon.children.length,4)
  for(const wheel of wagon.children){
    const box=new Box3().setFromObject(wheel,true)
    assert.ok(Math.abs(box.min.y)<.001&&Math.abs(box.max.y-.88)<.001)
  }
  const mixer=new AnimationMixer(horse)
  mixer.clipAction(animations[0]).play()
  const feet=['ForeL','ForeR','HindL','HindR'].map(name=>horse.getObjectByName(name+'Hoof'))
  const grounded=new Map(feet.map(f=>[f,0]))
  for(let i=0;i<24;i++){
    mixer.setTime(i/24)
    scene.updateMatrixWorld(true)
    let support=0
    for(const foot of feet){
      const h=new Box3().setFromObject(foot,true).min.y
      assert.ok(h>-.01&&h<.19,`${foot.name} в кадре ${i} на высоте ${h}`)
      if(h<.011){
        support++
        grounded.set(foot,grounded.get(foot)+1)
      }
    }
    assert.ok(support>=2)
  }
  for(const ticks of grounded.values())assert.ok(ticks>=13&&ticks<19)
})

test('Возница тормозит перед пешеходом и плавно трогается после освобождения колеи',()=>{
  let rate=1,distance=8
  for(let i=0;i<200;i++){
    rate=yieldToWalker(distance,.3,rate,.05)
    distance-=caravanPace*.05*rate
  }
  assert.equal(rate,0)
  assert.ok(distance>=2.2&&distance<=2.4)
  rate=yieldToWalker(distance,1.8,rate,.05)
  assert.ok(rate>0&&rate<1)
  for(let i=0;i<20;i++)rate=yieldToWalker(distance,1.8,rate,.05)
  assert.equal(rate,1)
  assert.equal(yieldToWalker(-1,0,rate,.05),1)
})
