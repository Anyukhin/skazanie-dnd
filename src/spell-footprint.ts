import type {CombatPreview} from './board3d-metric'
import {SCENE_UNIT_METERS} from './board3d-metric'

type Point={x:number;z:number}

// Все размеры уже в метрах. У направленных фигур длина от источника,
// у поперечной стены и квадрата центр совпадает с выбранной точкой.
export function spellFootprint(preview:CombatPreview,start:Point,end:Point,unit=SCENE_UNIT_METERS){
  const radius=preview.radiusMeters
  if(!radius)return {center:end,radius:.35*unit/SCENE_UNIT_METERS}
  const angle=Math.atan2(end.z-start.z,end.x-start.x)
  const dx=Math.cos(angle),dz=Math.sin(angle)
  if(preview.shape==='cone'){
    const half=Math.atan(.5)
    const polygon=[start]
    for(let i=0;i<=40;i++){
      const a=angle-half+2*half*i/40
      polygon.push({x:start.x+radius*Math.cos(a),z:start.z+radius*Math.sin(a)})
    }
    return {center:end,radius,polygon}
  }
  if(preview.shape==='line'||preview.shape==='cube'||preview.shape==='square'){
    const square=preview.shape==='square',across=preview.shape==='line'&&preview.directed===false
    const base=square||across?end:start
    const half=preview.shape==='line'?(preview.widthMeters??unit)/2:radius/2
    const near=across||square?-half:0,far=across||square?half:radius,side=across?radius/2:half
    const x=square?1:dx,z=square?0:dz
    const polygon=[[near,side],[far,side],[far,-side],[near,-side]].map(([u,v])=>
      ({x:base.x+x*u-z*v,z:base.z+z*u+x*v}))
    return {center:end,radius,polygon}
  }
  return {center:end,radius}
}
