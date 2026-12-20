import * as T from 'three'
import {additive,batch,flameGeometry,glow,noise,resources} from './spell-particles'
import {pointBoneAt} from './bone-direction'

// scale — число единиц сцены на метр. На доске одна клетка соответствует 1,524 м.
export function palm(root:T.Object3D,out:T.Vector3,scale=1){
  // У локального актёра может оставаться скрытая модель путника.
  let wrist:T.Object3D|undefined
  root.traverseVisible(node=>{
    if(!wrist&&/^(handslot[.]?r|hand[_.]r|fist[.]?r|wrist[.]r)$/i.test(node.name))wrist=node
  })
  if(!wrist)return root.localToWorld(out.set(-.42,1.08,.22).multiplyScalar(scale))
  wrist.getWorldPosition(out)
  const finger=wrist.getObjectByName('index_01_r')
  if(finger)out.lerp(finger.getWorldPosition(knuckle),.85)
  out.y+=.175*scale
  return out
}
const knuckle=new T.Vector3()

// Накладываем жест поверх текущего шага. До следующего тика микшера
// возвращаем исходные повороты даже на дорожках с постоянным значением.
export function castingPose(root:T.Object3D){
  const axes=new T.Quaternion(),direction=new T.Vector3()
  const bones:T.Object3D[]=[],rest=[new T.Quaternion(),new T.Quaternion(),new T.Quaternion()]
  let blend=0
  function reset(){
    for(let i=0;i<bones.length;i++)bones[i].quaternion.copy(rest[i])
    bones.length=0
  }
  function update(dt:number,active:boolean,reduced:boolean){
    if(bones.length)reset()
    const step=reduced?1:dt/(active ? .27 : .34)
    blend=T.MathUtils.clamp(blend+(active?step:-step),0,1)
    if(!blend||!root.visible)return
    let upper:T.Object3D|undefined
    root.traverseVisible(node=>{
      if(!upper&&/^upperarm[_.]r$/i.test(node.name))upper=node
    })
    if(!upper)return
    const lower=upper.getObjectByName('lowerarm_r')??upper.getObjectByName('lowerarm.r')
    const hand=lower?.getObjectByName('hand_r')??lower?.getObjectByName('hand.r')
    if(!lower||!hand||lower.position.lengthSq()<1e-8||hand.position.lengthSq()<1e-8)return
    const finger=hand.getObjectByName('middle_01_r')
    const side=Math.sign(root.worldToLocal(upper.getWorldPosition(direction)).x)||-1
    root.getWorldQuaternion(axes)
    const weight=T.MathUtils.smoothstep(blend,0,1)
    function bend(bone:T.Object3D,next:T.Object3D,x:number,y:number,z:number){
      const base=rest[bones.length].copy(bone.quaternion)
      bones.push(bone)
      pointBoneAt(bone,next,direction.set(side*x,y,z).applyQuaternion(axes))
      bone.quaternion.slerp(base,1-weight)
    }
    // Локоть отведён от корпуса, предплечье поднимается перед плечом.
    bend(upper,lower,.65,-.61,.46)
    bend(lower,hand,.23,.69,.74)
    if(finger)bend(hand,finger,.08,.19,1)
  }
  return {reset,update}
}

// Один набор частиц на ладони и в полёте. «Огненный шар» летит своим штатным эффектом.
export function charge(id:string,tint?:string,scale=1){
  const group=new T.Group(),{track,material,dispose}=resources()
  group.name='field-charge/'+id
  group.scale.setScalar(scale)
  const fire=id==='fireball',thunder=id==='shatter',necrotic=id==='circle-of-death'
  const neutral=!fire&&!thunder&&!necrotic
  const color=fire?0xff6816:thunder?0x52dfff:necrotic?0xbb71ff:tint||0xfff4da
  const grain=track(new T.OctahedronGeometry(1))
  const coreColor=fire?0xffd268:thunder?0xadfaff:color
  const core=new T.Mesh(fire||neutral?track(new T.SphereGeometry(1,12,8)):grain,
    material(necrotic?new T.MeshBasicMaterial({color:0x230b37}):additive(glow(coreColor,neutral?1.35:2),neutral ? .6 : .95)))
  const shell=new T.Mesh(track(new T.SphereGeometry(1,14,10)),material(additive(color,neutral ? .18 : .36)))
  const light=new T.PointLight(color,0,1.8*scale)
  group.add(core,shell,light)
  const count=neutral?9:18
  const sparks=batch(group,grain,material(additive(glow(color,2.4),1)),count)
  const flames=fire?batch(group,track(flameGeometry(7)),material(additive(color,.61,{vertexColors:true})),7):null
  sparks.mesh.frustumCulled=false
  if(flames)flames.mesh.frustumCulled=false
  const pos=new T.Vector3()
  function update(time:number){
    const pulse=1+.09*Math.sin(time*7)+.035*Math.sin(time*21)
    light.intensity=(fire?1.35:neutral ? .5 : .82)*pulse*scale*scale
    core.scale.setScalar((neutral ? .068 : .091)*pulse)
    core.rotation.set(time*2,time,0)
    shell.scale.setScalar(.152*pulse)
    for(let i=0;i<count;i++){
      const t=(time*(.8+noise(i)*.7)+noise(i+42))%1
      const angle=i*2.4+time*(thunder?4:2)
      const r=fire?.075+t*.105:.17+.04*Math.cos(angle*2)
      pos.set(Math.sin(angle)*r,fire?t*.43-.05:Math.sin(angle+i)*.15,Math.cos(angle)*r)
      const s=fire?.014*(1-t):.016*(.6+.4*Math.sin(angle))
      sparks.place(i,pos,s,s*(thunder?3:1.55),s)
      if(flames&&i<7){
        pos.set(.06*Math.sin(angle),-.08,.06*Math.cos(angle))
        flames.place(i,pos,.072,.28+.105*Math.sin(time*14+i*4),.072)
      }
    }
    sparks.commit()
    flames?.commit()
  }
  return {group,update,dispose:()=>dispose(group)}
}
