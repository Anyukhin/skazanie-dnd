import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import tableUrl from './art/mill-table.glb?url'
import roomUrl from './art/mill-room.glb?url'
import counterUrl from './art/mill-oak.glb?url'
import { millLighting } from './mill-decor-light'
import { OBB } from 'three/addons/math/OBB.js'
import { millTimber } from './mill-interior-timber'
import { tileLift } from '../../src/board3d-landscape'
import { resources } from '../../src/board3d-prop-resources'
import { assemble, type Recipe } from '../../src/scenery-kit/workshop'
import { breadBoard, herbRail, lanternBracket, spiceJars, wovenHanging, writingSet } from '../../src/scenery-kit/decor'
import { flowerUrn, writingDesk } from '../../src/scenery-kit/interior'
import { chair } from '../../src/astohan-scenery/furniture'
import { workshop } from '../../src/astohan-scenery/palace-atelier'
import { stool, table } from '../../src/astohan-scenery/tavern-decor-food'
import { tavernPaint } from '../../src/astohan-scenery/tavern-decor-paint'
import type { makeSpace } from './space'
import { millCast } from './mill-interior-cast'
import type { Entry } from './inspect'

const pi = Math.PI
type Space = ReturnType<typeof makeSpace>
const floor = (x: number, z: number) => tileLift(Math.floor(x), Math.floor(z))

