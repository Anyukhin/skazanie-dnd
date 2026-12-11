import * as THREE from 'three'
import { createProceduralActorModel } from '../../src/actor-models'
import { boardEffectLights, BOARD3D_LIGHTING } from '../../src/board3d-graphics'

const unit = 60
const width = 14 * unit, height = 10 * unit
function layer() {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas.getContext('2d')
}

// Одинаковая матовая подложка для обеих версий. Всё, что движется и светится
// на ней, рисуют модули клиента.
const floor = layer()
const light = floor.createRadialGradient(width / 2, height / 2, 20, width / 2, height / 2, width * .62)
light.addColorStop(0, '#344349')
light.addColorStop(1, '#101922')
floor.fillStyle = light
floor.fillRect(0, 0, width, height)
for (let x = 0; x < 14; x++) for (let y = 0; y < 10; y++) {
  const wall = !x || !y || x === 13 || y === 9
  floor.fillStyle = wall ? '#09111670' : 'rgba(0,0,0,' + ((x * 29 + y * 17) % 7 / 100) + ')'
  floor.fillRect(x * unit, y * unit, unit, unit)
  floor.strokeStyle = '#09121980'
  floor.strokeRect(x * unit + .5, y * unit + .5, unit - 1, unit - 1)
  floor.fillStyle = '#accee04a'
  floor.fillRect(x * unit - 1, y * unit - 1, 3, 3)
}
floor.translate(width / 2, height / 2)
floor.strokeStyle = '#b2cfcb35'
for (const radius of [219, 228]) {
  floor.beginPath()
  floor.arc(0, 0, radius, 0, Math.PI * 2)
  floor.stroke()
}
for (let i = 0; i < 96; i++) {
  floor.beginPath()
  floor.moveTo(0, 228)
  floor.lineTo(0, i % 12 ? 223 : 204)
  floor.stroke()
  floor.rotate(Math.PI / 48)
}

function actorPoint(cue, actor, progress) {
  if (actor.id === 'summon' && cue.channelType !== 'summon') return
  if (actor.id === cue.actorId && cue.channelType === 'teleport') {
    return progress < .4 ? cue.from : progress >= .6 ? cue.position : null
  }
  return actor
}
function drawFlat({ cue, actors, context, client, focus }, progress) {
  context.clearRect(0, 0, width, height)
  context.save()
  if (focus) {
    const zoom = 2.45
    context.translate(width / 2, height / 2)
    context.scale(zoom, zoom)
    context.translate(-(focus.x + .5) * unit, -(focus.y + .5) * unit)
  }
  context.drawImage(floor.canvas, 0, 0)
  for (const actor of actors) {
    const point = actorPoint(cue, actor, progress)
    if (!point) continue
    context.save()
    context.translate((point.x + .5) * unit, (point.y + .5) * unit)
    context.fillStyle = '#122027'
    context.strokeStyle = actor.color
    context.lineWidth = 3
    context.beginPath()
    context.arc(0, 0, 22, 0, Math.PI * 2)
    context.fill()
    context.stroke()
    context.fillStyle = '#f5ead3'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.font = 'bold 22px Georgia'
    context.fillText(actor.label[0], 0, 1)
    context.restore()
  }
  context.save()
  client.drawSpellEffect(context, { map: client.map, cellSize: unit }, {
    cue, actors, progress, detail: 'full', reducedMotion: false,
  })
  context.restore()
  context.restore()
}

function createStudio(actors) {
  // Один WebGL-контекст обслуживает две панели. Готовый кадр сразу копируется
  // на соответствующий холст, так что при остановке можно сравнить детали.
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setSize(width, height)
  renderer.setClearColor(0x0d161c)
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-7.14, 7.14, 5.1, -5.1, .1, 60)
  camera.position.set(7, 14, 20)
  camera.lookAt(7, .5, 5)
  const surface = layer()
  function plane(context, overlay) {
    const map = new THREE.CanvasTexture(context.canvas)
    map.colorSpace = THREE.SRGBColorSpace
    map.generateMipmaps = false
    map.minFilter = THREE.LinearFilter
    const material = overlay ? new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }) :
      new THREE.MeshStandardMaterial({ map, roughness: .88 })
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(14, 10), material)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(7, overlay ? .015 : 0, 5)
    scene.add(mesh)
    return map
  }
  plane(floor, false)
  const overlay = plane(surface, true)
  const key = new THREE.DirectionalLight(0xffeed9, 2.2)
  key.position.set(-5, 12, 4)
  const lights = [new THREE.PointLight(), new THREE.PointLight()]
  scene.add(key, new THREE.HemisphereLight(0xdce9ff, 0x7d7572, 2), ...lights)
  const models = actors.map((actor) => {
    // Первая схема внешности использует встроенную экипировку без загрузки GLB.
    const { profile, equipment } = actor.appearance
    const model = createProceduralActorModel({ ...actor, appearance: { version: 1, profile, equipment } })
    model.rotation.y = actor.kind === 'enemy' ? -1.12 : 1.12
    scene.add(model)
    return model
  })

  return ({ cue, actors, context, client, effect, focus }, progress) => {
    camera.zoom = focus ? 2.45 : 1
    camera.position.set(focus ? focus.x + .5 : 7, 14, focus ? focus.y + 15.5 : 20)
    camera.updateProjectionMatrix()
    const { poseProgress, effectProgress: phase } = client.combatCastFrame(cue, progress)
    models.forEach((model, i) => {
      const actor = actors[i]
      const point = actorPoint(cue, actor, phase ?? 0)
      model.visible = Boolean(point) && (actor.id !== 'summon' || phase != null)
      if (!model.visible) return
      model.position.set(point.x + .5, 0, point.y + .5)
      if (actor.id === cue.actorId) model.setPose('cast', poseProgress ?? 1)
      if (actor.id === 'summon') model.setPose('spawn', phase)
    })
    if (effect && phase != null) {
      effect.update(phase)
      scene.add(effect.group)
    }
    const glow = boardEffectLights(phase != null ? effect?.group.userData.lights : null)
    lights.forEach((lamp, i) => {
      const source = glow[i]
      lamp.intensity = (source?.intensity ?? 0) * BOARD3D_LIGHTING.effectLightScale
      if (!source) return
      lamp.position.set(source.x, source.y, source.z)
      lamp.color.set(source.color)
      lamp.distance = source.distance
    })
    // Пол и объём совмещаются по тем же признакам, что в TacticalBoard3D.
    surface.clearRect(0, 0, width, height)
    const primary = effect?.group.userData.astohanPrimary === true
    const authoredFloor = primary && effect.group.userData.ownsAreaSurface !== true &&
      (cue.kind === 'burst' || cue.kind === 'aura' && cue.auraType === 'spell')
    if (phase != null && (!primary || authoredFloor)) {
      surface.save()
      client.drawSpellEffect(surface, { map: client.map, cellSize: unit }, {
        cue, actors, progress: phase, detail: 'full', reducedMotion: false, signature: !effect || authoredFloor,
      })
      surface.restore()
    }
    overlay.needsUpdate = true
    renderer.render(scene, camera)
    context.drawImage(renderer.domElement, 0, 0)
    effect?.group.removeFromParent()
  }
}

let studio
export function render(track, progress, volume) {
  // В старой версии клиента у плоской доски линейная шкала.
  if (!volume) return drawFlat(track, track.client.spellEffectFrame?.(track.cue, progress) ?? progress)
  studio ??= createStudio(track.actors)
  if (track.effect === undefined) track.effect = track.client.createSpellEffect3D(track.cue, track.actors, track.client.map)
  studio(track, progress)
}
