import { toWorld } from './world-space'
import * as T from 'three'
import type { WorldGraphics, drawRange } from '../../src/world-graphics'
import type { createBuildings } from './buildings'
import type { createInteriors } from './interiors'
import type { buildVegetation } from './vegetation'
import { heightAt } from './terrain'

// Одной компиляции недостаточно. Драйвер завершает связывание программ
// при первом рисовании, а объекты за спиной ещё не попали в сцену.
export function warmCity(
  renderer:T.WebGLRenderer, scene:T.Scene, camera:T.PerspectiveCamera,
  town:Awaited<ReturnType<typeof createBuildings>>, life:Awaited<ReturnType<typeof createInteriors>>,
  forest:Awaited<ReturnType<typeof buildVegetation>>, x:number, z:number,
  quality:WorldGraphics, rangeSettings:ReturnType<typeof drawRange>, admitted:boolean,
  minuteOfDay=780,
) {
  const view = camera.clone()
  view.aspect = 16/9
  view.fov = 75
  view.updateProjectionMatrix()
  const height = heightAt(x,z)
  const [wx,wz]=toWorld(x,z)
  const detail = Math.min(rangeSettings.detail,1.28)
  const horizon = Math.min(rangeSettings.distance,360)
  const scenery = detail * (rangeSettings.distance===180 ? 1 : 1.28)
  const previous = renderer.getRenderTarget()
  const scissor = renderer.getScissor(new T.Vector4())
  const clipped = renderer.getScissorTest()
  // Затенение рисует в линейную текстуру, а при его отключении используются
  // программы экранного прохода. Во время загрузки ограничиваем его одним пикселем.
  const target = quality.occlusion ? new T.WebGLRenderTarget(1,1,{samples:Math.min(4,renderer.capabilities.maxSamples)}) : null
  try {
    renderer.setRenderTarget(target)
    if (!target) {
      renderer.setScissor(0,0,1,1)
      renderer.setScissorTest(true)
    }
    for (let i=0;i<5;i++) {
      const elevated = i===4, angle = i*Math.PI/2
      if (elevated) view.position.set(wx-24,height+68,wz+73)
      else view.position.set(wx+7*Math.sin(angle),height+2,wz+7*Math.cos(angle))
      view.lookAt(wx,height+1.4,wz)
      view.updateMatrixWorld()
      town.update(x,z,0,view.position,false,scenery,horizon,admitted)
      life.update(x,z,0,elevated,scenery,view,admitted,minuteOfDay)
      forest.update(x,z,0,false,detail,quality.density,horizon,view,quality.vegetationRange,quality.vegetationAA,quality.grassRange,quality.bladeRange)
      if (i===0) forest.warmMaterials(()=>renderer.render(scene,view))
      else renderer.render(scene,view)
    }
  } finally {
    renderer.setScissor(scissor)
    renderer.setScissorTest(clipped)
    renderer.setRenderTarget(previous)
    target?.dispose()
  }
}
