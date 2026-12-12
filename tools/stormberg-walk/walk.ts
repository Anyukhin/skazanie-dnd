import * as THREE from 'three'
import { createBoard3DScene } from '../../src/board3d-scene'
import { boardDarkness, createBoardEnvironment, lightingForDarkness, fitSunShadow } from '../../src/board3d-graphics'
import { createActorModel, loadActorModelManifest } from '../../src/actor-models'
import { cellAt, decodeTacticalMap } from '../../src/tactical-map-client'
import { inspection, approach, type Entry } from './inspect'
import { locomotion } from './gait'
import { contacts, palaceFloor } from './ground'
import { sceneryBounds } from '../../src/astohan-scenery'
import { arrival, landscape, palaceId, solidDecoration } from './navigation'
import { dressDoors } from './doors'
import { visibleTerrainHeightRange } from '../../src/board3d-terrain'
import type { View } from './notes'
import { createTavernLife } from './tavern-life'
import { buildTavern } from './tavern-room'
import { entrance, tavernId, tavernPlan, tavernSign } from './tavern-portal'
import { addCourt } from './court'
import { addPalace } from './palace'
import { furnish, makeSpace } from './space'
import '../../src/action-buttons.css'
import './walk.css'

const get = (selector: string) => document.querySelector<HTMLElement>(selector)!
const canvas = document.querySelector('canvas')!
const clamp = THREE.MathUtils.clamp
const damp = THREE.MathUtils.damp
const party = [
  { label: 'Путник', key: 'ranger-male', x: 11.5, z: 11.62, yaw: Math.PI, height: 1.18, text: '' },
  { label: 'Король Арес', x: 12, z: 4.65, yaw: .1, height: 1.26,
    text: 'Подойди к окнам. Отсюда я впервые увидел Штормберг. Тогда ещё мог выйти на площадь один.' },
  { label: 'Маршал Ивара Тейн', x: 10.44, z: 6.8, yaw: 1.16, height: 1.19,
    text: 'Ищешь совет? Западная дверь, за моей спиной. Там даже шёпот кажется громким.' },
  { label: 'Орен Фаль', x: 14.15, z: 8.95, yaw: -1.72, height: 1.17,
    text: 'Загляни в архив за восточной дверью. На столе осталась раскрытая книга.' },
  { label: 'Купец', role: 'торговец', x: 16.95, z: 22.3, yaw: -1.57, height: 1.2,
    text: 'С моря тянет солью. Слышишь? Сегодня корабли придут раньше колокола.' },
  { label: 'Горожанин', x: 7.8, z: 28, yaw: 0, height: 1.16,
    text: 'Если встать у парапета и прищуриться, можно разглядеть паруса на горизонте.' },
  { label: 'Мира Венн', x: 13.85, z: 5.18, yaw: -.78, height: 1.13,
    text: 'Видишь, как дрожит огонь? Значит, опять оставили открытыми двери на юг.' },
]

export type Location = { name: string; id: string; map: unknown }
export function createViewer() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  return { renderer, environment: createBoardEnvironment(renderer)?.texture ?? null }
}

