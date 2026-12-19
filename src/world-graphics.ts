export type WorldGraphics = {
  distance: 'near' | 'standard' | 'far' | 'world'
  detail: 0.65 | 1 | 1.6 | 2.5
  density: 0.5 | 1 | 1.5 | 2
  vegetationRange: 80 | 160 | 320 | 720 | 1400 | 2600
  grassRange: 32 | WorldGraphics['vegetationRange']
  bladeRange: 12 | 24 | 40 | 64
  vegetationAA: boolean
  shadows: 0 | 1024 | 2048 | 4096
  resolution: 0.75 | 1 | 1.5 | 2
  occlusion: 0 | 0.6 | 1 | 1.5
  fps: boolean
}

export const defaultGraphics: WorldGraphics = {
  distance:'standard', detail:1, density:1, vegetationRange:720, grassRange:720, bladeRange:24, vegetationAA:true, shadows:2048, resolution:1.5, occlusion:1, fps:false,
}

export const graphicsKey = 'skazanie.world.graphics.v1'
const values = {
  distance:['near','standard','far','world'], detail:[.65,1,1.6,2.5],
  bladeRange:[12,24,40,64], grassRange:[32,80,160,320,720,1400,2600], vegetationRange:[80,160,320,720,1400,2600], vegetationAA:[false,true],
  density:[.5,1,1.5,2], shadows:[0,1024,2048,4096], resolution:[.75,1,1.5,2], occlusion:[0,.6,1,1.5], fps:[true,false],
}
export function normalizeGraphics(raw: unknown): WorldGraphics {
  const clean={...defaultGraphics}
  if(!raw||typeof raw!=='object')return clean
  for(const field of Object.keys(values) as (keyof WorldGraphics)[]){
    const value=(raw as Record<string,unknown>)[field]
    if((values[field] as unknown[]).includes(value))Object.assign(clean,{[field]:value})
  }
  // Старое общее значение наследуется только до первого отдельного выбора.
  if(!('grassRange' in raw))clean.grassRange=clean.vegetationRange
  return clean
}
export function readGraphics():WorldGraphics{
  try{return normalizeGraphics(JSON.parse(localStorage.getItem(graphicsKey)??'null'))}
  catch{return {...defaultGraphics}}
}
export function saveGraphics(g:WorldGraphics){
  const next=normalizeGraphics(g)
  try{localStorage.setItem(graphicsKey,JSON.stringify(next))}catch{/* В приватном режиме настройки действуют до выхода. */}
  window.dispatchEvent(new CustomEvent(graphicsKey,{detail:next}))
}
export function observeGraphics(callback:(g:WorldGraphics)=>void){
  const same=(e:Event)=>callback(normalizeGraphics((e as CustomEvent).detail))
  const other=(e:StorageEvent)=>{if(e.key===graphicsKey||e.key===null)callback(readGraphics())}
  window.addEventListener(graphicsKey,same)
  window.addEventListener('storage',other)
  return ()=>{window.removeEventListener(graphicsKey,same);window.removeEventListener('storage',other)}
}
export function drawRange(g:WorldGraphics){
  const distance={near:180,standard:720,far:1400,world:2600}[g.distance]
  const detail=g.distance==='world'&&g.detail===2.5?Infinity:g.detail
  return {distance,detail}
}
