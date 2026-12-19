import { toWorld } from './world-space'
import * as T from 'three'
import { worldLoader } from './world-loader'
import { innRoom } from './inn-floor'

// Петли и створки находятся в той же локальной системе, что и зал.
export async function kitchenDoors(scene:T.Scene){
  const {scene:leaf}=await worldLoader().loadAsync(new URL('./copper-anchor/copper_door.glb',import.meta.url).href)
  const root=new T.Group()
  const [wx,wz]=toWorld(innRoom.x,innRoom.z)
  root.position.set(wx,innRoom.y-4,wz)
  root.rotation.y=innRoom.yaw
  const pantry=leaf.clone()
  leaf.position.set(1.50,0,-1.35)
  pantry.position.set(3.98,0,-3.25)
  pantry.scale.x=1.12/1.30
  pantry.rotation.y=-Math.PI/2
  root.add(leaf,pantry)
  root.traverse(p=>{if(p instanceof T.Mesh)p.castShadow=p.receiveShadow=true})
  scene.add(root)
  function update(x:number,z:number,dt:number,hidden:boolean){
    const u=z-212,v=1125-x
    root.visible=!hidden&&Math.abs(u)<13&&Math.abs(v)<12
    if(!root.visible)return
    const kitchen=Math.abs(u-2.15)<1.02&&Math.abs(v+1.35)<1.65
    const store=Math.abs(v+2.69)<.92&&Math.abs(u-3.98)<1.43
    leaf.rotation.y=T.MathUtils.damp(leaf.rotation.y,kitchen?1.54:0,12,dt)
    pantry.rotation.y=T.MathUtils.damp(pantry.rotation.y,store?0:-Math.PI/2,12,dt)
  }
  function blocksCamera(x:number,z:number,radius:number){
    if(!root.visible)return false
    for(const door of root.children){
      const dx=z-212-door.position.x,dz=1125-x-door.position.z
      const c=Math.cos(door.rotation.y),s=Math.sin(door.rotation.y)
      const along=dx*c-dz*s
      if(along>=-radius&&along<=1.30*door.scale.x+radius&&Math.abs(dx*s+dz*c)<radius+.06)return true
    }
    return false
  }
  return {update,blocksCamera}
}
export function partitionAt(x:number,z:number,margin:number){
  const u=z-212,v=1125-x
  if(v>-.95||v< -4.8||u<.72||u>5.85)return false
  const m=margin+.08
  return Math.abs(v+1.35)<m&&u>1.10-m || Math.abs(u-3.98)<m&&v< -1.35+m || Math.abs(u-1.10)<m&&v< -1.35+m
}
