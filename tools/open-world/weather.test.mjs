import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {createWeather,wetness,thunder,gustStrength} from './weather.ts'

function sample(party,request){
  const scene=new T.Scene(),sky=new T.ShaderMaterial(),fog=new T.Fog(0xffffff,18,720)
  const key=new T.DirectionalLight(),fill=new T.HemisphereLight(),eye=new T.Vector3()
  const weather=createWeather(scene,sky,fog,key,fill,party,request)
  function frame(dt,server,inside=false,overhead=0){
    fog.near=18;fog.far=720;fog.color.setHex(0xffffff)
    key.intensity=2.65;fill.intensity=1.39
    weather.update(dt,server,eye,inside,overhead,0)
    return weather.mode()
  }
  return {weather,frame,fog,sky,drops:scene.children[0]}
}

test('В партии URL, переключение и ход времени не заменяют состояние сервера',()=>{
  const {frame,weather,drops,fog}=sample(true,'storm')
  assert.equal(frame(0,undefined),'clear')
  weather.next()
  assert.equal(frame(270,'overcast'),'overcast')
  assert.equal(drops.visible,false)
  assert.equal(frame(20,'fog'),'fog')
  assert.ok(fog.far<=49)
  assert.equal(frame(15,'rain'),'rain')
  assert.equal(drops.visible,true)
  assert.equal(frame(15,'storm'),'storm')
  assert.equal(frame(20,'unknown'),'clear')
  assert.equal(drops.visible,false)
})

test('В прогулке погода меняется сама, ручной выбор сохраняется до переключения',()=>{
  const {weather,frame}=sample(false,null)
  assert.deepEqual([0,90,90,90,90,90,90].map(t=>frame(t)),['clear','overcast','rain','storm','rain','fog','clear'])
  weather.next()
  assert.equal(frame(280),'clear')
})

test('Дождь не виден под крышей и на плане, после дождя камень высыхает постепенно',()=>{
  const {weather,drops,frame,sky}=sample(false,'storm')
  frame(3.1)
  assert.ok(sky.uniforms.lightning.value>.5)
  assert.equal(drops.visible,true)
  frame(.01,undefined,true)
  assert.equal(drops.visible,false)
  assert.equal(sky.uniforms.lightning.value,0)
  frame(.01,undefined,false,1)
  assert.equal(drops.visible,false)
  weather.next()
  assert.equal(frame(6),'fog')
  assert.equal(drops.visible,false)
  assert.ok(wetness.value>.5&&wetness.value<1)
  frame(200)
  assert.equal(wetness.value,0)
})

test('Уменьшение движения отключает зарницы и усиление ветра, гром запаздывает независимо от вспышки',()=>{
  const media={matches:true}
  const original=globalThis.matchMedia
  globalThis.matchMedia=()=>media
  try {
    const {frame,sky,drops}=sample(false,'storm')
    frame(3.1)
    assert.equal(sky.uniforms.lightning.value,0)
    assert.equal(gustStrength.value,0)
    assert.equal(thunder.value,0)
    assert.ok(drops.material.uniforms.density.value<.5)
    frame(1.6)
    assert.ok(thunder.value>.5)
    media.matches=false
    frame(13.1)
    assert.ok(sky.uniforms.lightning.value>.9)
    assert.ok(gustStrength.value>.1)
    assert.equal(thunder.value,0)
  } finally {
    if(original)globalThis.matchMedia=original
    else delete globalThis.matchMedia
  }
})