export async function createMillInterior(scene: THREE.Scene, space: Space, existing: readonly { bounds: THREE.Box3 }[] = []) {
  const loader = new GLTFLoader()
  const [cast, roomArt, oak, laid] = await Promise.all([
    millCast(), loader.loadAsync(roomUrl), loader.loadAsync(counterUrl), loader.loadAsync(tableUrl), millTimber(scene),
  ])
  function decor(name: string) {
    const source = roomArt.scene.getObjectByName(name)
    if (!source) throw Error('Нет модели ' + name)
    return source.clone()
  }
  const pool = resources(), art = tavernPaint()
  const editables: { id: string; name: string; object: THREE.Object3D }[] = []
  const frames: (() => boolean)[] = []
  const fixed = existing.filter(({ bounds: { min, max } }) => min.x >= 55 && max.x <= 74 && min.z >= 2 && max.z <= 17
    && max.y > .16 && min.y < 1.18).map(({ bounds }) => new OBB().fromBox3(bounds))
  const volumes: OBB[] = []
  let obstruction = ''
  function model(recipe: Recipe, alt = false) {
    return assemble(pool, recipe.name + Number(alt), recipe, alt)
  }
  function place(parent: THREE.Object3D, model: THREE.Object3D, x: number, y: number, z: number, yaw = 0, scale = 1) {
    model.position.set(x, y, z)
    model.rotation.y = yaw
    model.scale.setScalar(scale)
    parent.add(model)
    return model
  }
  function item(id: string, name: string, x: number, z: number, yaw = 0) {
    const object = place(scene, new THREE.Group(), x, floor(x, z), z, yaw)
    object.name = id
    editables.push({ id, name, object })
    return object
  }
  // Движок проверяет препятствия в локальных координатах. Масштаб
  // применяем к границам отдельно, чтобы не менять радиус героя.
  function solid(object: THREE.Object3D, width: number, depth: number, height: number, offset = 0) {
    const frame = { world: new THREE.Matrix4(), local: new THREE.Matrix4() }
    const box = space.block(0, 0, 0, 0, 0, 0, frame)
    const volume = new OBB()
    const { x, z } = object.position
    const room = x < 65 ? [55, 2, 65, 17] : z < 10 ? [65, 2, 71, 10] : [65, 10, 74, 17]
    const worldBox = new THREE.Box3()
    frames.push(() => {
      obstruction = object.name
      const { x, y, z } = object.scale
      frame.world.makeRotationY(object.rotation.y).setPosition(object.position)
      frame.local.copy(frame.world).invert()
      box.min.set(-width * x / 2, 0, (offset - depth / 2) * z)
      box.max.set(width * x / 2, height * y, (offset + depth / 2) * z)
      worldBox.copy(box).applyMatrix4(frame.world)
      if (worldBox.min.x < room[0] + .1 || worldBox.min.z < room[1] + .1
        || worldBox.max.x > room[2] - .1 || worldBox.max.z > room[3] - .1) return false
      volume.fromBox3(box).applyMatrix4(frame.world)
      // Центр смещённой полки поворачивается вместе со стойкой.
      box.getCenter(volume.center).applyMatrix4(frame.world)
      if (volumes.some(other => other.intersectsOBB(volume))) return false
      volumes.push(volume)
      return true
    })
  }

  const fema = item('fema', 'Фема', 67.45, 15.18, pi - .12)
  const jost = item('jost', 'Йост', 68.55, 13.88, -.26)
  fema.add(cast.host.root)
  jost.add(cast.guest.root)
  solid(fema, .37, .31, 1.15)
  solid(jost, .39, .39, 1.02)
  const seat = workshop(jost)
  stool(seat.place(0, 0), art)
  seat.finish().scale.y = .429 / .292

  const spare = item('stool', 'Место сменщика', 66.19, 13.71, .12)
  const spareSeat = workshop(spare)
  stool(spareSeat.place(0, 0), art)
  spareSeat.finish().scale.y = .429 / .292
  solid(spare, .4, .4, .43)

  const counter = item('counter', 'Стойка с полками', 67.5, 14.5, pi)
  counter.add(oak.scene)
  solid(counter, 4.33, .73, .71)
  solid(counter, 4.58, .69, 2.23, -1.99)
  const book = place(counter, model(writingSet), .135, .718, .183, -.03, 1.03)
  place(counter, model(flowerUrn, true), 1.06, .711, -.065, 0, .45)
  place(counter, model(breadBoard), -1.02, .711, -.087, -.14, .74)
  for (const sign of [-1, 1]) {
    place(counter, model(lanternBracket, true), sign * 2.08, 1.56, -1.745, 0, .88)
  }

  const stove = item('stove', 'Печь у окна', 73.835, 15.92, -pi / 2)
  stove.add(decor('MillHearth'))
  stove.scale.setScalar(.9)
  solid(stove, 1.92, .72, 1.85, .36)
  const hearth = item('hearth', 'Каменный очаг', 55.14, 14, pi / 2)
  hearth.add(decor('MillHearth'))
  solid(hearth, 1.92, .72, 1.85, .36)
  for (const fireplace of [hearth, stove]) {
    const hearthShading = workshop(fireplace)
    const hearthFace = hearthShading.place(0, 0)
    art.halo(hearthFace, 0, .54, .74, 1.23, 1.06)
    art.halo(hearthFace, 0, .42, .755, 1.99, 1.1)
    art.fade(hearthFace, 0, .01, .52, 3.97, 1.77, -pi / 2)
    hearthShading.finish()
  }

  for (const [x, z, yaw] of [[72.12, 16.77, pi], [73.77, 13.5, -pi / 2], [55.23, 7.5, pi / 2], [59.5, 2.23, 0]]) {
    const river = yaw === -pi / 2 || yaw === 0
    const window = place(scene, decor(river ? 'MillRiver' : 'MillWindow'), x, 1.51, z, yaw)
    if (yaw === pi) window.scale.x = .772
    if (river) {
      place(window, model(flowerUrn, true), -.79, -1.039, .179, -.26, .47)
      place(window, model(flowerUrn), -.55, -1.039, .196, .32, .32)
    }
  }

  // Сохраняем обе оси прохода от входа к кухне и к стойке.
  const chairShadows = workshop(scene)
  const chairs: THREE.Object3D[] = []
  const meals = [
    [57.55, 3.55, 1.3, .92], [62, 8, 1, 1], [57.9, 11, 1, 1],
    [61.6, 14.46, 1.39, .87], [71.55, 14.5, .82, .8], [67.55, 11.46, .8, .79],
  ]
  const mealsByPosition: THREE.Object3D[] = []
  meals.forEach(([x, z, width, depth], index) => {
    const dining = item('table-' + index, 'Стол ' + (index + 1), x, z, index === 5 || index === 1 ? pi : 0)
    mealsByPosition.push(dining)
    const meal = workshop(dining)
    if (index === 5 || index === 1) {
      const supper = laid.scene.clone()
      supper.scale.set(width, 1, depth)
      dining.add(supper)
      const spread = meal.place(0, 0)
      art.fade(spread, 0, .032, 0, 3.2, 2.45, -pi / 2)
      art.fade(spread, .49, .507, .18, .81, .59, -pi / 2)
      art.fade(spread, 0, .515, .21, .5, .47, -pi / 2)
      art.halo(spread, -.4, .77, -.18, .49, .61)
      art.halo(spread, -.4, .522, -.2, .75, .68, -pi / 2)
    } else table(meal.place(0, 0), art, index % 3)
    meal.finish().scale.set(width, 1, depth)
    solid(dining, 1.65 * width, 1.2 * depth, .505)
    if ([1, 3, 4].includes(index)) {
      const rug = place(dining, decor('MillRug'), 0, .014, 0)
      rug.scale.set(width, 1, depth)
    }
    if ([0, 3, 4, 5].includes(index)) {
      const runner = place(dining, decor('MillRunner'), 0, .506, 0)
      runner.scale.set(.55 * width, .72, 1.65 * depth)
    }
    if (index === 0 || index === 4) place(dining, model(flowerUrn, true), -.053, .514, -.34 * depth, 0, .35)
    if (index === 3) place(dining, model(breadBoard, true), .8, .506, -.19, -.24, .79)
    const places = [[-.46, -.6 * depth - .285], [.5, .6 * depth + .29],
      [-.825 * width - .23, 0], [.825 * width + .25, 0]]
    places.forEach(([dx, dz], n) => {
      if ((index === 5 && n !== 3) || (index === 4 && n === 0)) return
      const position = item('chair-' + index + '-' + n, 'Стул ' + (index + 1) + ' · ' + (n + 1),
        x + dx, z + dz, Math.atan2(-dx, -dz) + .065 * Math.cos(index + n))
      position.add(model(chair, (index + n) % 3 === 0))
      chairs.push(position)
      art.fade(chairShadows.place(0, 0), 0, .032, 0, .79, .76, -pi / 2)
      solid(position, .36, .36, .7)
    })
  })
  const shadows = chairShadows.finish().children[0] as THREE.InstancedMesh
  const footprint = new THREE.Matrix4()
  shadows.getMatrixAt(0, footprint)
  frames.push(() => {
    chairs.forEach((seat, index) => {
      seat.updateMatrix()
      shadows.setMatrixAt(index, markShadow.multiplyMatrices(seat.matrix, footprint))
    })
    shadows.instanceMatrix.needsUpdate = true
    shadows.computeBoundingSphere()
    return true
  })
  const markShadow = new THREE.Matrix4()
  const kitchen = item('kitchen', 'Стол для выпечки', 67.71, 5.92, -.08)
  kitchen.add(model(writingDesk, true))
  place(kitchen, model(breadBoard, true), .244, .54, .02, -.14, .95)
  place(kitchen, model(spiceJars), -.292, .54, -.068, .09, .83)
  solid(kitchen, 1.14, .66, .55)
  place(scene, model(herbRail), 66.92, .91, 2.19, 0, .97)
  place(scene, model(herbRail, true), 69.22, .95, 2.19, 0, .9)
  place(scene, model(herbRail), 65.135, 1.12, 6.62, pi / 2, 1.3)
  place(scene, model(herbRail, true), 69.6, 1.24, 9.87, pi, 1.15)
  place(scene, model(lanternBracket), 65.14, 1.23, 4.36, pi / 2)
  place(scene, model(wovenHanging, true), 55.135, 1.95, 14, pi / 2, .91)
  for (const z of [4.6, 9.45, 15.45]) place(scene, model(lanternBracket), 55.14, 1.36, z, pi / 2)
  for (const z of [7.6, 11.4, 15.55]) place(scene, model(lanternBracket, true), 64.86, 1.36, z, -pi / 2)
  const lighting = millLighting(scene, counter, hearth, stove, mealsByPosition, art)
  editables.push(...lighting.lamps)
  const targets: { id: 'fema' | 'jost' | 'book'; name: string; x: number; z: number }[] = [
    { id: 'fema', name: 'Фема', x: 0, z: 0 },
    { id: 'jost', name: 'Йост', x: 0, z: 0 },
    { id: 'book', name: 'Книга ночной смены', x: 0, z: 0 },
  ]
  const inspections: Entry[] = [
    { x: 0, z: 0, label: 'Хлеб для ночной смены', prompt: 'Осмотреть хлеб', dismiss: 'Отойти от стола',
      text: 'У краюшки срезана корка. В мякиш вдавлены три щепотки тмина. Так Фема помечает хлеб, который плотогоны заберут с собой.' },
    { x: 55.74, z: 14, label: 'Камин', prompt: 'Погреться у огня', dismiss: 'Отойти от огня',
      text: 'От поленьев пахнет яблоней. На камне остались два мокрых следа от сапог. Кто-то недавно грелся здесь, придвинув ноги к решётке.' },
    { x: 0, z: 0, label: 'Ужин сменщика', prompt: 'Рассмотреть ужин', dismiss: 'Отойти от стола',
      text: 'У края тарелки лежит ломоть хлеба с тремя щепотками тмина. Похлёбка ещё горячая, а за стол так никто и не сел.' },
    { x: 0, z: 0, label: 'Печь у окна', prompt: 'Заглянуть в котелок', dismiss: 'Отойти от печи',
      text: 'По краям котелка поднимаются мелкие пузырьки. Над водой плавают горошины перца и яркая морковь.' },
  ]
  const mark = new THREE.Vector3()
  function refresh(player: THREE.Vector3) {
    volumes.length = 0
    volumes.push(...fixed)
    for (const update of frames) if (!update()) return false
    const points = [fema.position, jost.position, book.localToWorld(mark.set(-.094, 0, 0))]
    targets.forEach((target, i) => { target.x = points[i].x; target.z = points[i].z })
    const loaf = kitchen.localToWorld(mark.set(.24, .54, .02))
    inspections[0].x = loaf.x
    inspections[0].z = loaf.z
    const fire = hearth.localToWorld(mark.set(0, .44, .68))
    inspections[1].x = fire.x
    inspections[1].z = fire.z
    const supper = mealsByPosition[5].localToWorld(mark.set(.491 * .8, .597, .306 * .79))
    inspections[2].x = supper.x
    inspections[2].z = supper.z
    const pot = stove.localToWorld(mark.set(0, .53, .58))
    inspections[3].x = pot.x
    inspections[3].z = pot.z
    return space.canStand(player.x, player.z, player.y) && space.canStand(spawn.x, spawn.z, 0)
  }
  const spawn = { x: 66.35, z: 12.7, yaw: 2.57, zoom: 2.37, pitch: -.011 }
  const start = new THREE.Vector3(spawn.x, 0, spawn.z)
  if (!refresh(start)) throw Error('Проверьте пересечение мебели на постоялом дворе (' + obstruction + ')')
  cast.update(0, start, undefined, fema, jost)
  return {
    targets, spawn, inspections, editables, refresh,
    update(dt: number, player: THREE.Vector3, speaker?: string) {
      lighting.update(dt, player)
      cast.update(dt, player, speaker, fema, jost)
    },
    dispose: cast.dispose,
  }
}
