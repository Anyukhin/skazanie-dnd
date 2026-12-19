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
import { createMillDialog } from './mill-dialog'
import { createMillEditor } from './mill-editor'
import { createMillInterior } from './mill-interior'
import { describeMill } from './mill-inspection'
import { createTavernLife } from './tavern-life'
import { buildTavern } from './tavern-room'
import { entrance, tavernId, tavernPlan, tavernSign } from './tavern-portal'
import { addCourt } from './court'
import { addPalace } from './palace'
import { furnish, makeSpace } from './space'
import { createLomarTower } from './lomar'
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

export const millId = 'astohan-mittlayd'
const millFurniture = new Set(['table_round', 'table_small', 'table_long', 'chair', 'stool', 'bench', 'bar_counter', 'bar_shelf'])
export type Location = { name: string; id: string; map: unknown }
export function createViewer() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  // Three переиспользует загруженные картинки пакета стиля между локациями.
  // Встроенные текстуры GLB имеют одноразовые blob-адреса и в кэш не входят.
  THREE.Cache.enabled = true
  const actors = new Map<number, ReturnType<typeof createActorModel>>()
  const actor = (index: number) => {
    const { label, key, role, height } = party[index]
    if (!actors.has(index)) {
      const loaded = loadActorModelManifest().then(manifest =>
        createActorModel({ id: 'guest-' + index, label, modelKey: key, archetype: role ?? 'warrior', kind: index ? 'neutral' : 'hero' }, { height, manifest }))
      actors.set(index, loaded)
      loaded.catch(() => actors.delete(index))
    }
    return actors.get(index)!
  }
  // Для совпадающих картинок на соседних локациях сохраняем один Source.
  // Three ведёт собственный счётчик ссылок и различает разные режимы фильтрации.
  const sources = new WeakMap<HTMLImageElement, THREE.Texture['source']>()
  function shareMaps(scene: THREE.Scene) {
    const seen = new Set<THREE.Material>()
    scene.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (seen.has(material)) continue
        seen.add(material)
        for (const texture of Object.values(material)) {
          if (!(texture instanceof THREE.Texture) || !(texture.image instanceof HTMLImageElement)) continue
          const shared = sources.get(texture.image)
          if (shared) texture.source = shared
          else sources.set(texture.image, texture.source)
        }
      }
    })
  }
  let retired: (() => void) | undefined
  function release() { retired?.(); retired = undefined }
  return {
    renderer, actor, shareMaps, environment: createBoardEnvironment(renderer)?.texture ?? null,
    release, retire(cleanup: () => void) { release(); retired = cleanup },
  }
}

