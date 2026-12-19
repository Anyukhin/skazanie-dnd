import { Group, MathUtils, Object3D, Quaternion, Vector3 } from 'three'
import { pointBoneAt } from '../../src/actor-models'
import type { Prop, Resident } from './interiors-layout'

type Room = { placeId:string; kind?:string }
export type Activity = { kind:'smith'|'drink'|'eat'|'sample'|'coil'|'serve'|'shoulder'|'stretch'|'lookout'|'mend'|'patrol'; yaw:number; seated:boolean }

// Работа и отдых привязаны к уже занятому месту. У проходящих через зал
// гостей, сменщиков на пути от двери и уличных жителей остаётся обычный шаг.
export function residentActivity(room:Room, p:Resident, props:Prop[], index:number): Activity|undefined {
  if (p.outside || (p.route?.length ?? 0)>1) return
  const river=room.placeId==='astohan-mittlayd'
  if (river) {
    if (room.kind==='shop' && p.info.shop) return {kind:'sample',yaw:p.yaw,seated:false}
    if (room.kind==='hall') return {kind:'coil',yaw:p.yaw,seated:false}
    if (room.kind==='tavern' && p.info.shop) return {kind:'serve',yaw:p.yaw,seated:false}
    if (room.kind!=='forge' && !(room.kind==='tavern' && p.role==='рыбак')) return
  } else if (room.placeId !== 'astohan-stormberg') return
  if (room.kind==='forge' && p.info.shop) {
    const bench=props.find(item=>item.key==='sk_table_royal' && Math.abs(item.x-p.x)<.1 && item.z>p.z && item.z-p.z<1.2)
    if (bench) return {kind:'smith',yaw:0,seated:false}
  }
  if (room.kind!=='tavern' || p.info.shop || !p.route && p.role!=='рыбак' && p.role!=='возчик') return
  let table:Prop|undefined, gap=1
  for (const item of props) {
    if (item.key!=='sk_table_round' && item.key!=='sk_table_small') continue
    const distance=Math.hypot(item.x-p.x,item.z-p.z)-item.w/2
    if (distance<gap) { table=item; gap=distance }
  }
  return {
    kind:index%2 ? 'drink' : 'eat',
    yaw:table ? Math.atan2(table.x-p.x,table.z-p.z) : p.yaw,
    seated:!!table,
  }
}

type Load = (key:string)=>Promise<Group>

