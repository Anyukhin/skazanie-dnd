import * as THREE from 'three'
import { workshop } from '../../src/astohan-scenery/palace-atelier'
import type { Art } from '../../src/astohan-scenery/tavern-decor-paint'

type Lamp = { id: string; name: string; object: THREE.PointLight }

// В шейдере всегда семь источников независимо от числа комнат.
// При переходе через дверь гасим свет прошлого зала перед сменой позиции.
export function millLighting(scene: THREE.Scene, counter: THREE.Object3D, hearth: THREE.Object3D, stove: THREE.Object3D, tables: THREE.Object3D[], art: Art) {
  const lamps: Lamp[] = []
  function light(parent: THREE.Object3D, id: string, name: string, x: number, y: number, z: number,
    color: string, intensity: number, range: number) {
    const object = new THREE.PointLight(color, intensity, range, 1.65)
    object.position.set(x, y, z)
    object.visible = false
    parent.add(object)
    lamps.push({ id, name, object })
    return { object, parent }
  }
  const front = light(scene, 'bar', 'Свет над стойкой', 67.21, 1.68, 13.86, '#ffd2a1', 3.2, 4.65)
  const casks = light(counter, 'bar-lamps', 'Фонари над бочками', 0, 2.46, -1.03, '#ffb364', 2.76, 4.6)
  const glow = workshop(counter)
  const candles = [-1, 1].map((sign, index) => {
    const x = sign * 1.955
    const f = glow.place(0, 0)
    art.halo(f, x, 1.035, .12, .64, .79)
    art.halo(f, sign * 2.08, 1.8, -1.31, .99, 1.03)
    art.halo(f, sign * 2.08, 1.8, -1.3, .46, .52)
    return light(counter, 'candle-' + index, 'Свеча ' + (index + 1), x, 1.063, .1, '#ffa64c', .58, 2.25)
  })
  art.fade(glow.place(0, 0), 0, .009, .18, 7.24, 1.91, -Math.PI / 2)
  glow.finish()
  const window = light(scene, 'windows', 'Свет из окна', 71.2, 1.19, 13.41, '#72b3ff', 5.3, 5.7)
  const back = light(stove, 'back', 'Пламя у окна', 0, .49, .86, '#ff762b', 4.15, 4.1)
  const fire = light(hearth, 'fire', 'Огонь в камине', 0, .48, .89, '#ff822c', 4.5, 5.9)
  const kitchen = light(scene, 'kitchen-light', 'Свет кухни', 65.78, 1.54, 4.36, '#ffb965', 3.7, 5.4)
  const oven = light(scene, 'oven', 'Пекарская печь', 67.21, .94, 7.81, '#ff963f', 1.84, 3.6)
  const hall = tables.slice(0, 4).map((table, i) =>
    light(table, 'table-light-' + i, 'Свет в зале ' + (i + 1), .26, 1.09, -.27, '#ffbd70', 1.65, 3.6))
  const supper = light(tables[5], 'supper-light', 'Свеча у тарелки', -.32, .86, -.158, '#ffb357', .62, 1.91)
  const bar = [front, casks, ...candles, window, back, supper]
  const dining = [fire, ...hall, kitchen, supper]
  const cooking = [kitchen, oven, hall[1], hall[3], front, back, supper]
  const pool = bar.map(source => {
    const bulb = new THREE.PointLight()
    scene.add(bulb)
    return { bulb, source, blend: 1 }
  })
  let seconds = 0
  return { lamps, update(dt: number, player: THREE.Vector3) {
    seconds += dt
    const room = player.x < 65 ? dining : player.z < 10 ? cooking : bar
    pool.forEach((slot, i) => {
      const next = room[i]
      if (slot.source !== next) {
        slot.blend = Math.max(0, slot.blend - dt * 9)
        if (!slot.blend) slot.source = next
      } else slot.blend = Math.min(1, slot.blend + dt * 7)
      const { bulb, source } = slot
      const { object, parent } = source
      bulb.position.copy(object.position)
      if (parent !== scene) parent.localToWorld(bulb.position)
      bulb.color.copy(object.color)
      bulb.distance = object.distance
      bulb.decay = object.decay
      const flame = source === fire || source === back ? .115 : candles.includes(source) ? .054 : 0
      bulb.intensity = object.intensity * slot.blend * (1 + flame * (Math.cos(seconds * 11 + i) + .55 * Math.sin(seconds * 19)))
    })
  } }
}
