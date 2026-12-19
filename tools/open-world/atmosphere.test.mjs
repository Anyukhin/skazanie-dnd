import test from 'node:test'
import assert from 'node:assert/strict'
import {ShaderChunk} from 'three'
import {atmosphere,hazeRange,sunVector,positionSun} from './atmosphere.ts'

test('Солнце меняет направление, в полдень находится выше, ночью светит луна',()=>{
  positionSun(6.25,0)
  const dawn=sunVector.clone()
  positionSun(13,0)
  assert.ok(dawn.x>0&&sunVector.y>dawn.y)
  positionSun(19.5,0)
  assert.ok(sunVector.x<0&&Math.abs(dawn.y-sunVector.y)<.001)
  for(const time of [23,0,4]){
    positionSun(time,0)
    assert.ok(sunVector.y>0&&Math.abs(sunVector.length()-1)<1e-6)
  }
})
test('На улице дымка начинается после ближних предметов и до первой линии дальних домов',()=>{
  for(const distance of [180,720,1400,2600]){
    const street=hazeRange(0,103,0,distance,0)
    assert.ok(street.start>10&&street.start<35)
    assert.equal(street.end,distance)
    const high=hazeRange(1,103,0,distance,0)
    assert.ok(high.start>street.start&&high.end>high.start)
    assert.ok(hazeRange(0,103,1,distance,0).start>2600)
  }
})
test('Материалы Three используют тот же закон рассеяния, что и море',()=>{
  atmosphere()
  atmosphere()
  assert.match(ShaderChunk.fog_fragment,/cityMist\(vFogDepth,fogNear,fogFar\)/)
  assert.equal(ShaderChunk.fog_pars_fragment.split('float cityMist(').length,2)
})
