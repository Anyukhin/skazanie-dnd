import type {WorldCombat} from '../../src/open-world-combat'
import {combatCenter, figureCenter, meters} from '../../src/world-combat-measures'
import type {Building} from './buildings'
import {heightAt, roadDistance, waterAt} from './terrain'
import {depth, width} from './terrain-grid'
import {toAtlas, toWorld} from './world-space'

type Point={x:number,z:number}
type Frame=Point & {
  yaw:number
  hidden:boolean
  combat?:WorldCombat|null
  allies:readonly Point[]
  restAvailable?:boolean
}
type Ink=CanvasRenderingContext2D
const cellSize=meters(5)
const levels=[.25,.5,1,2,4]
export function zoomIndex(index:number,delta:number){
  return Math.max(0,Math.min(levels.length-1,index+Math.sign(delta)))
}

// В бою координаты сцены метрические. Здесь нет ни фонового атласа,
// ни фигур прогулки — только раскрытые клетки текущей проекции.
export function battleLayer(combat:WorldCombat){
  const [x,z]=toWorld(combat.center.x,combat.center.z)
  const origin=combatCenter(combat.originCell)
  const offset=(p:Point)=>({x:x+p.x-origin.x,z:z+p.z-origin.z})
  const cells=combat.cells.map(c=>({...offset(combatCenter(c)),blocked:c.blocked}))
  const markers=combat.actors.filter(a=>a.alive&&a.id!==combat.heroId&&
    combat.cells.some(c=>c.x===a.x&&c.y===a.y)).map(a=>({
      ...offset(figureCenter({...a,combatPoint:a.point},{},a.side)),enemy:a.kind==='enemy',
    }))
  return {cells,markers}
}

export function terrainInk(x:number,z:number){
  if(x<0||x>width||z<0||z>depth)return [26,25,22]
  const h=heightAt(x,z)
  if(waterAt(x,z))return [38,83+h*2,94+h*2]
  if(roadDistance(x,z)<2.7)return [198,163,103]
  const shade=Math.min(32,h*.52)+(h-heightAt(x-2,z-2))*6
  return [83+shade,91+shade,58+shade*.85]
}

// Запас по краям позволяет двигать готовую подложку вслед за героем.
function atlasCache(buildings:readonly Building[]){
  const tile=document.createElement('canvas')
  tile.width=tile.height=256
  const ink=tile.getContext('2d')!
  let cx=0,cz=0,scale=0
  return (ctx:Ink,x:number,z:number,k:number)=>{
    if(k!==scale||Math.max(Math.abs(x-cx),Math.abs(z-cz))*k>42){
      cx=x;cz=z;scale=k
      const pixels=ink.createImageData(256,256)
      for(let j=0,i=0;j<256;j++)for(let u=0;u<256;u++){
        const [r,g,b]=terrainInk(cx+(u-127.5)/k,cz+(j-127.5)/k)
        pixels.data[i++]=r;pixels.data[i++]=g;pixels.data[i++]=b;pixels.data[i++]=255
      }
      ink.putImageData(pixels,0,0)
      if(k>=.7)for(const house of buildings){
        const dx=(house.x-cx)*k,dz=(house.z-cz)*k
        if(Math.max(Math.abs(dx),Math.abs(dz))>128+Math.max(house.width,house.depth)*k)continue
        ink.save()
        ink.translate(128+dx,128+dz)
        ink.rotate(-house.yaw)
        const w=house.width*k,d=house.depth*k
        ink.fillStyle='#422f24';ink.strokeStyle='#d3ad72'
        ink.fillRect(-w/2,-d/2,w,d)
        ink.strokeRect(-w/2,-d/2,w,d)
        ink.fillStyle='#8c5c3c';ink.fillRect(1-w/2,1-d/2,w-2,d/2-1)
        ink.restore()
      }
    }
    ctx.drawImage(tile,(cx-x)*k-128,(cz-z)*k-128)
  }
}

function dial(ctx:Ink){
  const gold=ctx.createLinearGradient(-68,-80,68,80)
  for(const [i,tone] of ['#8c5424','#ffe4a0','#a37137','#e8bf77','#74451f'].entries())gold.addColorStop(i/4,tone)
  const shade=ctx.createRadialGradient(0,0,46,0,0,86)
  shade.addColorStop(0,'#100d0800');shade.addColorStop(1,'#100d08b0')
  ctx.beginPath();ctx.arc(0,0,86,0,Math.PI*2);ctx.fillStyle=shade;ctx.fill()
  ctx.beginPath();ctx.arc(0,0,91,0,Math.PI*2)
  ctx.strokeStyle=gold;ctx.lineWidth=14;ctx.stroke()
  ctx.strokeStyle='#24160e';ctx.lineWidth=9;ctx.stroke()
  ctx.save()
  ctx.fillStyle=gold
  for(let i=0;i<72;i++){
    ctx.fillRect(-.65,-95,1.3,i%3?3:7)
    ctx.rotate(Math.PI/36)
  }
  ctx.restore()
  ctx.font='bold 15px Georgia';ctx.textAlign='center'
  for(const [i,letter] of ['С','В','Ю','З'].entries()){
    ctx.save();ctx.rotate(i*Math.PI/2);ctx.translate(0,-89)
    ctx.beginPath();ctx.moveTo(-17,0);ctx.lineTo(0,-10);ctx.lineTo(17,0);ctx.lineTo(0,12);ctx.closePath()
    ctx.fillStyle='#291a0e';ctx.fill();ctx.strokeStyle=gold;ctx.lineWidth=1.6;ctx.stroke()
    ctx.rotate(-i*Math.PI/2);ctx.fillStyle='#ffedb9';ctx.fillText(letter,0,5)
    ctx.restore()
  }
}