export async function openWalk({ renderer, environment, actor, retire, release, shareMaps }: ReturnType<typeof createViewer>, entry: Location, paused: () => boolean, travel: () => void, atBar = false) {
  performance.mark('walk:opening')
  const controller = new AbortController()
  const { signal } = controller
  const palace = entry.id === palaceId
  const lomar = entry.id === 'astohan-lomar-tower'
  const tavern = entry.id === tavernId
  const mill = entry.id === millId
  const decoded = tavern ? tavernPlan() : decodeTacticalMap(entry.map)
  if (!decoded) throw Error('Карта недоступна')
  const map = decoded
  map.layers.revealed.set(map.layers.present)
  // Меняем только декодированную копию прогулки. Для заменённой мебели
  // должны исчезнуть и графика, и прежние препятствия в landscape().
  if (mill) map.props = map.props.filter(({ assetId, x, y }) => {
    const zone = cellAt(map, Math.floor(x), Math.floor(y))?.zone
    if (zone !== 'inn-hall' && zone !== 'inn-bar') return true
    if (assetId === 'fireplace') return false
    if (assetId === 'barrel_stack' || assetId === 'barrel') return y <= 13
    if (assetId === 'keg') return x >= 67
    return !millFurniture.has(assetId)
  })
  // Прорезаем выход только в копии для прогулки. Рёбра наружного портала
  // нужны отделке и ограничению высоты камеры.
  const interior = { ...map, edges: { ...map.edges } }
  // В прогулке на месте тактической миниатюры стоит винтовая лестница.
  if (lomar) interior.props = map.props.filter(p => p.id !== 'astohan-lomar-tower:stairs-to-upper-floor')
  for (const [id, edge] of Object.entries(interior.edges)) {
    // У границы пещеры вместо среза кладки видна скальная порода.
    if (map.theme === 'cave' && edge.kind === 'wall' && (!cellAt(map, edge.x, edge.y)
      || !cellAt(map, edge.x + Number(edge.dir === 'e'), edge.y + Number(edge.dir === 's')))) delete interior.edges[id]
    if (palace && edge.dir === 's' && edge.y === 16 && [11, 12].includes(edge.x)) delete interior.edges[id]
  }
  // Для сундука нужна модель с отдельной крышкой. Сбор габаритов прочего
  // реквизита сам по себе не должен менять действия и оформление доски.
  for (const prop of map.props) {
    if (prop.assetId === 'chest') prop.interactive = true
    // В прогулке северную половину площадки занимают ступени. Кости
    // Вулканиса остаются на ровном камне у подножия лестницы.
    if (prop.id === 'astohan-vulkanis-brazier:vulkanis-hips') prop.footprint = prop.footprint.filter(cell => cell.y === 21)
  }
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(54, 1, .035, palace ? 90 : 230)
  function resize() {
    const { clientWidth, clientHeight } = canvas
    renderer.setSize(clientWidth, clientHeight, false)
    camera.aspect = clientWidth / Math.max(1, clientHeight)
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
  // На больших картах глубину всей местности пересчитываем до 30 раз
  // в секунду. Управление и кадр персонажа остаются на частоте экрана.
  sun.shadow.autoUpdate = palace
  let lastShadow = -Infinity
  sun.shadow.mapSize.setScalar(2048)
  sun.shadow.bias = -.00025
  sun.shadow.normalBias = .018
  fitSunShadow(sun, { minX: 0, maxX: map.width, minZ: 1, maxZ: palace ? 31 : map.height, minY: heights.min, maxY: heights.max + (lomar ? 19 : 6) })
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
  performance.mark('walk:decoded')
  const models = Promise.all((palace ? party : party.slice(0, 1)).map((_, index) => actor(index)))
  const board = tavern ? null : createBoard3DScene(interior, {
    lighting: true, roofMode: palace ? 'hidden' : 'full', darkness, surroundings: !palace && map.theme !== 'cave', backdropStyle: 'landscape',
    collectWalkBounds: p => p.blocksMove || (!palace && solidDecoration(p.assetId)),
    liveDoors: new Set(map.doors.map(door => door.id)), pointLightShadows: false, landscapeDetail: 'reduced',
  })
  performance.mark('walk:board')
  if (board) scene.add(board.group)
  const space = makeSpace()
  const layout = tavern ? buildTavern(scene, space.block) : null
  if (palace) addCourt(scene, space.block)
  performance.mark('walk:preActors')
  const [hero, ...court] = await models
  ;[hero, ...court].forEach((model, index) => {
    const { x, z, yaw, height } = party[index]
    model.visible = true
    model.position.set(x, 0, z)
    model.rotation.y = yaw
    model.setPose('idle', 0)
    model.setPose('idle')
    model.update(.17 * (index + 1))
    scene.add(model)
    if (index) space.block(x - .18, z - .18, x + .18, z + .18, height)
  })
  performance.mark('walk:actors')
  while (board && !board.propsReady) await new Promise(resolve => setTimeout(resolve, 25))
  performance.mark('walk:models')
  await document.fonts.ready
  const additions: Entry[] = []
  if (palace && board) {
    additions.push(...addPalace(scene, board, space.block))
    tavernSign(scene)
  }
  const terrain = palace || !board ? null : landscape(map, board, space, scene)
  const tower = lomar ? createLomarTower(scene, space) : null
  const height = (point: THREE.Vector3) => tower?.height() ?? (terrain ? terrain(point.x, point.z) : palace ? palaceFloor(point) : 0)
  const doors = !board ? [] : palace ? furnish(map, board, space.block, scene) : dressDoors(board, map, space.block)
  for (const { minX, maxX, minZ, maxZ, low, high, label, overhead } of board ? sceneryBounds(board.group) : []) {
    const bounds = space.block(minX, minZ, maxX, maxZ, high, low, undefined, overhead)
    additions.push({ bounds, label, x: (minX + maxX) / 2, z: (minZ + maxZ) / 2,
      prompt: 'Осмотреть · ' + label, dismiss: 'Закончить осмотр', text: 'Высота — ' + Math.round((high - low) * 152.4) + ' см.' })
  }
  performance.mark('walk:geometry')
  const inn = mill ? await createMillInterior(scene, space, board?.getPropPickTargets()) : null
  if (inn) additions.push(...inn.inspections)
  const dialog = inn ? createMillDialog(() => { if (!signal.aborted) nearby() }) : null
  const spawn = layout?.spawn ?? arrival(map, space)
  let start: Partial<View> = atBar && inn ? inn.spawn : spawn
  hero.position.set(spawn.x, 0, spawn.z)
  performance.mark('walk:spawn')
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
  if (inn) describeMill(items?.entries ?? [], additions, map.props)
  const targets = [...doors, ...(palace ? party.slice(1) : []), ...(items?.entries ?? []), ...additions]
  let yaw = 0, pitch = .29, zoom = 2.26, distance = zoom, previous = 0
  type MillTarget = NonNullable<typeof inn>['targets'][number]
  const cycle = get('#mill-cycle')
  let millTarget: MillTarget | undefined, preferred: MillTarget | undefined
  const choices: MillTarget[] = []
  let speaking: Entry | undefined
  let focus = 0, shoulder = 0
  let companion: {x:number; z:number} | undefined
  let dialogueAngle = 0
  let selected: typeof doors[number] | Entry | undefined
  let vertical = 0
  function stop() { keys.clear(); velocity.setScalar(0) }
  function free(x: number, z: number) {
    if (!Number.isFinite(x) || !Number.isFinite(z) || x < 0 || z < 0 || x >= map.width || z >= (palace ? 31 : map.height)) return false
    if (life?.blocked(x, z)) return false
    if (tower?.level()) return tower.free(x, z)
    return (palace && z >= 17 ? x > 4 && x < 19 : !!cellAt(map, Math.floor(x), Math.floor(z))?.passable) && space.canStand(x, z, terrain?.(x, z) ?? 0)
  }
  function restore(view?: Partial<View>) {
    const { x = spawn.x, z = spawn.z } = view ?? {}
    const oldLevel = tower?.level()
    if (tower && !tower.restore(view?.level)) return false
    if (view?.id && !tower?.level() && !free(x, z)) {
      const spot = new THREE.Vector3(x, terrain?.(x, z) ?? 0, z)
      for (const door of doors) door.clear(spot)
    }
    if (!free(x, z)) { tower?.restore(oldLevel); return false }
    stop()
    preferred = undefined
    life?.close()
    companion = undefined
    focus = 0
    shoulder = inn && cellAt(map, Math.floor(x), Math.floor(z))?.zone === 'inn-bar' ? 1 : 0
    yaw = view?.yaw ?? spawn.yaw
    pitch = clamp(view?.pitch ?? (palace ? .29 : tavern ? .17 : lomar && z > 44 ? -.134 : .205), lomar ? -.48 : -.1, .94)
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
    restore(start)
  }
  function capture(): View {
    return { id: entry.id, level: tower?.level(), name: entry.name, x: p.x, z: p.z, yaw, pitch: Math.min(.94, pitch + focus), zoom }
  }
  reset()
  const editor = inn && dialog ? createMillEditor({
    scene, camera, renderer, sky, sun, interior: inn, dialog, player: p, stop, capture,
    canOpen: () => !paused() && !dialog.isOpen(),
    setView(view) { yaw = view.yaw; pitch = view.pitch; zoom = view.zoom },
  }) : null
  const occupied = () => !!(dialog?.isOpen() || editor?.isOpen())
  const disabled = () => paused() || occupied()
  function nearby() {
    selected = undefined
    cycle.hidden = true
    choices.length = 0
    if (occupied()) {
      interact.hidden = speech.hidden = true
      return
    }
    millTarget = undefined
    const stairs = tower?.near(p)
    if (stairs || tower?.level()) {
      speaking = undefined
      speech.hidden = true
      interact.hidden = !stairs
      interact.toggleAttribute('disabled', false)
      const hint = stairs && tower ? (stairs.to > tower.level() ? 'Подняться ' : 'Спуститься ') + stairs.label.toLowerCase() : ''
      if (action.textContent !== hint) action.textContent = hint
      return
    }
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
    if (inn && !speaking) {
      const zone = cellAt(map, Math.floor(p.x), Math.floor(p.z))?.zone
      if (zone === 'inn-bar') {
        for (const target of inn.targets) {
          const d = approach(target, p)
          const facing = ((target.x - p.x) * Math.sin(yaw) - (target.z - p.z) * Math.cos(yaw)) / Math.max(.001, d)
          if (d > 2.95 || facing < .45) continue
          choices.push(target)
          // Взгляд поверх книги обращён к Феме, вниз — к записям.
          const lookingOverBook = target.id === 'book' && pitch < .21 && d > 1.15
          const score = d * .45 - facing * 4.5 + (lookingOverBook ? 1 : 0)
          if (score < best) { best = score; millTarget = target }
        }
        if (preferred && choices.includes(preferred)) millTarget = preferred
        else preferred = undefined
        cycle.hidden = choices.length < (millTarget ? 2 : 1)
        if (millTarget) {
          interact.hidden = false
          interact.removeAttribute('disabled')
          const hint = millTarget.id === 'book' ? 'Прочесть книгу' : 'Поговорить · ' + millTarget.name
          if (action.textContent !== hint) action.textContent = hint
          return
        }
      }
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
    if (disabled()) return
    if (millTarget && dialog) {
      stop()
      dialog.open(millTarget.id)
      return
    }
    const landing = tower?.travel(p)
    if (landing) {
      stop()
      speaking = undefined
      yaw = landing.yaw
      hero.rotation.y = Math.PI - yaw
      vertical = p.y
      pitch = .16
      nearby()
      return
    }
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
  function switchTarget() {
    if (disabled() || !choices.length) return
    const index = millTarget ? choices.indexOf(millTarget) : -1
    preferred = choices[(index + 1) % choices.length]
    nearby()
  }
  cycle.onclick = switchTarget
  interact.onclick = activate
  get('#reset').onclick = () => { if (!disabled()) reset() }
  window.addEventListener('keydown', e => {
    if (disabled() || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
    if (life?.talking()) {
      if (e.repeat) return
      if (e.code === 'Escape' || e.code === 'KeyE') life.close()
      if (e.code === 'Digit1' || e.code === 'Digit2') life.choose(Number(e.code.slice(-1)) - 1)
      return
    }
    keys.add(e.code)
    if (!e.repeat) {
      if (e.code === 'KeyE') activate()
      if (e.code === 'KeyQ') switchTarget()
      if (e.code === 'KeyR') reset()
      if (e.code === 'Escape') speaking = undefined
    }
  }, { signal })
  window.addEventListener('keyup', e => keys.delete(e.code), { signal })
  window.addEventListener('blur', stop, { signal })
  canvas.oncontextmenu = e => e.preventDefault()
  canvas.onpointerdown = e => { if (!disabled()) canvas.setPointerCapture(e.pointerId) }
  canvas.onpointermove = e => {
    if (disabled() || !canvas.hasPointerCapture(e.pointerId)) return
    yaw += e.movementX * .005
    pitch = clamp(pitch + e.movementY * .004, lomar ? -.48 : -.1, .94)
  }
  canvas.onwheel = e => {
    e.preventDefault()
    if (disabled()) return
    zoom = clamp(zoom + e.deltaY * .002, 1.02, 4)
  }
  const axis = (plus: string, minus: string) => Number(keys.has(plus)) - Number(keys.has(minus))
  const anchor = new THREE.Vector3(), back = new THREE.Vector3()
  const area = get('#area'), compass = get('#compass')
  const offset = new THREE.Vector3()
  performance.mark('walk:controls')
  if (board) {
    // Число ламп входит в ключ WebGL-программы. Нулевые лампы оставляют
    // неизменными цвет и яркость света при переходе между разными картами.
    let lights = 0
    scene.traverseVisible(node => { if (node instanceof THREE.PointLight) lights++ })
    for (; lights < 9; lights++) scene.add(new THREE.PointLight(0, 0))
    shareMaps(scene)
    await renderer.compileAsync(scene, camera)
    performance.mark('walk:compiled')
  }
  let first = true
  let scheduled = 0
  function frame(now: number) {
    if (signal.aborted) return
    scheduled = requestAnimationFrame(frame)
    if (paused()) { previous = now; return }
    if (occupied()) stop()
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
    if (!tower?.level()) doors.forEach(door => door.step(dt, p))
    items?.update(speaking, dt)
    offset.copy(p)
    const floorSpace = tower?.space() ?? space
    floorSpace.move(p, velocity.x * dt, velocity.z * dt)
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
    let limit = floorSpace.clearance(anchor, back, 4)
    if (terrain && !tower?.level()) for (let d = .07; d < limit; d += .07) {
      if (anchor.y + d * back.y < terrain(p.x + d * back.x, p.z + d * back.z) + .13) { limit = Math.max(.035, d - .075); break }
    }
    distance = Math.min(limit, damp(distance, Math.min(zoom, limit), 8, dt))
    camera.position.copy(anchor).addScaledVector(back, distance)
    if (life?.talking() && companion) {
      // Камеру по-прежнему проверяем от героя. Сдвигаем только направление взгляда.
      anchor.x += (companion.x - p.x) * .43 * Math.min(focus / .125, 1)
      anchor.z += (companion.z - p.z) * .43 * Math.min(focus / .125, 1)
    }
    if (inn) {
      // Сдвиг через плечо освобождает обзор стойки. Стены ограничивают
      // сдвиг так же, как расстояние от камеры до героя.
      const bar = cellAt(map, Math.floor(p.x), Math.floor(p.z))?.zone === 'inn-bar'
      shoulder = damp(shoulder, bar ? 1 : 0, 7, dt)
      if (shoulder > .001) {
        const reach = Math.min(1.12, distance * .54) * shoulder
        const shift = floorSpace.clearance(camera.position, back.set(-cs, 0, -sn), reach)
        camera.position.addScaledVector(back, shift)
        anchor.addScaledVector(back, shift * .72)
      }
    }
    const inConversation = dialog?.isOpen() && millTarget
    let lens = 1
    if (inConversation) {
      // Взгляд от лица героя. Меняем угол обзора, оставляя камеру перед стойкой.
      const { id, x, z } = inConversation
      const eyes = id === 'book' ? .71 : id === 'jost' ? .94 : 1.06
      camera.position.set(p.x, vertical + (id === 'book' ? 1.21 : 1.07), p.z)
      if (id === 'jost') {
        // Уводим огонь свечи за плечо сидящего плотогона.
        back.set(p.z - z, 0, x - p.x).normalize()
        camera.position.addScaledVector(back, floorSpace.clearance(camera.position, back, .63))
      }
      const depth = Math.hypot(x - camera.position.x, z - camera.position.z)
      const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
      lens = clamp(2 * depth * half / (id === 'book' ? 1.05 : 1.33), .78, 2.1)
      anchor.set(x, vertical + eyes - depth * half * .37 / lens, z)
    }
    if (Math.abs(camera.zoom - lens) > .0001) {
      camera.zoom = lens
      camera.updateProjectionMatrix()
    }
    camera.lookAt(anchor)
    hero.visible = !inConversation && distance > .57
    camera.updateMatrixWorld()
    if (now - lastShadow >= 1000 / 30) {
      sun.shadow.needsUpdate = true
      lastShadow = now
    }
    board?.animate(now)
    board?.updatePropVisibility(camera)
    inn?.update(dt, inConversation ? camera.position : p, inConversation ? inConversation.id : undefined)
    layout?.step(dt)
    life?.tick(dt, p, camera)
    if (windows) windows.visible = true
    reflected.intensity = palace ? THREE.MathUtils.smoothstep(p.z, 15, 18) * 1.25 : .84
    if (!palace) board?.setSeeThroughTargets([{ x: p.x, y: p.y + .69, z: p.z, radius: .72 }])
    editor?.update(dt)
    if (first) performance.mark('walk:preRender')
    renderer.render(scene, camera)
    if (first) {
      performance.mark('walk:render')
      first = false
      release()
      canvas.dataset.resources = JSON.stringify({ ...renderer.info.memory, programs: renderer.info.programs?.length })
    }
    nearby()
    const zone = cellAt(map, Math.floor(p.x), Math.floor(p.z))?.zone
    const room = tower?.room() ?? (tavern ? 'Штормберг · отдельная прогулка' : map.zones.find(item => item.id === zone)?.label || (palace ? 'Южный двор · эскиз' : 'Осмотр местности'))
    if (area.textContent !== room) area.textContent = room
    compass.style.transform = 'rotate(' + -yaw + 'rad)'
    canvas.dataset.state = JSON.stringify({ id: entry.id, level: tower?.level(), scenery: additions.length, pitch, zoom, y: p.y, crown, x: p.x, z: p.z, yaw, distance, walking, room, source: hero.source, doors: doors.map(door => door.open), leaves: doors.map(door => door.angles()), tavern: life?.snapshot(), chest: items?.openness, action: action.textContent })
  }
  scheduled = requestAnimationFrame(frame)
  return {
    entry, map, free, restore, stop, capture, talking: () => occupied() || !!life?.talking(),
    millSpawn: inn?.spawn,
    enterMill(atBar: boolean) {
      start = atBar && inn ? inn.spawn : spawn
      if (!restore(start)) throw Error('Точка входа занята')
    },
    stairs: () => tower?.stairs() ?? [],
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
      cycle.hidden = interact.hidden = speech.hidden = true
      cycle.onclick = interact.onclick = get('#reset').onclick = null
      canvas.oncontextmenu = canvas.onpointerdown = canvas.onpointermove = canvas.onwheel = null
      editor?.dispose()
      dialog?.dispose()
      inn?.dispose()
      life?.dispose()
      ui.replaceChildren()
      for (const model of [hero, ...court]) model.removeFromParent()
      // Освобождаем старые материалы сразу после первого кадра новой сцены.
      // Тогда Three может переиспользовать ещё живые программы шейдеров.
      retire(clearScene)
    },
  }
  function clearScene() {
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
  }
}
