import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three'
import { blades,card,grassDetail,grassRanges,grassStep } from './grass-detail.ts'

test('Во всех настройках стебли доходят до заданного расстояния, а смена идёт за границей',()=>{
  const detail=grassDetail()
  for(const bladeRange of [12,24,40,64])for(const range of [32,80,160,320,720,1400,2600]){
    for(const quality of [.64,1,1.32]){
      const {full,end,radius}=grassRanges(bladeRange,range,quality)
      assert.equal(full,Math.min(bladeRange,range))
      assert.equal(end,Math.min(full+8,range))
      assert(radius>=end&&radius<=range)
      detail.begin(undefined,full,end)
      const mode=d=>detail.select(0,0,-d,d*d)
      assert.equal(mode(0),blades)
      // Во время движения возможен сдвиг на шаг кэша до следующего отбора.
      for(let d=0;d<radius;d+=.25)for(const step of [-grassStep,0,grassStep]){
        const visible=mode(Math.max(0,d+step))
        if(d<=full)assert(visible&blades)
        if(d>full)assert(visible&card)
        if(d>full&&d<end)assert(visible&blades)
      }
      if(radius>end+grassStep+1)assert.equal(mode(end+grassStep+1),card)
    }
  }
})

test('По краям кадра сохраняется запас на поворот, а трава за спиной отсекается',()=>{
  const camera=new PerspectiveCamera(54,16/9,.08,900)
  const detail=grassDetail()
  camera.updateMatrixWorld()
  detail.begin(camera,64,72)
  assert.equal(detail.select(0,0,32,32**2),0)
  assert.equal(detail.select(0,0,-32,32**2),blades)
  assert.equal(detail.select(33,0,-32,33**2+32**2),blades)
  assert.equal(detail.select(53,0,-32,53**2+32**2),0)
  camera.rotation.y=Math.PI
  camera.updateMatrixWorld()
  detail.begin(camera,64,72)
  assert.equal(detail.select(0,0,32,32**2),blades)
  assert.equal(detail.select(0,0,-32,32**2),0)
})
