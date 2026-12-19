import {Color, Fog, ShaderChunk,Vector3} from 'three'

// Эта сборка открывается в собственном окне или iframe. Единая функция для
// всех обычных материалов, в том числе инстансов. Вода вызывает её напрямую.
export const airShader=`
float cityMist(float depth,float start,float horizon){
  float d=max(0.,depth-start);
  // На больших дистанциях оставляем контраст силуэтов, сохраняя воздух
  // между ближним планом и ближайшим склоном.
  float farScale=smoothstep(720.,2600.,horizon);
  float opticalDepth=d*.0022/(1.+farScale*d*.0009);
  float veil=(1.-exp(-opticalDepth))*smoothstep(0.,38.,d);
  float fade=smoothstep(max(start,horizon*.60),horizon,depth);
  return mix(veil*.91,1.,fade);
}
`
export const sunVector=new Vector3()
const target=new Vector3(),moon=new Vector3(-.26,.32,-1).normalize()
export function positionSun(hour:number,dt:number){
  // Солнце проходит через местный полдень, в сумерках тени удлиняются.
  const phase=Math.min(1,Math.max(0,(hour-6.25)/13.25))
  const arc=Math.sin(phase*Math.PI)
  target.set(.80*Math.cos(phase*Math.PI)-.2*arc,.36+.64*arc,-.60).normalize()
  const twilight=Math.max(0,Math.min(1,(5.9-hour)/.9),Math.min(1,(hour-20.4)/1.6))
  target.lerp(moon,twilight).normalize()
  if(!dt||sunVector.distanceToSquared(target)<1e-8)sunVector.copy(target)
  else sunVector.lerp(target,1-Math.exp(-4.3*dt)).normalize()
}
export const airStart={value:18},airEnd={value:720},airColor={value:new Color()}
export function atmosphere(){
  if(!ShaderChunk.fog_pars_fragment.includes('cityMist(')){
    ShaderChunk.fog_pars_fragment+=airShader
    ShaderChunk.fog_fragment=ShaderChunk.fog_fragment.replace(
      /smoothstep\(\s*fogNear,\s*fogFar,\s*vFogDepth\s*\)/,'cityMist(vFogDepth,fogNear,fogFar)')
  }
  return new Fog(0xb7c9d2,18,720)
}
export function hazeRange(rise:number,altitude:number,blend:number,horizon:number,edge:number){
  // Камера над городом сохраняет детали площади под собой. На атласе
  // свободный от дымки участок охватывает всю область.
  const start=18+rise*altitude*.51+blend*3500
  const end=Math.max(start+40,horizon*(horizon>500?1:1-.32*edge)+rise*altitude*.88+blend*5100)
  return {start,end}
}
