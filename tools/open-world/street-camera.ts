type View={yaw:number;tilt:number;range:number}

// Сообщения о бое и о первом ударе могут попасть в соседние кадры.
// Начинаем поворот после завершения эффекта, включая всплывающий урон.
export function streetCamera(from:View,to:View,aspect:number) {
  let manual=false,age=0,progress=0,started=false
  const delta=Math.atan2(Math.sin(to.yaw-from.yaw),Math.cos(to.yaw-from.yaw))
  function update(dt:number,presenting:boolean,currentAspect:number){
    age+=dt
    if(presenting)started=true
    else if(started||age>.18)progress=Math.min(1,progress+dt/.72)
    const t=progress*progress*(3-2*progress)
    // Хроника сужает окно. До конца удара сохраняем угловую ширину прицела.
    const zoom=1-(1-t)*(1-Math.min(1,currentAspect/aspect))
    return {zoom,t,view:manual?undefined:{
      yaw:from.yaw+delta*t,
      tilt:from.tilt+(to.tilt-from.tilt)*t,
      range:from.range+(to.range-from.range)*t,
    }}
  }
  return {update,manual:()=>{manual=true}}
}

// При восстановлении боя нет ракурса прогулки. Сразу берём дистанцию
// от фигуры, а не от последнего кадра прогрева города.
export function battleDistance(gap:number,previous:number,dt:number,restoring:boolean){
  return restoring?gap:Math.min(gap,previous+dt*6.5)
}

// Ограничиваем высоту только над землёй на пути к герою. Поправка
// действует на глаз камеры, выбранный наклон при этом не меняется.
export function battleEyeHeight(base:number,tilt:number,distance:number,
  terrain:(forward:number)=>number){
  const reach=distance*Math.cos(tilt)
  let eye=base+Math.sin(tilt)*distance
  const steps=Math.max(1,Math.ceil(reach/.25))
  for(let i=1;i<=steps;i++){
    const t=i/steps
    const ground=terrain(reach*t)
    const clearance=.28+1.52*t*t
    eye=Math.max(eye,base+(ground+clearance-base)/t)
  }
  return eye
}

// По центру взгляда на героя оставляем просвет. Проверка не меняет ни
// навигацию, ни видимость противников, ни растительность по сторонам.
type Point={x:number;z:number}
export function shieldsHero(plant:Point&{height:number;width:number},x:number,z:number,eye:Point){
  const dx=eye.x-x,dz=eye.z-z
  const a=plant.x-x,b=plant.z-z
  const t=Math.max(0,Math.min(1,(a*dx+b*dz)/Math.max(.001,dx*dx+dz*dz)))
  const radius=Math.max(.65,Math.min(2.4,plant.height*plant.width*.19))
  return (a-t*dx)**2+(b-t*dz)**2<radius*radius
}
