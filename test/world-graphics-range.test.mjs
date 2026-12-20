import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeGraphics,drawRange} from '../src/world-graphics.ts'

test('Старый профиль сохраняет настройки, получает сглаживание и дальность травы',()=>{
  const profile=normalizeGraphics({distance:'far',detail:1.6,density:1.5,shadows:0,resolution:.75,occlusion:0,fps:true})
  assert.equal(profile.vegetationRange,720)
  assert.equal(profile.grassRange,720)
  assert.equal(profile.bladeRange,24)
  for(const bladeRange of [12,24,40,64]){
    const choice=normalizeGraphics({bladeRange,grassRange:320,vegetationRange:80})
    assert.deepEqual([choice.bladeRange,choice.grassRange,choice.vegetationRange],[bladeRange,320,80])
  }
  assert.equal(normalizeGraphics({bladeRange:9999}).bladeRange,24)
  assert.equal(normalizeGraphics({vegetationRange:1400}).grassRange,1400)
  for(const grassRange of [32,80,160,320,720,1400,2600]){
    const settings=normalizeGraphics({grassRange,vegetationRange:160})
    assert.equal(settings.grassRange,grassRange)
    assert.equal(settings.vegetationRange,160)
    assert.deepEqual(normalizeGraphics(JSON.parse(JSON.stringify(settings))),settings)
  }
  assert.equal(profile.vegetationAA,true)
  assert.equal(profile.shadows,0)
  assert.equal(profile.fps,true)
  assert.deepEqual(drawRange(profile),{distance:1400,detail:1.6})
})

test('Уровни растительности не меняют обзор построек, ложные значения не попадают в отрисовку',()=>{
  for(const distance of ['near','standard','far','world']){
    for(const vegetationRange of [80,160,320,720,1400,2600]){
      const options=normalizeGraphics({distance,vegetationRange,vegetationAA:false})
      assert.equal(options.vegetationAA,false)
      assert.equal(options.vegetationRange,vegetationRange)
      assert.equal(options.distance,distance)
    }
  }
  for(const wrong of [-1,0,Infinity,NaN,'320',null]){
    assert.equal(normalizeGraphics({vegetationRange:wrong}).vegetationRange,720)
    assert.equal(normalizeGraphics({vegetationAA:wrong}).vegetationAA,true)
  }
})