// Наложение живёт один кадр. Микшер следующего кадра должен получить свои
// исходные кватернионы даже для костей, у которых нет дорожки в клипе.
export function bindActivity(actor:Group, activity:Activity, load:Load) {
  const limbs=['r','l'].map(side=>({
    arm:actor.getObjectByName('upperarm_'+side)!,
    elbow:actor.getObjectByName('lowerarm_'+side)!,
    hand:actor.getObjectByName('hand_'+side)!,
    thigh:actor.getObjectByName('thigh_'+side)!,
    calf:actor.getObjectByName('calf_'+side)!,
    foot:actor.getObjectByName('foot_'+side)!,
  }))
  const fingers=actor.getObjectByName('middle_01_r')
  const spine=actor.getObjectByName('spine_01'), head=actor.getObjectByName('Head')
  if (!spine || !head || limbs.some(l=>Object.values(l).some(j=>!j))) return
  const joints=[spine,head,...limbs.flatMap(l=>Object.values(l))]
  const saved=joints.map(j=>j.quaternion.clone())
  const smith=activity.kind==='smith', drink=activity.kind==='drink'
  const kit=new Group()
  kit.scale.setScalar(1/actor.scale.x)
  kit.visible=false
  actor.add(kit)
  function prop(key:string,w:number,h:number,d:number) {
    const anchor=new Group()
    kit.add(anchor)
    void load(key).then(template=>{
      const item=template.clone()
      item.scale.multiply(new Vector3(w,h,d))
      anchor.add(item)
    }).catch(()=>{ /* Без реквизита разговор и смена по-прежнему доступны. */ })
    return anchor
  }
  const seat=activity.seated ? prop('stool',.47,.47,.47) : undefined
  const sample=activity.kind==='sample', coil=activity.kind==='coil', serve=activity.kind==='serve'
  const street=['shoulder','stretch','lookout','mend','patrol'].includes(activity.kind)
  const tool=street ? new Group() : sample ? prop('sk_offering_bowl',.19,.08,.19)
    : coil ? prop('extra_rope_coils',.29,.085,.29)
    : serve ? prop('sk_bowl_stew',.27,.105,.27)
    : smith ? prop('light-hammer',1.38,1.38,1.38)
    : drink ? prop('mug',.155,.145,.135) : prop('sk_bread_loaf',.15,.085,.095)
  const anvil=smith ? prop('anvil',.34,.16,.28) : undefined
  anvil?.position.set(-.17,1,.71)

  const facing=new Quaternion(), inverse=new Quaternion(), parent=new Quaternion(), turn=new Quaternion()
  const origin=new Vector3(), shoulder=new Vector3(), reach=new Vector3(), bend=new Vector3(), target=new Vector3()
  const axis=new Vector3(), up=new Vector3(0,1,0), right=new Vector3(1,0,0)
  const dir=(x:number,y:number,z:number)=>target.set(x,y,z).applyQuaternion(facing)
  function rotate(bone:Object3D, local:Vector3, angle:number) {
    bone.parent!.getWorldQuaternion(parent).invert()
    axis.copy(local).applyQuaternion(facing).applyQuaternion(parent)
    bone.quaternion.premultiply(turn.setFromAxisAngle(axis,angle))
  }
  // Два звена руки с естественной длиной. Направление локтя задаёт плоскость
  // сгиба, поэтому кисть не отрывается от кружки при разной длине рук.
  function arm(i:number,x:number,y:number,z:number) {
    const l=limbs[i]
    l.arm.getWorldPosition(shoulder)
    const a=shoulder.distanceTo(l.elbow.getWorldPosition(target))
    const b=target.distanceTo(l.hand.getWorldPosition(bend))
    reach.copy(dir(x,y,z)).add(origin).sub(shoulder)
    const d=MathUtils.clamp(reach.length(),Math.abs(a-b)+.001,a+b-.001)
    reach.normalize()
    const along=(a*a-b*b+d*d)/(2*d)
    bend.copy(dir(i ? .46 : -.46,-1,-.28)).addScaledVector(reach,-bend.dot(reach))
      .normalize().multiplyScalar(Math.sqrt(Math.max(0,a*a-along*along)))
    pointBoneAt(l.arm,l.elbow,target.copy(reach).multiplyScalar(along).add(bend))
    pointBoneAt(l.elbow,l.hand,target.copy(reach).multiplyScalar(d-along).sub(bend))
  }

  let baseY:number|undefined
  function reset() {
    if (baseY===undefined) return
    joints.forEach((j,i)=>j.quaternion.copy(saved[i]))
    actor.position.y=baseY
    baseY=undefined
    kit.visible=false
  }
  const apply = (time:number, glance:number) => {
    reset()
    if ((seat && !seat.children.length) || (anvil && !anvil.children.length) || (!street && !tool.children.length)) return
    baseY=actor.position.y
    joints.forEach((j,i)=>saved[i].copy(j.quaternion))
    actor.getWorldQuaternion(facing)
    inverse.copy(facing).invert()
    actor.getWorldPosition(origin)
    kit.visible=true
    if (seat) {
      const hip=limbs[0].thigh.getWorldPosition(target).y-origin.y
      actor.position.y+=.565-hip
      seat.position.y=hip-.565
      actor.getWorldPosition(origin)
      for (const [i,l] of limbs.entries()) {
        l.foot.getWorldQuaternion(turn)
        pointBoneAt(l.thigh,l.calf,dir(i ? .15 : -.15,-.14,1))
        pointBoneAt(l.calf,l.foot,dir(0,-1,.12))
        l.foot.quaternion.copy(l.calf.getWorldQuaternion(parent).invert().multiply(turn))
      }
    }
    const t=time%7.5
    const lift=MathUtils.smoothstep(t,.7,1.8)*(1-MathUtils.smoothstep(t,2.7,3.8))
    const gesture=MathUtils.smoothstep(t,4.1,4.8)*(1-MathUtils.smoothstep(t,5.9,6.8))
    // Три удара, затем мастер разглядывает работу на столе.
    const beat=(time%5.8)%1.3
    const swing=time%5.8<3.9 ? MathUtils.smoothstep(beat,.12,.87)*(1-MathUtils.smoothstep(beat,.87,1.12)) : 0
    rotate(spine,right,smith ? .32-.23*swing : .11-.12*lift+.04*gesture)
    rotate(head,right,smith ? .21-.13*swing : (drink ? -.21 : .08)*lift+.09*gesture*Math.sin(7*time))
    rotate(head,up,glance*(smith ? .28 : .56)*(1-lift)+.1*Math.sin(time*1.7))
    if (street) {
      const sway=Math.sin(time*3)
      if (activity.kind==='patrol') {
        // На остановке дозорный осматривает тракт и по очереди всматривается в даль и на обочину.
        const scan=Math.sin(time*1.03)
        rotate(spine,up,.18*scan)
        rotate(head,up,.38*scan)
        arm(0,-.21+.08*lift,1.02+.64*lift,.15+.09*lift)
        arm(1,.24,1.02,.16)
      } else if (activity.kind==='lookout') {
        // Посыльная прикрывает глаза ладонью, высматривая паром.
        rotate(head,up,.36*sway)
        arm(0,-.12+.05*sway,1.63,.19)
        arm(1,.21,1,.21)
      } else if (activity.kind==='shoulder') {
        rotate(spine,up,.14*sway)
        arm(0,.12,1.38+.045*sway,.14)
        arm(1,.24,1.02,.16)
      } else if (activity.kind==='stretch') {
        rotate(spine,right,-.19-.08*sway)
        for (const i of [0,1]) arm(i,(i ? 1 : -1)*(.35+.1*sway),1.08,.12)
      } else {
        rotate(head,right,.28)
        arm(0,-.16,1.14,.36)
        arm(1,.1+.08*sway,1.18+.07*sway,.34)
      }
      return
    }
    if (sample || coil || serve) {
      // Мельник растирает щепоть над чашкой, смотритель перебирает витки.
      // Фема подаёт миску вперёд обеими руками.
      const forward=serve ? .17*lift : 0
      const high=1.09+(serve ? .06 : .17)*lift
      const width=sample ? .085 : .126
      rotate(head,right,.24-.12*lift)
      arm(0,-width,high,.32+forward)
      if (serve) arm(1,width,high,.32+forward)
      else if (coil) arm(1,width+.13*gesture,high+.075+.09*gesture,.34+.06*Math.sin(5*time))
      else arm(1,.05+.08*gesture,high+.12+.095*lift,.34+.025*Math.sin(10*time))
    } else if (smith) {
      arm(0,-.206-.09*swing,1.25+.39*swing,.36-.16*swing)
      arm(1,.21,1.08,.44)
      tool.rotation.set(Math.PI/2-1.42*swing,-Math.PI/2,0)
    } else {
      const mouth=head.getWorldPosition(target).sub(origin).applyQuaternion(inverse)
      const high=mouth.y+(drink ? .018 : .061), front=mouth.z+.14
      arm(0,-.22+.103*lift,MathUtils.lerp(seat ? 1.17 : 1.09,high,lift),MathUtils.lerp(.345,front,lift))
      arm(1,.27+.1*gesture,(seat ? 1.09 : 1.01)+gesture*(.24+.06*Math.sin(8*time)),.32+.08*gesture)
      tool.rotation.x=drink ? -.88*lift : .23*lift
    }
    if (fingers) pointBoneAt(limbs[0].hand,fingers,dir(.025,.027,.1))
    tool.position.copy(limbs[0].hand.getWorldPosition(target)).sub(origin).applyQuaternion(inverse)
    if (sample || coil || serve) tool.position.add(target.set(sample ? .085 : .126,-.035,.035))
    else if (smith) tool.position.add(target.set(.036,.01,.067))
    else {
      tool.position.x+=.056
      tool.position.z+=.067
      if (drink) {
        tool.position.y-=.064*Math.cos(tool.rotation.x)
        tool.position.z-=.064*Math.sin(tool.rotation.x)
      }
    }
  }
  return {apply,reset,yaw:activity.yaw}
}