export async function openWalk({ renderer, environment }: ReturnType<typeof createViewer>, entry: Location, paused: () => boolean, travel: () => void) {
  const controller = new AbortController()
  const { signal } = controller
  const palace = entry.id === palaceId
  const tavern = entry.id === tavernId
  const decoded = tavern ? tavernPlan() : decodeTacticalMap(entry.map)
  if (!decoded) throw Error('Карта недоступна')
  const map = decoded
  map.layers.revealed.set(map.layers.present)
  // Прорезаем выход только в копии для прогулки. Рёбра наружного портала
  // нужны отделке и ограничению высоты камеры.
  const interior = { ...map, edges: { ...map.edges } }
  for (const [id, edge] of Object.entries(interior.edges)) {
    if (palace && edge.dir === 's' && edge.y === 16 && [11, 12].includes(edge.x)) delete interior.edges[id]
  }
  // Для сундука нужна модель с отдельной крышкой. Сбор габаритов прочего
  // реквизита сам по себе не должен менять действия и оформление доски.
  for (const prop of map.props) if (prop.assetId === 'chest') prop.interactive = true
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(54, 1, .035, palace ? 90 : 230)
  function resize() {
    renderer.setSize(innerWidth, innerHeight, false)
    camera.aspect = innerWidth / innerHeight
    camera.fov = camera.aspect < 1 ? 66 : 54
    camera.updateProjectionMatrix()
  }
  resize()
  window.addEventListener('resize', resize, { signal })
  const darkness = palace ? .1 : boardDarkness(map, (x, z) => cellAt(map, x, z))
  const natural = map.theme === 'forest' || map.theme === 'cave' || map.theme === 'road'
  const light = lightingForDarkness(darkness, natural ? 1 : 0)
  const heights = visibleTerrainHeightRange(map)
  const sun = new THREE.DirectionalLight(light.sunColor, light.sun)
  sun.castShadow = true
  sun.shadow.mapSize.setScalar(2048)
  sun.shadow.bias = -.00025
  sun.shadow.normalBias = .018
  fitSunShadow(sun, { minX: 0, maxX: map.width, minZ: 1, maxZ: palace ? 31 : map.height, minY: heights.min, maxY: heights.max + 6 })
  const sky = new THREE.HemisphereLight(light.hemisphereSky, light.hemisphereGround, light.hemisphere)
  const reflected = new THREE.DirectionalLight('#d5e7ff', 0)
  reflected.position.set(1, .7, -1.6)
  scene.add(sky, sun, sun.target, reflected)
  scene.environment = environment
  scene.environmentIntensity = light.environment
  scene.background = new THREE.Color(map.theme === 'cave' ? '#3d3541' : '#b9dbe9')
  if (tavern) {
    scene.remove(sun, sun.target, reflected)
    sky.color.set('#ffe1bd')
    sky.groundColor.set('#875235')
    sky.intensity = 1.18
    scene.environmentIntensity = .38
    scene.background = new THREE.Color('#331e15')
  } else if (!palace) {
    const mist = map.theme === 'cave' ? '#352936' : map.theme === 'forest' ? '#b5c8bb' : '#d5e0df'
    scene.fog = new THREE.Fog(mist, 12, map.theme === 'cave' ? 42 : map.theme === 'forest' ? 65 : 95)
    if (map.theme !== 'cave') {
      const dome = new THREE.SphereGeometry(153, 32, 24)
      const colors = []
      const horizon = new THREE.Color(mist), blue = new THREE.Color('#6aabde')
      for (let i = 0; i < dome.attributes.position.count; i++) {
        const degree = clamp(dome.attributes.position.getY(i) / 145, 0, 1)
        colors.push(...horizon.clone().lerp(blue, Math.sqrt(degree)).toArray())
      }
      dome.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
      const vault = new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true, toneMapped: false, fog: false }))
      vault.position.set(map.width / 2, 0, map.height / 2)
      scene.add(vault)
    }
    const lamp = new THREE.PointLight('#ffe3bb', darkness * 4.2 + .34, 6, 1.6)
    camera.add(lamp)
    scene.add(camera)
    sky.intensity = Math.max(sky.intensity, 1.21)
  }
  renderer.toneMappingExposure = tavern ? 1.12 : light.exposure
  const board = tavern ? null : createBoard3DScene(interior, {
    lighting: true, roofMode: palace ? 'hidden' : 'full', darkness, surroundings: !palace, backdropStyle: 'landscape',
    collectWalkBounds: p => p.blocksMove || (!palace && solidDecoration(p.assetId)),
    liveDoors: new Set(map.doors.map(door => door.id)), pointLightShadows: false, landscapeDetail: 'reduced',
  })
  if (board) scene.add(board.group)
  const space = makeSpace()
  const layout = tavern ? buildTavern(scene, space.block) : null
  if (palace) addCourt(scene, space.block)
  const manifest = await loadActorModelManifest()
  const [hero, ...court] = await Promise.all((palace ? party : party.slice(0, 1)).map(async ({ label, key, role, height, x, z, yaw }, index) => {
    const model = await createActorModel({ id: 'guest-' + index, label, modelKey: key, archetype: role ?? 'warrior', kind: index ? 'neutral' : 'hero' }, { height, manifest })
    model.position.set(x, 0, z)
    model.rotation.y = yaw
    model.setPose('idle')
    model.update(.17 * (index + 1))
    scene.add(model)
    if (index) space.block(x - .18, z - .18, x + .18, z + .18, height)
    return model
  }))
  while (board && !board.propsReady) await new Promise(resolve => setTimeout(resolve, 25))
  await document.fonts.ready
  if (palace && board) {
    addPalace(scene, board, space.block)
    tavernSign(scene)
  }
  const terrain = palace || !board ? null : landscape(map, board, space, scene)
  const height = (point: THREE.Vector3) => terrain ? terrain(point.x, point.z) : palace ? palaceFloor(point) : 0
  const doors = !board ? [] : palace ? furnish(map, board, space.block, scene) : dressDoors(board, map, space.block)
  const additions: Entry[] = []
  for (const { minX, maxX, minZ, maxZ, low, high, label, overhead } of board ? sceneryBounds(board.group) : []) {
    const bounds = space.block(minX, minZ, maxX, maxZ, high, low, undefined, overhead)
    additions.push({ bounds, label, x: (minX + maxX) / 2, z: (minZ + maxZ) / 2,
      prompt: 'Осмотреть · ' + label, dismiss: 'Закончить осмотр', text: 'Высота — ' + Math.round((high - low) * 152.4) + ' см.' })
  }
  const spawn = layout?.spawn ?? arrival(map, space)
  hero.position.set(spawn.x, 0, spawn.z)
  const ui = get('#tavern-ui')
  const life = layout ? await createTavernLife(scene, layout, space, hero, ui) : null
  const exit = layout?.exit ?? (palace ? entrance : null)
  let nearExit = false
  const animateHero = locomotion(hero)
  const ground = contacts(scene, [hero, ...court], height)
  const windows = board?.group.getObjectByName('gallery-windows')
  const crown = !!court[0]?.getObjectByName('astohan-npc-crown')
  const keys = new Set<string>()
  const p = hero.position, velocity = new THREE.Vector3()
  const speech = get('#speech'), interact = get('#interact'), action = get('#interact span')
  const items = board ? inspection(board, palace) : null
  const targets = [...doors, ...(palace ? party.slice(1) : []), ...(items?.entries ?? []), ...additions]
  let yaw = 0, pitch = .29, zoom = 2.26, distance = zoom, previous = 0
  let speaking: Entry | undefined
  let focus = 0
  let companion: {x:number; z:number} | undefined
  let dialogueAngle = 0
  let selected: typeof doors[number] | Entry | undefined
  let vertical = 0
  function stop() { keys.clear(); velocity.setScalar(0) }
  function free(x: number, z: number) {
    if (!Number.isFinite(x) || !Number.isFinite(z) || x < 0 || z < 0 || x >= map.width || z >= (palace ? 31 : map.height)) return false
    if (life?.blocked(x, z)) return false
    return (palace && z >= 17 ? x > 4 && x < 19 : !!cellAt(map, Math.floor(x), Math.floor(z))?.passable) && space.canStand(x, z, terrain?.(x, z) ?? 0)
  }
  function restore(view?: Partial<View>) {
    const { x = spawn.x, z = spawn.z } = view ?? {}
    if (view?.id && !free(x, z)) {
      const spot = new THREE.Vector3(x, terrain?.(x, z) ?? 0, z)
      for (const door of doors) door.clear(spot)
    }
    if (!free(x, z)) return false
    stop()
    life?.close()
    companion = undefined
    focus = 0
    yaw = view?.yaw ?? spawn.yaw
    pitch = clamp(view?.pitch ?? (palace ? .29 : tavern ? .17 : .205), -.1, .94)
    distance = zoom = clamp(view?.zoom ?? 2.26, 1.02, 4)
    p.set(x, 0, z)
    vertical = p.y = height(p)
    hero.rotation.y = Math.PI - yaw
    speaking = undefined
    return true
  }
  function reset() {
    life?.reset()
    doors.forEach(door => door.reset())
    restore()
  }
  reset()
  function nearby() {
    selected = undefined
    let best = Infinity
    for (const item of targets) {
      const d = approach(item, p)
      const dx = item.x - p.x, dz = item.z - p.z
      const facing = (dx * Math.sin(yaw) - dz * Math.cos(yaw)) / Math.max(.001, Math.hypot(dx, dz))
      const object = 'bounds' in item, door = 'open' in item
      if (d > (object ? 1.02 : door ? 1.68 : 1.52) || (object && facing < -.12)) continue
      if (door && (item.busy || item.open && facing < -.55 && velocity.length() > .1)) continue
      const score = d + (object ? .25 : door ? -.12 : -.1) - facing * .62
      if (score < best) { best = score; selected = item }
    }
    if (speaking && approach(speaking, p) > 1.8) speaking = undefined
    speech.hidden = !speaking
    const candidate = life?.near()
    nearExit = !!exit && Math.hypot(p.x - exit.x, p.z - exit.z) < 1.58 && !speaking && !life?.talking()
    if (nearExit || life) {
      interact.toggleAttribute('disabled', false)
      interact.hidden = !!life?.talking() || (!nearExit && !candidate)
      const hint = nearExit ? (tavern ? 'Выйти во двор' : 'Войти в таверну «Семь узлов»') : (candidate ? 'Поговорить · ' + candidate.name : '')
      if (action.textContent !== hint) action.textContent = hint
      return
    }
    const blocked = Boolean(!speaking && selected && 'blocked' in selected && selected.blocked(p))
    interact.hidden = (!selected && !speaking) || (blocked && velocity.length() > .1)
    const hint = speaking ? (speaking.dismiss ?? 'Завершить разговор') : !selected ? '' : 'open' in selected
      ? blocked ? 'Для закрытия отойдите на шаг' : (selected.open ? 'Закрыть ' : 'Открыть ') + selected.name
      : selected.prompt ?? selected.label
    interact.toggleAttribute('disabled', blocked)
    if (action.textContent !== hint) action.textContent = hint
  }
  function activate() {
    if (paused()) return
    if (nearExit) { stop(); travel(); return }
    if (life) {
      if (life.talking()) { life.close(); companion = undefined }
      else {
        const person = life.near()
        if (person && life.interact()) {
          stop()
          companion = person
          // Выбираем сторону с более свободным обзором. Через плечо героя
          // должны быть видны и лицо собеседника, и общий стол.
          const bearing = Math.atan2(person.x - p.x, p.z - person.z)
          const clear = (side: number) => {
            const angle = bearing + side * .83
            return space.clearance(anchor, back.set(-Math.sin(angle), .32, Math.cos(angle)).normalize(), zoom)
          }
          dialogueAngle = clear(1) >= clear(-1) ? .83 : -.83
        }
      }
      return
    }
    if (speaking) speaking = undefined
    else if (selected) {
      if ('toggle' in selected) selected.toggle(p)
      else {
        speaking = selected
        get('#speech strong').textContent = selected.label
        get('#speech p').textContent = selected.text
      }
    }
    nearby()
  }
  interact.onclick = activate
  get('#reset').onclick = reset
  window.addEventListener('keydown', e => {
    if (paused() || e.altKey || e.ctrlKey || e.metaKey) return
    if (life?.talking()) {
      if (e.repeat) return
      if (e.code === 'Escape' || e.code === 'KeyE') life.close()
      if (e.code === 'Digit1' || e.code === 'Digit2') life.choose(Number(e.code.slice(-1)) - 1)
      return
    }
    keys.add(e.code)
    if (!e.repeat) {
      if (e.code === 'KeyE') activate()
      if (e.code === 'KeyR') reset()
      if (e.code === 'Escape') speaking = undefined
    }
  }, { signal })
  window.addEventListener('keyup', e => keys.delete(e.code), { signal })
  window.addEventListener('blur', stop, { signal })
  canvas.oncontextmenu = e => e.preventDefault()
  canvas.onpointerdown = e => { if (!paused()) canvas.setPointerCapture(e.pointerId) }
  canvas.onpointermove = e => {
    if (paused() || !canvas.hasPointerCapture(e.pointerId)) return
    yaw += e.movementX * .005
    pitch = clamp(pitch + e.movementY * .004, -.1, .94)
  }
  canvas.onwheel = e => {
    e.preventDefault()
    if (paused()) return
    zoom = clamp(zoom + e.deltaY * .002, 1.02, 4)
  }
  const axis = (plus: string, minus: string) => Number(keys.has(plus)) - Number(keys.has(minus))
  const anchor = new THREE.Vector3(), back = new THREE.Vector3()
  const area = get('#area'), compass = get('#compass')
  const offset = new THREE.Vector3()
  let scheduled = 0
  function frame(now: number) {
    if (signal.aborted) return
    scheduled = requestAnimationFrame(frame)
    if (paused()) { previous = now; return }
    const dt = clamp((now - previous) / 1000, 0, .08)
    previous = now
    if (life?.talking() && companion) {
      const angle = Math.atan2(companion.x - p.x, p.z - companion.z) + dialogueAngle - yaw
      yaw += Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-dt * 6))
    }
    yaw += axis('ArrowRight', 'ArrowLeft') * dt * 2.15
    const sn = Math.sin(yaw), cs = Math.cos(yaw)
    const forward = axis('KeyW', 'KeyS'), right = axis('KeyD', 'KeyA')
    const pace = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.6 : 1.25) / Math.max(1, Math.hypot(right, forward))
    velocity.x = damp(velocity.x, (forward * sn + right * cs) * pace, 20, dt)
    velocity.z = damp(velocity.z, (-forward * cs + right * sn) * pace, 20, dt)
    doors.forEach(door => door.step(dt, p))
    items?.update(speaking, dt)
    offset.copy(p)
    space.move(p, velocity.x * dt, velocity.z * dt)
    offset.subVectors(p, offset)
    const speed = offset.length() / Math.max(.001, dt)
    const walking = speed > .09
    const toward = life?.talking() ? companion : speaking
    if (walking || toward) {
      const angle = walking ? Math.atan2(velocity.x, velocity.z) : Math.atan2(toward!.x - p.x, toward!.z - p.z)
      const delta = angle - hero.rotation.y
      hero.rotation.y += Math.atan2(Math.sin(delta), Math.cos(delta)) * (1 - Math.exp(-dt * 16))
    }
    animateHero(dt, speed)
    court.forEach((npc, i) => {
      const actor = party[i + 1]
      const angle = speaking === actor ? Math.atan2(p.x - actor.x, p.z - actor.z) : actor.yaw
      const diff = angle - npc.rotation.y
      npc.rotation.y += Math.atan2(Math.sin(diff), Math.cos(diff)) * (1 - Math.exp(-dt * 6))
      npc.update(dt)
    })
    ground()
    // Слегка поднимаем обзор при чтении, не меняя выбранный азимут.
    focus = damp(focus, life?.talking() ? .125 : speaking && !walking ? (speaking.bounds ? .18 : .065) : 0, 7, dt)
    const tilt = Math.min(.98, pitch + focus)
    vertical = damp(vertical, p.y, 19, dt)
    anchor.set(p.x, vertical + .93 + .22 * focus, p.z)
    back.set(-sn * Math.cos(tilt), Math.sin(tilt), cs * Math.cos(tilt))
    let limit = space.clearance(anchor, back, 4)
    if (terrain) for (let d = .07; d < limit; d += .07) {
      if (anchor.y + d * back.y < terrain(p.x + d * back.x, p.z + d * back.z) + .13) { limit = Math.max(.035, d - .075); break }
    }
    distance = Math.min(limit, damp(distance, Math.min(zoom, limit), 8, dt))
    camera.position.copy(anchor).addScaledVector(back, distance)
    if (life?.talking() && companion) {
      // Камеру по-прежнему проверяем от героя. Сдвигаем только направление взгляда.
      anchor.x += (companion.x - p.x) * .43 * Math.min(focus / .125, 1)
      anchor.z += (companion.z - p.z) * .43 * Math.min(focus / .125, 1)
    }
    camera.lookAt(anchor)
    hero.visible = distance > .57
    camera.updateMatrixWorld()
    board?.animate(now)
    board?.updatePropVisibility(camera)
    layout?.step(dt)
    life?.tick(dt, p, camera)
    if (windows) windows.visible = true
    reflected.intensity = palace ? THREE.MathUtils.smoothstep(p.z, 15, 18) * 1.25 : .84
    if (!palace) board?.setSeeThroughTargets([{ x: p.x, y: p.y + .69, z: p.z, radius: .72 }])
    renderer.render(scene, camera)
    nearby()
    const zone = cellAt(map, Math.floor(p.x), Math.floor(p.z))?.zone
    const room = tavern ? 'Штормберг · отдельная прогулка' : map.zones.find(item => item.id === zone)?.label || (palace ? 'Южный двор · эскиз' : 'Осмотр местности')
    if (area.textContent !== room) area.textContent = room
    compass.style.transform = 'rotate(' + -yaw + 'rad)'
    canvas.dataset.state = JSON.stringify({ id: entry.id, scenery: additions.length, pitch, zoom, y: p.y, crown, x: p.x, z: p.z, yaw, distance, walking, room, source: hero.source, doors: doors.map(door => door.open), leaves: doors.map(door => door.angles()), tavern: life?.snapshot(), chest: items?.openness, action: action.textContent })
  }
  scheduled = requestAnimationFrame(frame)
  return {
    entry, map, free, restore, stop, talking: () => !!life?.talking(),
    capture: () => ({ id: entry.id, name: entry.name, x: p.x, z: p.z, yaw, pitch: Math.min(.94, pitch + focus), zoom }),
    async snapshot() {
      renderer.render(scene, camera)
      const mini = document.createElement('canvas')
      const scale = Math.min(360 / canvas.width, 203 / canvas.height)
      mini.width = Math.round(canvas.width * scale)
      mini.height = Math.round(canvas.height * scale)
      mini.getContext('2d')!.drawImage(canvas, 0, 0, mini.width, mini.height)
      return mini.toDataURL('image/jpeg', .75)
    },
    dispose() {
      controller.abort()
      cancelAnimationFrame(scheduled)
      stop()
      interact.hidden = speech.hidden = true
      life?.dispose()
      ui.replaceChildren()
      for (const actor of [hero, ...court]) { actor.removeFromParent(); actor.dispose() }
      // Сначала отделяем добавленные в прогулке детали от общих моделей доски.
      const materials = new Set<THREE.Material>()
      const extras: THREE.Object3D[] = []
      board?.group.traverse(node => { if (node.userData.walkOwned) extras.push(node) })
      board?.group.removeFromParent()
      for (const extra of extras) scene.add(extra)
      scene.traverse(node => {
        if (node instanceof THREE.InstancedMesh) node.dispose()
        if (!(node instanceof THREE.Mesh)) return
        node.geometry.dispose()
        for (const mat of Array.isArray(node.material) ? node.material : [node.material]) materials.add(mat)
      })
      for (const mat of materials) {
        if ('map' in mat && mat.map instanceof THREE.Texture) mat.map.dispose()
        mat.dispose()
      }
      board?.dispose()
      sun.shadow.dispose()
      scene.clear()
      renderer.renderLists.dispose()
    },
  }
}
