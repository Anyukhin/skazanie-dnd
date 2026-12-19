import { toWorld } from './world-space'
import type {Building} from './buildings'
import type {Interaction,Prop,Resident} from './interiors-layout'
import {heightAt} from './terrain'
import {exitsRelocated} from './interiors-streets'
import * as T from 'three'
import {worldLoader} from './world-loader'

const yaw=-Math.PI/2
const floorY=heightAt(1125,212)+.045
export const innRoom:Building={
  id:'astohan-stormberg-tavern-3-upper',placeId:'astohan-stormberg',kind:'tavern',model:'Hall',
  name:'Комнаты «Медного якоря»',x:1125,z:212,y:floorY+4,yaw,width:12,depth:10,
}
type Floor=0|1
function rect(u:number,v:number,width:number,depth:number){
  return {x:1125-v,z:212+u,width,depth,yaw}
}
type Rect=ReturnType<typeof rect>
const stairs=rect(-4.57,.05,1.68,5.9)
const landing=rect(-4.57,.05,1.68,.66)
const bounds=rect(0,0,10.46,8.46)
const rail=rect(-3.73,.05,.12,5.9)
export const stairObstacles=[rail,rect(-4.57,-2.9,1.68,.12)]
const doors=[-1,2.75]
const partitions=[
  rect(-3.64,.98,.16,7.36),rect(.85,.98,.16,7.36),
  rect(-2.66,-2.7,2,.16),rect(.875,-2.7,2.45,.16),rect(4.58,-2.7,2.36,.16),
]

export function furnishInnFloor():{props:Prop[];cast:Resident[]}{
  const props:Prop[]=[]
  function add(key:string,x:number,z:number,w:number,h:number,d:number,turn=0,y=0,info?:Interaction){
    props.push({key,x,z,w,h,d,turn,y,info})
  }
  const inspect=(name:string,text:string,action='Осмотреть')=>({name,text,action})
  // Комната лоцмана. У окна разложены записи о глубинах.
  add('bed_twin2',-2.57,3.04,1.6,.88,2.46,2,0,inspect('Постель лоцмана','На одеяле лежит сухая морская звезда. Под подушкой тикают дорожные часы.'))
  add('chest_wood',-2.62,1.18,1.32,.76,.76,0,0,inspect('Окованный сундук','Вместо имени на крышке вырезаны очертания двух островков у гавани.'))
  add('detail_writing_desk',.15,2.95,2.07,1.35,.96,-1,0,inspect('Промеры лоцмана','«Зимняя коса вытянулась на две длины лодки. Утром отнесу новые промеры писарю в ратушу».','Читать'))
  add('stool',-.79,2.94,.45,.5,.45)
  add('detail_globe',-2.85,-1.86,1.11,1.47,1.09)
  add('bookcase_2',.37,-.76,1.65,2.11,.48,-1)

  // Общая комната возчиков. Между кроватями остаётся проход к окну.
  for(const [x,bed,text] of [[1.82,'bed_twin1','Из-под покрывала торчит клубок шерсти. Остатки красной нити ведут к окну.'],
    [4.67,'bed_twin2','На изголовье три зарубки. Под кроватью стоят начищенные сапоги, оба на левую ногу.']] as const){
    add(bed,x,3.08,1.43,.84,2.4,2,0,inspect('Постель возчика',text))
  }
  add('sk_table_small',3.24,3.83,.8,.77,.8,2)
  add('sk_jug',3.19,3.8,.29,.34,.29,0,.77)
  add('mug',3.49,3.72,.18,.18,.18,0,.77)
  add('sk_wardrobe',5.09,-1.65,1.43,2.12,.7,-1,0,inspect('Дорожный шкаф','Под плащами сохнут две пары рукавиц. На крючке висит ключ с медной биркой.'))
  add('bench',4.98,.49,1.84,.54,.61,1)
  add('detail_coat_rack',1.42,-.45,1.42,1.79,.66,1)
  add('chest_wood',1.5,1.08,1.13,.77,.75,1,0,inspect('Сундук с упряжью','На ремнях клеймо обозного двора. Поверх них сложена детская сбруя с бубенцами.'))
  for(const x of [-1.34,3.22]) add('copper_chandelier',x,.25,1.08,.72,1.08,0,3.155)
  return {props,cast:[]}
}

const furniture=furnishInnFloor().props.filter(p=>p.y===0).map(p=>rect(p.x,p.z,p.turn%2?p.d:p.w,p.turn%2?p.w:p.d))
export const innGeometry={bounds,stairs,landing,obstacles:[...partitions,rail,rect(-4.57,3,1.68,.12),...furniture]}

