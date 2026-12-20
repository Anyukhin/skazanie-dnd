import { AnimationMixer, Group } from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'

export const dockAnimals = new URL('./harbor-props/dock-animals.glb', import.meta.url).href

// Животные занимают только уже огороженные места. Лошади стоят между
// оглоблями, у кошек и собак часть площадки остаётся под моток каната.
export const companions = [
  {name:'Bay', x:1186.28, z:162.49, offset:1.23, yaw:0, size:.89},
  {name:'Bay', x:1210.33, z:160.93, offset:1.24, yaw:0, size:.87},
  {name:'Ginger', x:1203.04, z:217.31, offset:.32, yaw:1.9, size:.85},
  {name:'Ginger', x:1234.35, z:188.87, offset:.32, yaw:1.2, size:.94},
  {name:'Collie', x:1227.12, z:199.09, offset:.35, yaw:1.3, size:1.34},
  {name:'Collie', x:1228.75, z:155.07, offset:.39, yaw:-1.6, size:1.43},
] as const

export const arrivals = [
  {model:'tide', x:1248, z:205, scale:.61, duration:65, approach:97},
  {model:'dawn', x:1254, z:132, scale:.67, duration:116, approach:178},
] as const

export function placeDockLife(port:Group, models:GLTF, ships:{dawn:Group,tide:Group}) {
  const life = new Group()
  life.name='Животные на пристани'
  port.add(life)
  function animal(name:string, size:number, phase:number) {
    const root=models.scene.getObjectByName(name)!.clone()
    root.position.set(0,0,0)
    root.scale.setScalar(size)
    const mixer=new AnimationMixer(root)
    for(const clip of models.animations) {
      if(root.getObjectByName(clip.tracks[0].name.split('.')[0])) mixer.clipAction(clip).play()
    }
    life.add(root)
    return {root, animate:(t:number)=>mixer.setTime((t+phase)%4)}
  }
  const pets=companions.map(({name,x,z,offset,yaw,size},i)=>{
    const pet=animal(name,size,i*1.72)
    pet.root.position.set(x+offset,1,z)
    pet.root.rotation.y=yaw
    return pet
  })
  const gulls=Array.from({length:7},(_,i)=>animal('Gull',.8+i*.048,i*.61))
  const incoming=arrivals.map(route=>{
    const hull=ships[route.model].clone()
    hull.scale.setScalar(route.scale)
    hull.rotation.y=Math.PI
    port.add(hull)
    return {hull,route}
  })
  let firstVisit:number|undefined
  return (time:number,distance:number,overview:boolean)=>{
    if(!overview && distance<148) firstVisit??=time
    const elapsed=firstVisit===undefined ? 0 : time-firstVisit
    for(const {hull,route} of incoming) {
      const remaining=Math.max(0,1-elapsed/route.duration)
      hull.position.set(route.x+route.approach*remaining*remaining,.04*Math.sin(time+route.z),route.z)
      hull.rotation.x=.011*Math.sin(time*.67+route.z)
    }
    life.visible=!overview && distance<205
    if(!life.visible)return
    for(const pet of pets) {
      const p=pet.root.position
      pet.root.visible=distance<120
      if(pet.root.visible)pet.animate(time*.69+p.x)
    }
    gulls.forEach(({root,animate},i)=>{
      const a=time*.38+i*2.39
      const r=12+i*1.52
      root.position.set(1227+r*Math.sin(a),8.6+i*.8+1.25*Math.sin(a*2+i),224+r*.54*Math.cos(a))
      root.rotation.set(0,Math.atan2(.54*Math.sin(a),Math.cos(a)),-.045*Math.sin(a*2+i),'YXZ')
      root.rotateX(.21)
      animate(time)
    })
  }
}
