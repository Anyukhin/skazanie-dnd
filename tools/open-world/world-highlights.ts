import { toWorld } from './world-space'
import { Mesh, Vector3, type Camera, type Scene } from 'three'
import {highlightLayout, localHud, type Bounds} from './world-highlight-layout'

export type HighlightPoint = { x:number; y:number; z:number; name:string; kind:'npc'|'prop'|'door'; id?:string }
function partyBounds(doc:Document) {
  const frame=doc.defaultView?.frameElement
  const boxes:Bounds[]=[]
  if(!frame)return boxes
  const rect=frame.getBoundingClientRect()
  if(!rect.width||!rect.height)return boxes
  const target='.world-party-rail > *, .world-party-tip, .open-world-party > header, #hero-ribbon, .world-field-error'
  for(const node of frame.ownerDocument.querySelectorAll(target)) {
    const box=node.getBoundingClientRect()
    if(box.width&&box.height)boxes.push(localHud(box,rect,frame.clientWidth,frame.clientHeight))
  }
  return boxes
}

export function worldHighlights(field:HTMLCanvasElement,scene:Scene,pick:(point:HighlightPoint)=>void) {
  const doc=field.ownerDocument
  const layer=doc.createElement('div')
  layer.style.cssText='position:fixed;inset:0;pointer-events:none;user-select:none;overflow:hidden;z-index:1'
  layer.className='world-highlights'
  doc.body.append(layer)
  const projected=new Vector3()
  const labels=new Map<string,HTMLElement>()
  const signs=new Map<string,Mesh>()
  for(const child of scene.children){
    if(child instanceof Mesh&&child.name.startsWith('Sign_'))signs.set(child.name.slice(5),child)
  }
  // Вывеска находится впереди двери. Берём реальные углы таблички, чтобы
  // при повороте камеры или смене масштаба кнопка оставалась ниже неё.
  function signBounds(id:string,camera:Camera,bounds:DOMRect) {
    const sign=signs.get(id)
    if(!sign?.visible)return
    const points=sign.geometry.getAttribute('position')
    const box={left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity}
    for(let i=0;i<points.count;i++){
      const v=projected.fromBufferAttribute(points,i).applyMatrix4(sign.matrixWorld).project(camera)
      if(Math.abs(v.z)>1)return
      const x=bounds.left+(1+v.x)*bounds.width/2,y=bounds.top+(1-v.y)*bounds.height/2
      box.left=Math.min(box.left,x);box.right=Math.max(box.right,x)
      box.top=Math.min(box.top,y);box.bottom=Math.max(box.bottom,y)
    }
    return box
  }
  const hud=doc.querySelectorAll('header,header nav,footer,#target,#hint,#toast,#fps,#world-inspection,.world-radar')

  function label(key:string,p:HighlightPoint) {
    const cached=labels.get(key)
    if(cached) return cached
    const selectable=!!p.id&&p.kind!=='prop'
    const node=doc.createElement(selectable?'button':'span')
    if(selectable)node.onclick=()=>pick(p)
    if(p.id) node.dataset.id=p.id
    node.style.cssText=`
      position:absolute;left:0;top:0;width:max-content;max-width:70vw;
      font:600 clamp(13px,1.05vw,16px)/1.2 book,Georgia,serif;
      padding:5px 10px 6px;white-space:nowrap;pointer-events:${selectable?'auto':'none'};
      text-shadow:0 1px 3px #160c05;box-shadow:0 2px 6px #1009006b;
      background:linear-gradient(90deg,#211509cc,#1c130af5 18% 82%,#211509cc);
      color:${p.kind==='npc'?'#ffdf95':'#fff0c5'};border-block:1px solid #d5ac68b8`
    const text=doc.createElement('span')
    text.style.cssText='display:block;overflow:hidden;text-overflow:ellipsis'
    if(p.kind==='door'){
      node.setAttribute('aria-label','Вход · '+p.name)
      node.title=p.name
      text.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 18h16M4 18V2h12v16M7 18V5l6 1v12M10 12h1"/></svg> Вход'
    }else text.textContent=p.name
    const pin=doc.createElement('i')
    pin.style.cssText=`position:absolute;top:100%;width:7px;height:7px;
      transform:translate(-50%,-3px) rotate(45deg);border:1px solid #ffdc92;
      background:${p.kind==='npc'?'#efbd61':'#422e16'};box-shadow:1px 1px 2px #160c05`
    node.append(text,pin)
    layer.append(node)
    labels.set(key,node)
    return node
  }

  return (camera:Camera, points:HighlightPoint[] | null) => {
    if(!points?.length) {
      if(labels.size) { layer.replaceChildren();labels.clear() }
      return
    }
    const bounds=field.getBoundingClientRect()
    const taken=partyBounds(doc)
    for(const element of hud) {
      const box=element.getBoundingClientRect()
      if(box.width && box.height) taken.push(box)
    }
    // Сначала обновляем состав подписей, затем одним проходом измеряем
    // текст в реальном шрифте. При движении камеры меняются только координаты.
    const active=new Set<string>()
    const visible=[]
    for(const p of points) {
      const [x,z]=toWorld(p.x,p.z)
      const v=projected.set(x,p.y,z).project(camera)
      if(!(Math.abs(v.z)<=1 && Math.abs(v.x)<=1 && Math.abs(v.y)<=1)) continue
      const key=p.id ? p.kind+'/'+p.id+'/'+p.name : [p.kind,p.name,p.x,p.y,p.z].join('/')
      if(active.has(key)) continue
      active.add(key)
      const spot={node:label(key,p),kind:p.kind,depth:v.z,
        x:bounds.left+(1+v.x)*bounds.width/2,y:bounds.top+(1-v.y)*bounds.height/2}
      const sign=p.kind==='door'&&p.id?signBounds(p.id,camera,bounds):undefined
      if(sign)taken.push(sign)
      visible.push({...spot,sign})
    }
    for(const [key,node] of labels) if(!active.has(key)) {
      node.remove()
      labels.delete(key)
    }
    // Ближние цели занимают место первыми. Ромб всегда указывает на цель,
    // даже если текст пришлось сдвинуть к краю экрана или соседней подписи.
    visible.sort((a,b)=>a.depth-b.depth)
    const boxes=visible.map(v=>({...v,w:v.node.offsetWidth,h:v.node.offsetHeight}))
    for(const {node,x,y,kind,w,h,sign} of boxes) {
      const slot=highlightLayout(x,y,w,h,bounds,taken,sign)
      const placed=!!slot
      if(slot){
        taken.push(slot)
        node.style.transform=`translate(${slot.left}px,${slot.top}px)`
        node.querySelector('i')!.style.left=slot.pin+'px'
        node.style.setProperty('--pin-lift',slot.lift+'px')
        node.style.setProperty('--pin-x',slot.pin+'px')
      }
      if(placed!==node.hasAttribute('data-highlight')) {
        if(placed) node.dataset.highlight=kind
        else delete node.dataset.highlight
      }
      node.style.visibility=placed?'visible':'hidden'
    }
  }
}