function touches(p:Rect,x:number,z:number,r:number){
  const u=Math.abs(z-p.z)-p.width/2,v=Math.abs(x-p.x)-p.depth/2
  return r===0 ? u<=0&&v<=0 : Math.max(0,u)**2+Math.max(0,v)**2<r*r
}
export function isStair(x:number,z:number){
  return touches(stairs,x,z,0)
}
export function floorAt(x:number,z:number,previousFloor:Floor=0,previousX?:number):Floor{
  if(!isStair(x,z))return previousFloor
  // Клиент переключается в середине пролёта. Нельзя получить верхний
  // этаж шагом с тыла или из позиции, записанной до появления лестницы.
  if(previousX!==undefined){
    if(!touches(landing,x,z,0))return previousFloor
    if(!previousFloor&&previousX>=landing.x&&x<=previousX)return 0
  }
  return x>=landing.x ? 1 : 0
}
export function floorHeight(x:number,z:number,floor:Floor=0){
  return isStair(x,z) ? 4*(x-1122)/5.9 : 4*floor
}
export function blocked(x:number,z:number,floor:Floor=0,radius=.29,previousX?:number,previousZ?:number){
  if(!floor){
    if(x<1121||x>1129||z<206||z>209)return false
    if(isStair(x,z)&&x>landing.x+.33&&!(previousX!==undefined&&previousZ!==undefined&&isStair(previousX,previousZ)&&x<previousX))return true
    return stairObstacles.some(p=>touches(p,x,z,radius)&&!(
      previousX!==undefined&&previousZ!==undefined&&
      exitsRelocated(previousZ-p.z,p.x-previousX,z-p.z,p.x-x,p.width,p.depth)
    ))
  }
  return !touches(bounds,x,z,0) || (isStair(x,z)&&x<landing.x-.33) ||
    innGeometry.obstacles.some(p=>touches(p,x,z,radius))
}
const tall=furnishInnFloor().props.filter(p=>p.y===0&&p.h>1.3).map(p=>rect(p.x,p.z,p.turn%2?p.d:p.w,p.turn%2?p.w:p.d))
export function wallBlocked(x:number,z:number,floor:Floor=0,radius=.14){
  if(!floor)return false
  return Math.abs(x-1125)>4.55-radius || Math.abs(z-212)>5.55-radius || partitions.some(p=>touches(p,x,z,radius))
}
export function cameraBlocked(x:number,z:number,floor:Floor=0,radius=.14){
  return wallBlocked(x,z,floor,radius)||(floor===1&&tall.some(p=>touches(p,x,z,radius)))
}

// Наружные стены и крышу поднимает extendBuilding. Вторая оболочка поверх
// них дала бы мерцание, поэтому здесь остаются только марш и внутренний ярус.
export async function createInnFloor(scene:T.Scene){
  const loader=worldLoader()
  const [steps,deck,wall,door]=await Promise.all([
    loader.loadAsync(new URL('./copper-anchor/copper_stairs.glb',import.meta.url).href),
    loader.loadAsync(new URL('./copper-anchor/copper_floor.glb',import.meta.url).href),
    loader.loadAsync(new URL('./copper-anchor/copper_wall.glb',import.meta.url).href),
    loader.loadAsync(new URL('./copper-anchor/copper_door.glb',import.meta.url).href),
  ])
  const root=new T.Group(),rooms=new T.Group()
  root.name='Медный якорь · лестница и жилой этаж'
  const [wx,wz]=toWorld(1125,212)
  root.position.set(wx,floorY,wz)
  root.rotation.y=yaw
  root.add(steps.scene,deck.scene,rooms)
  rooms.position.y=4
  function panel(u:number,v:number,length:number,cross:boolean,bottom=0){
    const piece=wall.scene.clone()
    piece.position.set(u,bottom,v)
    piece.rotation.y=cross ? Math.PI/2 : 0
    piece.scale.set(length/3,(3.875-bottom)/3.86,1)
    rooms.add(piece)
    return piece
  }
  const panels=partitions.map(p=>panel(p.z-212,1125-p.x,Math.max(p.width,p.depth),p.width<p.depth))
  const leaves=doors.map(u=>{
    const lintel=panel(u,-2.7,1.3,false,2.25)
    const leaf=door.scene.clone()
    leaf.position.set(u-.65,0,-2.7)
    rooms.add(leaf)
    return {u,leaf,lintel}
  })
  root.traverse(p=>{if(p instanceof T.Mesh)p.castShadow=p.receiveShadow=true})
  root.visible=false
  scene.add(root)
  let last=0
  return (x:number,z:number,floor:Floor,camera?:T.Vector3,overview=false)=>{
    const u=z-212,v=1125-x
    root.visible=!overview && Math.abs(u)<16 && Math.abs(v)<16
    if(!root.visible)return
    const upstairs=floor===1
    const stair=isStair(x,z)
    const below=!!camera&&camera.y<floorY+3.74
    deck.scene.visible=upstairs||stair||below
    rooms.visible=upstairs||stair
    const now=performance.now(),step=Math.min(.1,(now-last)/1000)
    last=now
    if(!rooms.visible)return
    const eyeU=camera?camera.z-wz:u,eyeV=camera?wx-camera.x:v
    const hideHall=(eyeV+2.7)*(v+2.7)<0
    panels.forEach((p,i)=>{
      const side=partitions[i].z-212
      p.visible=i<2 ? (eyeU-side)*(u-side)>=0 : !hideHall
    })
    for(const {u:center,leaf,lintel} of leaves){
      const open=Math.abs(u-center)<1.17&&Math.abs(v+2.7)<1.65
      leaf.rotation.y+=((open?-Math.PI/2:0)-leaf.rotation.y)*(1-Math.exp(-14*step))
      leaf.visible=lintel.visible=!hideHall
    }
  }
}
