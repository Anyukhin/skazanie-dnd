import * as T from 'three'
import { combatCastFrame } from '../../src/astohan-combat-motion'
import { createSpellEffect3D } from '../../src/board3d-spell-effects'
import { createCombatEffect3D } from '../../src/board3d-effects'
import { combatAnimationUsesReducedMotion, fitCombatAnimationBudget, type CombatAnimationCue } from '../../src/combat-animation'
import { isSpellAnimationCue } from '../../src/spell-effects'
import { tacticalMapFromCells } from '../../src/tactical-map-client'
import type { WorldCombat } from '../../src/open-world-combat'
import type { ActorFootprint, MapCell } from '../../src/types'

type Cell = { x:number; y:number }
type Visual = ReturnType<typeof createSpellEffect3D> | ReturnType<typeof createCombatEffect3D>
type Playing = { phase?:number|null; cue: CombatAnimationCue; elapsed: number; visual: Visual; frame: T.Group }

// Доска измеряет расстояния в шагах по 1,524 м и ставит начало первого
// участка в его угол. В открытом мире координаты заданы от центра участка.
export function createCampEffects(scene:T.Scene, position:(cell:Cell)=>T.Vector3, spacing:number, start:(id:string)=>void) {
  let state:WorldCombat|null=null
  const seen=new Set<string>()
  let queue:CombatAnimationCue[]=[]
  let playing:Playing|undefined
  function stop(){
    playing?.visual?.dispose()
    playing?.frame.removeFromParent()
    playing=undefined
  }
  function sync(next:WorldCombat|null){
    const fresh=!state || !next || state.locationId!==next.locationId || state.heroId!==next.heroId
    if(fresh){
      stop()
      queue=[]
      seen.clear()
    }
    state=next
    if(!next)return
    const cues=next.effects??[]
    const available=new Set(cues.map(cue=>cue.id))
    if(playing && !available.has(playing.cue.id))stop()
    if(playing && next.animationsEnabled===false && playing.visual){
      playing.visual.dispose()
      playing.frame.removeFromParent()
      playing.visual=null
    }
    queue=queue.filter(cue=>available.has(cue.id))
    const pending=cues.filter(cue=>!seen.has(cue.id))
    for(const cue of pending)seen.add(cue.id)
    if(seen.size>1024)for(const id of [...seen].slice(0,512))seen.delete(id)
    // Первый снимок и скрытая вкладка задают границу уже прошедших событий.
    if(fresh || globalThis.document?.hidden){
      stop()
      queue=[]
      return
    }
    if(pending.length)queue=fitCombatAnimationBudget([...queue,...pending])
  }
  function begin(cue:CombatAnimationCue,battle:WorldCombat):Playing{
    start(cue.id)
    const frame=new T.Group()
    frame.name='world-combat-effect'
    frame.userData.cueId=cue.id
    const result={cue,elapsed:0,frame,visual:null}
    if(battle.animationsEnabled===false || cue.kind==='move')return result
    const map=tacticalMapFromCells(battle.cells.map(({x,y,blocked})=>({x,y,type:blocked?'wall':'floor',revealed:true} as MapCell)))
    if(!map)return result
    const actors=battle.actors.map(actor=>({
      ...actor.actor,id:actor.id,x:actor.x,y:actor.y,combatPoint:actor.point,
      footprint:{version:1,size:actor.side} as ActorFootprint,
    }))
    const base=position({x:0,y:0})
    const heights=battle.cells.map(cell=>position(cell).y)
    const ground=heights[0]??base.y
    for(const [i,cell] of battle.cells.entries()){
      map.layers.elevation[cell.y*map.width+cell.x]=Math.round((heights[i]-ground)*5/spacing)
    }
    // Отказ рисовать заклинание (например, луч пересёк туман) окончателен.
    const visual=isSpellAnimationCue(cue)?createSpellEffect3D(cue,actors,map):createCombatEffect3D(cue,actors,map)
    if(visual){
      frame.position.set(base.x-spacing/2,ground,base.z-spacing/2)
      frame.scale.setScalar(spacing)
      frame.add(visual.group)
      scene.add(frame)
    }
    return {...result,visual}
  }
  function update(dt:number){
    if(!state)return
    if(globalThis.document?.hidden){stop();queue=[];return}
    if(!playing&&queue.length)playing=begin(queue.shift()!,state)
    if(!playing)return
    const {cue,visual,frame}=playing
    const reduced=combatAnimationUsesReducedMotion(cue)
    playing.elapsed+=dt*1000
    const progress=Math.min(1,playing.elapsed/(reduced?120:Math.max(1,cue.durationMs)))
    if(visual){
      const phase=isSpellAnimationCue(cue)?combatCastFrame(cue,progress,reduced).effectProgress:progress
      playing.phase=phase
      frame.visible=phase!==null
      if(phase!==null)visual.update(phase)
    }
    if(progress>=1)stop()
    if(state.animationsEnabled!==false)return {cue,progress}
  }
  // На первом снимке очередь пуста, уже видимые следы восстанавливаются сразу.
  function burstPhase(eventId:string){
    if(!state||state.animationsEnabled===false)return
    const id=eventId+':burst'
    if(playing?.cue.id===id)return playing.visual?(playing.phase??0):undefined
    if(queue.some(cue=>cue.id===id))return 0
  }
  return {sync,update,burstPhase}
}