export function createRadar(buildings:readonly Building[],onMap:()=>void,onRest?:()=>void){
  const panel=document.createElement('section')
  panel.className='world-radar';panel.hidden=true;panel.setAttribute('aria-label','Мини-карта')
  const face=document.createElement('canvas')
  face.width=face.height=400
  face.setAttribute('aria-label','Герой в центре, север вверху. Стрелка показывает направление взгляда.')
  const ctx=face.getContext('2d')!,atlas=atlasCache(buildings)
  const row=document.createElement('div')
  panel.append(face,row)
  function button(text:string,label:string,click:()=>void,parent:HTMLElement=row){
    const b=document.createElement('button')
    b.type='button';b.textContent=text;b.title=label;b.setAttribute('aria-label',label)
    b.onclick=click;parent.append(b)
    return b
  }
  let level=2,next=0,previous:Frame['combat'],layer:ReturnType<typeof battleLayer>|undefined
  let signature=''
  const minus=button('−','Отдалить мини-карту',()=>zoom(-1))
  const reset=button('','Сбросить масштаб мини-карты',()=>{level=2;zoom(0)})
  const plus=button('+','Приблизить мини-карту',()=>zoom(1))
  const map=button('M','Обзор мира (M)',onMap)
  const rest=onRest?button('Привал','Привал',onRest,panel):null
  if(rest)rest.className='radar-rest'
  const toggle=button('⌃','Свернуть мини-карту',()=>{
    const folded=panel.classList.toggle('folded')
    toggle.title=folded?'Развернуть мини-карту':'Свернуть мини-карту'
    toggle.setAttribute('aria-label',toggle.title)
    toggle.setAttribute('aria-expanded',String(!folded))
    toggle.textContent=folded?'⌖':'⌃'
    next=0
  },panel)
  toggle.className='radar-fold';toggle.setAttribute('aria-expanded','true')
  function zoom(delta:number){
    level=zoomIndex(level,delta)
    minus.disabled=level===0;plus.disabled=level===levels.length-1
    reset.textContent=levels[level].toLocaleString('ru')+'×'
    next=0
  }
  zoom(0)
  face.addEventListener('wheel',e=>{
    e.preventDefault();e.stopPropagation();zoom(-e.deltaY)
  },{passive:false})
  document.body.append(panel)
  function update(frame:Frame){
    const {x,z,combat,yaw,hidden,allies}=frame
    if(panel.hidden!==hidden){panel.hidden=hidden;next=0}
    if(hidden||panel.classList.contains('folded'))return
    const now=performance.now(),changed=previous!==combat
    if(!changed&&now<next)return
    next=now+80
    const hideRest=!!combat||frame.restAvailable===false
    if(rest&&rest.hidden!==hideRest)rest.hidden=hideRest
    if(map.disabled!==!!combat)map.disabled=!!combat
    const key=[x,z,yaw,level,...allies.flatMap(a=>[a.x,a.z])].join(',')
    if(!changed&&signature===key)return
    previous=combat;signature=key
    if(changed)layer=combat?battleLayer(combat):undefined
    const k=levels[level]*(combat?6:1.6)
    ctx.setTransform(2,0,0,2,200,200)
    ctx.clearRect(-100,-100,200,200)
    ctx.save()
    ctx.beginPath();ctx.arc(0,0,86,0,2*Math.PI);ctx.clip()
    ctx.strokeStyle='#18100a';ctx.lineWidth=1.6
    function dot(dx:number,dz:number,enemy:boolean){
      ctx.beginPath();ctx.arc(dx*k,dz*k,3.8,0,Math.PI*2)
      ctx.fillStyle=enemy?'#ff785f':'#88eff0';ctx.fill();ctx.stroke()
    }
    if(layer){
      const [u,v]=toWorld(x,z)
      ctx.fillStyle='#171612';ctx.fillRect(-86,-86,172,172)
      const size=cellSize*k
      for(const c of layer.cells){
        ctx.fillStyle=c.blocked?'#493729':'#686649'
        ctx.fillRect((c.x-u)*k-size/2,(c.z-v)*k-size/2,size,size)
      }
      for(const m of layer.markers)dot(m.x-u,m.z-v,m.enemy)
    }else{
      atlas(ctx,x,z,k)
      for(const p of allies){
        const [u,v]=toAtlas(p.x,p.z)
        dot(u-x,v-z,false)
      }
    }
    ctx.rotate(yaw)
    ctx.beginPath();ctx.moveTo(0,-10);ctx.lineTo(6,7);ctx.lineTo(0,4);ctx.lineTo(-6,7);ctx.closePath()
    ctx.fillStyle='#ffe897';ctx.fill();ctx.stroke()
    ctx.restore();dial(ctx)
  }
  return {update}
}
