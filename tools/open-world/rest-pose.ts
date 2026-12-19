import {Group,MathUtils,Quaternion,Vector3} from 'three'
import {pointBoneAt} from '../../src/actor-models'

type Seat={x:number;y:number;z:number;yaw:number}

// Не меняем клетку, время или здоровье. Снимаем поправки до следующего тика микшера.
export function restPose(root:Group,seat:Seat){
  const figure=root.children.find(p=>p.visible)
  if(!figure)return
  const legs=['l','r'].map(side=>({
    thigh:figure.getObjectByName('thigh_'+side),calf:figure.getObjectByName('calf_'+side),
    foot:figure.getObjectByName('foot_'+side),arm:figure.getObjectByName('upperarm_'+side),
    elbow:figure.getObjectByName('lowerarm_'+side),hand:figure.getObjectByName('hand_'+side),
  }))
  const hip=legs[0].thigh
  if(!hip||!legs.every(l=>l.calf&&l.thigh&&l.foot))return
  const joints=legs.flatMap(l=>[l.thigh,l.calf,l.foot,l.arm,l.elbow]).filter(n=>!!n)
  const pose=joints.map(j=>j.quaternion.clone())
  const start=root.position.clone(),heading=root.quaternion.clone()
  const origin=new Vector3(),target=new Vector3(),ankle=new Quaternion(),parent=new Quaternion()
  const facing=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),seat.yaw)
  return (elapsed:number,draw:()=>void)=>{
    const u=MathUtils.smoothstep(elapsed,0,.62),bend=MathUtils.smoothstep(elapsed,.22,.62)
    start.copy(root.position);heading.copy(root.quaternion)
    joints.forEach((j,i)=>pose[i].copy(j.quaternion))
    try{
      const h=hip.getWorldPosition(origin).y-start.y
      root.position.lerp(target.set(seat.x,start.y,seat.z),u)
      root.position.y+=(seat.y+.095-h-start.y)*bend
      root.quaternion.slerp(facing,u)
      const dir=(x:number,y:number,z:number)=>target.set(x,y,z).applyQuaternion(root.quaternion)
      for(const [i,l] of legs.entries()){
        const side=i===0?1:-1
        l.foot!.getWorldQuaternion(ankle)
        pointBoneAt(l.thigh!,l.calf!,dir(side*.11,-1+bend*.89,bend))
        pointBoneAt(l.calf!,l.foot!,dir(0,-1,.16*bend))
        l.foot!.quaternion.copy(l.calf!.getWorldQuaternion(parent).invert().multiply(ankle))
        if(l.arm&&l.elbow&&l.hand){
          pointBoneAt(l.arm,l.elbow,dir(side*.28,-1,.39*bend))
          pointBoneAt(l.elbow,l.hand,dir(-side*.16,-1+.66*bend,bend))
        }
      }
      draw()
    }finally{
      joints.forEach((j,i)=>j.quaternion.copy(pose[i]))
      root.position.copy(start);root.quaternion.copy(heading)
    }
  }
}
