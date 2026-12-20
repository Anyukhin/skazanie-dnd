import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { AnimationMixer, Box3, Group, Texture, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

registerHooks({resolve(s,c,next){
  if (s.endsWith('.json')) return {...next(s,c),importAttributes:{type:'json'}}
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s+='.ts'
  return next(s,c)
}})
const { bindActivity, residentActivity }=await import('./resident-activities.ts')
const { buildings }=await import('./buildings.ts')
const { furnish }=await import('./interiors-layout.ts')
const { streetCast }=await import('./interiors-streets.ts')
const { eveningCast, residentHours, onDuty }=await import('./resident-schedule.ts')

test('Занятия Штормберга сохраняют рабочие места, смены и свободные маршруты',()=>{
  let smiths=0, diners=0, standing=0
  for (const b of buildings.filter(b=>b.placeId!=='astohan-mittlayd' && ['forge','tavern'].includes(b.kind))) {
    const {cast,props}=furnish(b)
    if (b.placeId==='astohan-stormberg') cast.push(...streetCast(b))
    cast.push(...eveningCast(b,cast))
    const original=structuredClone({cast,props})
    cast.forEach((p,i)=>{
      const activity=residentActivity(b,p,props,i)
      if (p.outside || p.route?.length>1 || b.placeId!=='astohan-stormberg') assert.equal(activity,undefined)
      if (!activity) return
      const hours=residentHours(b,p,i)
      if (activity.kind==='smith') {
        assert.equal(p.info.shop,b.id)
        assert(onDuty(hours,480) && !onDuty(hours,1200))
        smiths++
      } else {
        if (p.route) assert(!onDuty(hours,1079) && onDuty(hours,1080) && !onDuty(hours,120))
        if (activity.seated) {
          const distance=item=>Math.hypot(item.x-p.x,item.z-p.z)-item.w/2
          const table=props.filter(item=>['sk_table_round','sk_table_small'].includes(item.key))
            .sort((a,b)=>distance(a)-distance(b))[0]
          assert(distance(table)<1)
          assert.equal(activity.yaw,Math.atan2(table.x-p.x,table.z-p.z))
          diners++
        } else standing++
      }
    })
    assert.deepEqual({cast,props},original)
  }
  assert.equal(smiths,3)
  assert(diners>=6 && standing>=2)
})

// Скелет, пропорции тела и исходная поза покоя из игровых GLB. Для проверки
// суставов без WebGL достаточно заглушить декодирование встроенных текстур.
async function figure(key) {
  const asset=path=>readFileSync(new URL('../../public'+path,import.meta.url))
  const {url}=JSON.parse(asset('/assets/models/manifest.json')).models.find(m=>m.key===key)
  const loader=new GLTFLoader().register(()=>({name:'NoTexture',loadTexture:async()=>new Texture()}))
  const {scene,animations}=await loader.parseAsync(Uint8Array.from(asset(url)).buffer,'')
  const root=new Group(), room=new Group()
  room.rotation.y=-Math.PI/2
  room.position.set(1125,8,212)
  root.add(scene)
  const size=new Box3().setFromObject(root).getSize(new Vector3())
  root.scale.setScalar(1.74/size.y)
  room.add(root)
  const mixer=new AnimationMixer(root)
  mixer.clipAction(animations.find(a=>a.name==='Idle_Loop')).play()
  mixer.update(.14)
  return root
}

for (const key of ['hero-male','hero-female']) test('Посадка, жест, еда и работа с возвратом в исходную позу на '+key,async()=>{
  const root=await figure(key)
  const joint=name=>root.getObjectByName(name).getWorldPosition(new Vector3())
  const original=joint('hand_r'), foot=joint('foot_l')
  for (const kind of ['drink','eat','smith','sample','coil','serve']) {
    const seated=kind==='drink' || kind==='eat'
    const pose=bindActivity(root,{kind,seated,yaw:0},async()=>new Group())
    await Promise.resolve()
    pose.apply(0,0)
    const low=joint('hand_r'), left=joint('hand_l')
    if (seated) {
      assert(root.position.y<-.2)
      assert(Math.abs(joint('foot_l').y-foot.y)<.045)
      pose.apply(2,0)
      assert(joint('hand_r').y-low.y>.2)
      assert(joint('hand_r').distanceTo(joint('Head'))<.24)
      pose.apply(5,0)
      assert(joint('hand_l').y-left.y>.15)
    } else if (kind!=='smith') {
      pose.apply(2,0)
      assert(joint('hand_r').distanceTo(low)>.1)
      assert(joint('hand_l').distanceTo(left)>.1)
      assert.equal(root.position.y,0)
    } else {
      pose.apply(.87,0)
      assert(joint('hand_r').y-low.y>.32)
      pose.apply(1.12,0)
      assert(joint('hand_r').distanceTo(low)<.001)
    }
    pose.reset()
    assert.equal(root.position.y,0)
    assert(joint('hand_r').distanceTo(original)<1e-6)
    assert(joint('foot_l').distanceTo(foot)<1e-6)
  }
})

for (const key of ['hero-male','hero-female']) test('Уличные жесты Митглайда не смещают ноги и сбрасываются перед шагом на '+key,async()=>{
  const root=await figure(key)
  const joint=name=>root.getObjectByName(name).getWorldPosition(new Vector3())
  const foot=joint('foot_l'), hands=()=>[joint('hand_r'),joint('hand_l')]
  const original=hands()
  for (const kind of ['mend','stretch','lookout','shoulder','patrol']) {
    const pose=bindActivity(root,{kind,seated:false,yaw:0},async()=>new Group())
    pose.apply(0,0)
    const start=hands()
    pose.apply(kind==='patrol'?2:.52,0)
    assert(hands().some((hand,i)=>hand.distanceTo(start[i])>.025),kind)
    assert(joint('foot_l').distanceTo(foot)<1e-6)
    pose.reset()
    assert(hands().every((hand,i)=>hand.distanceTo(original[i])<1e-6))
  }
})
