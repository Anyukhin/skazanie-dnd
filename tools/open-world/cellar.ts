import * as T from 'three'
import { terrainMaterials } from './terrain-materials'
import { waterPatch } from './water'
import { createHero } from './hero'
import { worldLoader } from './world-loader'
import { harborDeck, harborPropUrls, harborRack } from './harbor-props'
import { cargo, flights, floors, height, move, nearShelf, shelf, type Rect } from './cellar-plan'

const canvas=document.querySelector('canvas')!
const title=document.querySelector('h1')!
const hint=document.querySelector('p')!
const props='/assets/styles/stylized/props/'

async function start() {
  const renderer=new T.WebGLRenderer({canvas,antialias:true})
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(49,1,.05,60)
  scene.background=new T.Color(0x182634)
  scene.fog=new T.Fog(0x182634,11,26)
  function resize() {
    renderer.setPixelRatio(Math.min(1.5,devicePixelRatio))
    renderer.setSize(innerWidth,innerHeight)
    camera.aspect=innerWidth/innerHeight
    camera.updateProjectionMatrix()
  }
  resize()
  addEventListener('resize',resize)
  const loader=worldLoader()
  const load=async(url:string)=>(await loader.loadAsync(url)).scene
  const [hero,kit,deck,steps,rack,torch,stone,boat,bolts,crates,barrels]=await Promise.all([
    createHero(scene),load(new URL('./building-kit.glb',import.meta.url).href),
    load(harborDeck),load(props+'detail_stone_steps.glb'),load(harborRack),
    load(new URL('./city-props/wall-torch.glb',import.meta.url).href),
    load(new URL('./citadel/wall.glb',import.meta.url).href),load(harborPropUrls.detail_rowboat),
    load(harborPropUrls.detail_cloth_bolts),load('/assets/models/environment/quaternius/crate_wooden.glb'),load('/assets/models/environment/quaternius/barrel.glb'),
  ])
  const pier=kit.getObjectByName('Realm_BridgePier')!
  // Ставим по опорной плоскости GLB. Горизонтальные размеры совпадают с коллизией.
  function place(source:T.Object3D,r:Rect,y:number,h?:number,yaw=0) {
    const model=source.clone()
    model.rotateY(yaw)
    const group=new T.Group()
    group.add(model)
    const box=new T.Box3().setFromObject(group)
    const size=box.getSize(new T.Vector3())
    model.position.sub(box.getCenter(new T.Vector3()))
    model.position.y+=size.y/2
    group.scale.set(r.w/size.x,h===undefined?Math.min(r.w/size.x,r.d/size.z):h/size.y,r.d/size.z)
    group.position.set(r.x,y,r.z)
    scene.add(group)
    return group
  }
  for(const f of floors) {
    const nx=Math.ceil(f.w/4),nz=Math.ceil(f.d/4),w=f.w/nx,d=f.d/nz
    for(let i=0;i<nx;i++) for(let j=0;j<nz;j++)
      place(deck,{x:f.x-f.w/2+w*(i+.5),z:f.z-f.d/2+d*(j+.5),w,d},f.y-.45,.45)
  }
  for(const f of flights) for(let j=0;j<4;j++) {
    const z=f.z+f.sign*(j-1.5)*1.5
    place(steps,{x:f.x,z,w:f.w,d:1.5},f.base+j*.8,.8,f.sign<0?Math.PI:0)
  }
  for(const item of cargo) place(({bolts,barrels,crates})[item.kind],item,height(item.z))
  const partition=place(stone,shelf(0),0,3)
  const cabinet=place(rack,{...shelf(0),d:.62,z:-7.1},.32,2.4)
  partition.attach(cabinet)
  const walls:T.Group[]=[]
  function wall(x:number,z:number,w:number,d:number,y=0,h=3.1) {
    const group=place(h<3?pier:stone,{x,z,w,d},y,h,w<d?Math.PI/2:0)
    walls.push(group)
  }
  for(const side of [-1,1]) {
    wall(6.34*side,-4,.68,8)
    wall(5.34*side,8,.68,4,3.2)
    wall(5.34*side,19,.68,6,6.4)
    for(const f of flights) for(let j=0;j<4;j++) {
      wall(f.x+side*1.72,f.z+f.sign*(j-1.5)*1.5,.64,1.5,f.base-1.6+j*.8,3.25)
    }
  }
  wall(-2.7,-8.34,6.6,.68)
  wall(4.7,-8.34,2.6,.68)
  wall(3.75,-12,.7,8)
  wall(-3.75,-12,.7,8)
  wall(-1.4,-16.34,4,.68)
  wall(2,-26.34,8,.68,3.2,1.3)
  const canal=terrainMaterials(new Float32Array([-2]),1,[])
  scene.add(waterPatch(canal.water,-3.4,-16,4,8,undefined,.4))
  place(boat,{x:-1.6,z:-12,w:1.9,d:5.7},-.28,.95)
  const sky=new T.HemisphereLight(0xfff0d7,0x829aba,1.25)
  scene.add(sky)
  const sun=new T.DirectionalLight(0xffedd2,1.55)
  sun.position.set(-5,9,3)
  scene.add(sun)
  for(const [x,y,z,yaw] of [[-4,2,-8,0],[4.8,2,-8,0],[3.4,1.85,-13,-1.57],[-5,5.25,8,1.57],[-5,8.35,20,1.57]]) {
    const fixture=torch.clone()
    fixture.position.set(x,y,z)
    fixture.rotation.y=yaw
    scene.add(fixture)
    const light=new T.PointLight(0xffa146,14,7)
    light.position.set(x+Math.sin(yaw)*.65,y+.47,z+Math.cos(yaw)*.65)
    scene.add(light)
  }
  const keys=new Set<string>(),p={x:0,z:8.7}
  let opened=false,offset=0,visited=false
  addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey)return
    keys.add(e.code)
    if(e.code==='KeyE'&&!e.repeat&&nearShelf(p)) opened=true
  })
  addEventListener('keyup',e=>keys.delete(e.code))
  addEventListener('blur',()=>keys.clear())
  const held=(a:string,b:string)=>Number(keys.has(a)||keys.has(b))
  let previous=performance.now()
  hero.root.rotation.y=Math.PI
  renderer.setAnimationLoop(now=>{
    const dt=Math.max(.001,Math.min(.075,(now-previous)/1000))
    previous=now
    const dx=held('KeyD','ArrowRight')-held('KeyA','ArrowLeft')
    const dz=held('KeyS','ArrowDown')-held('KeyW','ArrowUp')
    const step=dt*3.4/Math.max(1,Math.hypot(dx,dz))
    const {x,z}=p
    if(opened) offset=Math.min(1,offset+dt*1.2)
    partition.position.x=shelf(T.MathUtils.smoothstep(offset,0,1)).x
    move(p,dx*step,dz*step,T.MathUtils.smoothstep(offset,0,1))
    hero.root.position.set(p.x,height(p.z),p.z)
    if(dx||dz)hero.root.rotation.y=Math.atan2(dx,dz)
    hero.update(dt,Math.hypot(p.x-x,p.z-z)/dt)
    if(p.z< -22)visited=true
    const area=p.z< -22?'Старый причал':p.z< -16?'Выход к воде':p.z< -8?'Сточный канал':p.z<0?'Подвал':p.z<6?'Каменная лестница':p.z<10?'Склад заморских тканей':p.z<16?'Подъём на чердак':'Верхний этаж'
    title.textContent=area
    hint.textContent=nearShelf(p)&&!opened?'E · Сдвинуть полку с тканями':
      p.z< -22?'Вы вышли на причал. Вернуться можно тем же путём.':
      p.z< -8?'Вдоль воды видна лестница к причалу.':
      p.z<0?opened?'За полкой открылся ход к каналу.':'Справа между полкой и стеной видна щель.':
      p.z>16?'Внизу под складом слышен плеск воды.':
      visited?'Вы вернулись со старого причала.':'Вперёд — в подвал, назад — на верхний этаж.'
    const y=height(p.z)
    camera.position.set(p.x,y+6.6,p.z+5.7)
    camera.lookAt(p.x,y+.75,p.z-1.1)
    for(const wall of walls)wall.visible=wall.position.z<p.z+1.6 || Math.abs(wall.position.x-p.x)>2
    partition.visible=p.z> -7.8
    sky.intensity=1.1+T.MathUtils.smoothstep(y,0,3.2)*.7
    canvas.dataset.state=JSON.stringify({...p,y,offset,area})
    canal.update(now/1000)
    renderer.render(scene,camera)
  })
}
start().catch(error=>{
  console.error(error)
  hint.textContent='Не удалось открыть 3D-прогулку. Проверьте WebGL и обновите страницу.'
})
