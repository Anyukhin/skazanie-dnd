import * as T from 'three'

// Единица доски равна клетке, в лагере координаты уже заданы в метрах.
function releasePoint(source: T.Vector3, end: T.Vector3, meters: number) {
  return source.clone().lerp(end, Math.min(1, .52 / meters / Math.max(.001, source.distanceTo(end))))
}

export function arcPoint(start: T.Vector3, end: T.Vector3, t: number, meters: number, releaseHeight = 1.25) {
  const d = Math.hypot(end.x - start.x, end.z - start.z) * meters
  const p = start.clone().lerp(end, t)
  p.y += (releaseHeight * (1 - t) + 4 * t * (1 - t) * Math.min(3, .65 + d * .18)) / meters
  return p
}

export function throwFrame(from: T.Vector3, source: T.Vector3, end: T.Vector3, progress: number, ally: boolean, meters: number) {
  const lift = T.MathUtils.smoothstep(progress, 0, .3)
  const flight = T.MathUtils.clamp((progress - .3) / .62, 0, 1)
  const start = releasePoint(source, end, meters)
  const point = arcPoint(start, end, flight, meters)
  if (progress < .3) point.lerpVectors(from, point.clone(), lift)
  const reach = lift * (1 - T.MathUtils.smoothstep(progress, .31, .62))
  const roll = ally ? -.34 * Math.sin(Math.PI * flight) : -.46 * Math.sin(Math.PI * flight)
  const phase = progress < .3 ? 'lift' : progress < .92 ? 'flight' : 'land'
  return { phase, point, reach, roll, yaw: Math.atan2(end.x - source.x, end.z - source.z),
    pose: ally ? (progress === 1 ? 'idle' as const : 'hit' as const) : 'prone' as const,
    frame: ally ? Math.sin(Math.PI * progress) : T.MathUtils.smoothstep(progress, .04, .85) }
}

export function createThrowAim(scene: T.Scene, meters: number, canvas?: HTMLCanvasElement) {
  const line = new T.Line(new T.BufferGeometry(), new T.LineBasicMaterial())
  line.name = 'throw-aim'
  return (start?: T.Vector3, end?: T.Vector3, valid = true) => {
    if (!start || !end) {
      if (canvas?.dataset) delete canvas.dataset.throwAim
      if (line.parent) {
        line.removeFromParent()
        line.geometry.dispose()
        line.material.dispose()
      }
      return
    }
    if (canvas?.dataset) canvas.dataset.throwAim = 'true'
    line.material.color.setHex(valid ? 0xffde8a : 0xff8468)
    const release = releasePoint(start, end, meters)
    line.geometry.setFromPoints(Array.from({ length: 41 }, (_, i) => arcPoint(release, end, i / 40, meters)))
    line.geometry.computeBoundingSphere()
    if (!line.parent) scene.add(line)
  }
}

export function jumpFrame(from: T.Vector3, end: T.Vector3, progress: number, meters: number) {
  const t = T.MathUtils.clamp((progress - .14) / .7, 0, 1)
  const point = from.clone().lerp(end, t)
  const distance = Math.hypot(end.x - from.x, end.z - from.z) * meters
  point.y += 4 * t * (1 - t) * Math.min(1.45, .35 + .16 * distance) / meters
  const bend = Math.sin(Math.PI * (progress < .14 ? progress / .14 : progress > .84 ? (progress - .84) / .16 : 0))
  const phase = progress < .14 ? 'push' : progress < .84 ? 'flight' : 'land'
  return { point, phase, yaw: Math.atan2(end.x - from.x, end.z - from.z), reach: 0, roll: 0,
    pitch: .24 * bend + .16 * Math.sin(Math.PI * t), pose: 'walk' as const, frame: .1 + .68 * t }
}
