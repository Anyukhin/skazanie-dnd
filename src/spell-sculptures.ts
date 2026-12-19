/**
 * Экспорт Blender MCP из spell-sculptures-v3.blend. Координаты в тысячных
 * клетки, четвёртое число — ступень света. Ключи задают время, подъём,
 * ширину, высоту, наклон и поворот. Один буфер на все цели заклинания.
 */
import * as THREE from 'three'
import sculptures from './spell-sculptures.json'
import type { SpellMotif } from './spell-motifs'
import type { MotifAnchor } from './spell-showcase-motifs'
import { batch, clamp01, smoothstep, type resources } from './spell-showcase-kit'
import { radiance } from './spell-showcase-radiance'

type Shape = keyof typeof sculptures
type Layout = 'tower' | 'echo' | 'single' | 'circle' | 'wall' | 'field' | 'rain' | 'crown' | 'arc'
type Design = { shape: Shape; layout: Layout }
const designs = new Map<string, Design>()
function assign(shape: Shape, layout: Layout, ...ids: string[]) {
  for (const id of ids) designs.set(id, { shape, layout })
}

// Заклинание не сообщает конкретный вид призванного существа. Показываем
// краткий образ духа, а саму фигуру и её место даёт только сервер.
assign('steed', 'single', 'find-steed', 'phantom-steed', 'find-greater-steed')
assign('familiar', 'single', 'find-familiar', 'beast-bond', 'animal-friendship', 'beast-sense', 'speak-with-animals')
assign('familiar', 'circle', 'flock-of-familiars')
assign('paw', 'single', 'summon-beast', 'mordenkainen-s-faithful-hound', 'polymorph', 'dominate-beast')
assign('paw', 'circle', 'conjure-animals', 'locate-animals-or-plants')
assign('moth', 'single', 'giant-insect', 'summon-fey', 'animal-messenger')
assign('moth', 'circle', 'conjure-fey', 'conjure-woodland-beings', 'insect-plague', 'nathair-s-mischief')
assign('fiend', 'single', 'infernal-calling', 'summon-fiend', 'summon-greater-demon', 'cause-fear', 'phantasmal-killer')
assign('fiend', 'circle', 'summon-lesser-demons', 'fear')
assign('skull', 'single', 'speak-with-dead', 'animate-dead', 'summon-undead', 'spirit-of-death', 'false-life', 'feign-death')
assign('skull', 'circle', 'danse-macabre', 'create-undead', 'circle-of-death', 'spirit-shroud')
assign('mask', 'single', 'alter-self', 'disguise-self', 'seeming', 'silent-image', 'mislead', 'major-image', 'programmed-illusion', 'phantasmal-force')
assign('mask', 'echo', 'minor-illusion')
assign('mask', 'circle', 'mirror-image', 'enemies-abound')
assign('hand', 'single', 'bigby-s-hand', 'maximilian-s-earthen-grasp', 'shocking-grasp', 'chill-touch', 'inflict-wounds', 'vampiric-touch', 'telekinesis')

// Предметы и знаки. Отдельная постановка у венца на голове, у роя вокруг
// героя, у дождя сверху и у прокладывающейся по клеткам преграды.
assign('chalice', 'single', 'heroes-feast', 'purify-food-and-drink', 'create-food-and-water', 'ceremony')
assign('berry', 'circle', 'goodberry')
assign('key', 'single', 'knock', 'remove-curse', 'freedom-of-movement')
assign('lock', 'single', 'arcane-lock', 'gate-seal', 'forbiddance', 'mental-prison')
assign('tome', 'single', 'comprehend-languages', 'tongues', 'legend-lore', 'illusory-script', 'identify')
assign('card', 'circle', 'spray-of-cards', 'augury', 'divination')
assign('coin', 'single', 'jims-glowing-coin', 'distort-value')
assign('coin', 'circle', 'incite-greed')
assign('hourglass', 'single', 'slow', 'haste', 'contingency')
assign('compass', 'single', 'locate-object', 'locate-creature', 'find-the-path', 'find-traps', 'guidance')
assign('crown', 'crown', 'crown-of-madness', 'dominate-person', 'command', 'geas', 'compulsion', 'heroism', 'motivational-speech')
assign('aegis', 'single', 'shield', 'shield-of-faith', 'fizban-s-platinum-shield', 'death-ward', 'blade-ward', 'resistance')
assign('aegis', 'circle', 'mage-armor', 'protection-from-evil-and-good', 'fire-shield', 'protection-from-energy')
assign('blade', 'single', 'shadow-blade', 'flame-blade', 'magic-weapon', 'holy-weapon', 'elemental-weapon', 'booming-blade', 'green-flame-blade')
assign('blade', 'circle', 'cloud-of-daggers', 'sword-burst', 'steel-wind-strike')
assign('dart', 'rain', 'conjure-barrage', 'conjure-volley', 'hail-of-thorns')
assign('dart', 'circle', 'swift-quiver', 'flame-arrows', 'cordon-of-arrows', 'lightning-arrow')

// Стенам без размеченной области даём короткую дугу вокруг открытой
// точки. Заполнять соседние клетки домысленным контуром здесь нельзя.
assign('glacier', 'wall', 'wall-of-ice')
assign('briar', 'wall', 'wall-of-thorns')
assign('rays', 'wall', 'wall-of-light')
assign('sand', 'wall', 'wall-of-sand')
assign('current', 'wall', 'wind-wall')
assign('blade', 'wall', 'blade-barrier')
assign('masonry', 'arc', 'wall-of-stone')
assign('masonry', 'tower', 'galder-s-tower')
assign('rays', 'arc', 'wall-of-force')
assign('current', 'arc', 'wall-of-water')
assign('crag', 'field', 'bones-of-the-earth', 'erupting-earth', 'earth-tremor', 'move-earth', 'mold-earth', 'transmute-rock')
assign('tree', 'field', 'plant-growth', 'druid-grove', 'wrath-of-nature', 'commune-with-nature')
assign('tree', 'single', 'speak-with-plants', 'tree-stride', 'transport-via-plants', 'guardian-of-nature')
assign('tendril', 'field', 'arms-of-hadar', 'hunger-of-hadar', 'evard-s-black-tentacles', 'summon-aberration')
assign('briar', 'field', 'spike-growth', 'ensnaring-strike', 'grasping-vine')
assign('whirlwind', 'single', 'dust-devil', 'maelstrom', 'storm-sphere', 'investiture-of-wind', 'control-winds')
assign('snow', 'circle', 'frostbite', 'frost-fingers', 'rime-s-binding-ice', 'investiture-of-ice', 'armor-of-agathys')
assign('snow', 'rain', 'sleet-storm', 'snilloc-s-snowball-swarm')
assign('drop', 'rain', 'create-or-destroy-water', 'acid-splash', 'vitriolic-sphere')
assign('drop', 'circle', 'shape-water', 'water-breathing', 'protection-from-poison', 'watery-sphere')

export function sculptureFor(spellId: string) {
  return designs.get(spellId)
}

export function sculptureGeometry(shape: Shape, body: string) {
  const { vertices, indices } = sculptures[shape]
  const positions = new Float32Array(vertices.length / 4 * 3)
  const colors = new Float32Array(positions.length)
  const tint = new THREE.Color(body)
  const palette = [
    new THREE.Color('#102030'), tint.clone().multiplyScalar(.16), tint.clone().multiplyScalar(.62),
    tint.clone().lerp(new THREE.Color('#c2ffff'), .42), new THREE.Color('#ffe99c'), new THREE.Color('#fffbed'),
  ]
  for (let i = 0, j = 0; i < vertices.length; i += 4, j += 3) {
    positions[j] = vertices[i] / 1000
    positions[j + 1] = vertices[i + 1] / 1000
    positions[j + 2] = vertices[i + 2] / 1000
    palette[vertices[i + 3]].toArray(colors, j)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  return geometry
}

export function sculptureLayer(
  rig: Pick<ReturnType<typeof resources>, 'track' | 'material'> & { group: THREE.Group },
  design: Design, motif: SpellMotif, color: string, anchors: readonly MotifAnchor[], luminous: boolean,
) {
  const { shape, layout } = design
  const { keys } = sculptures[shape]
  const wall = layout === 'wall', arc = layout === 'arc'
  const bladeWall = wall && shape === 'blade'
  const count = wall ? (bladeWall ? 2 : 1) : layout === 'tower' ? 4 : arc || layout === 'echo' ? 3
    : layout === 'circle' || layout === 'field' || layout === 'rain' ? motif.count : 1
  const material = rig.material(new THREE.MeshBasicMaterial({
    transparent: true, vertexColors: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  }))
  const layer = batch(rig.group, rig.track(sculptureGeometry(shape, color)), material, anchors.length * count)
  const gleam = luminous ? radiance(rig.group, rig, anchors.length * count, color, wall ? .15 : .24) : null
  layer.mesh.name = 'spell:' + shape
  const position = new THREE.Vector3(), rotation = new THREE.Quaternion(), euler = new THREE.Euler()
  const frame = new Float32Array(6)
  const movement = motif.movement
  const direction = movement === 'gather' || movement === 'split' ? -1 : 1
  const ground = keys[1][1] === 0
  const reach = 1 + .045 * motif.power
  return (progress: number) => {
    material.opacity = (wall ? .34 : .62) * smoothstep(0, .13, progress) * (1 - smoothstep(.78, .97, progress))
    for (let target = 0; target < anchors.length; target++) {
      const { feet, width = 1, delay = 0, strength = 1, yaw = 0 } = anchors[target]
      const extent = Math.max(1, width * .8)
      for (let i = 0; i < count; i++) {
        const slot = target * count + i
        const lag = delay + (wall || arc ? 0 : .125 * i / count)
        const t = clamp01((progress - lag) / Math.max(.16, .97 - lag))
        if (t <= 0 || t >= 1) { layer.hide(slot); gleam?.hide(slot); continue }
        let k = 1
        while (k < keys.length - 1 && t > keys[k][0]) k++
        const a = keys[k - 1], b = keys[k]
        const mix = smoothstep(a[0], b[0], t)
        for (let j = 1; j < frame.length; j++) frame[j] = a[j] + mix * (b[j] - a[j])
        const rise = smoothstep(0, .36, t), settle = smoothstep(.61, 1, t)
        const angle = Math.PI * 2 * i / count + direction * (movement === 'orbit' ? 4.7 : 1.25) * t
        let lift = frame[1], size = reach * Math.min(1.46, extent)
        let pitch = frame[4], turn = frame[5], roll = 0
        let radius = 0, bearing = angle
        if (wall || arc) {
          size = wall ? 1 : .68
          bearing = (i - 1) * .96 + .46
          turn = wall ? yaw : bearing
          radius = arc ? .61 : 0
          if (bladeWall) {
            bearing = yaw + Math.PI * .5
            radius = (i - .5) * .48
            roll = i * Math.PI + t * 7
            pitch = 0
            lift = .86
          }
        } else if (layout === 'tower') {
          bearing = i * Math.PI / 2
          turn = bearing
          radius = .43 * rise
          size *= .84
          frame[3] *= 1 + .85 * rise
        } else if (layout === 'echo') {
          // Из маски расходятся два отражения и на миг складываются обратно.
          const side = i - 1
          const split = smoothstep(.08, .43, t) * (1 - smoothstep(.56, .86, t))
          bearing = Math.PI / 2
          radius = side * split * extent * .96
          turn += side * split * .57
          roll = -side * split * .28
          lift += .86 - Math.abs(side) * .32 * split
          size *= side ? .71 * split : .96
        } else if (layout === 'field') {
          size *= .84
          radius = extent * (.35 + .35 * rise) * (1 + .2 * Math.sin(i * 3.8))
          turn += angle
        } else if (layout === 'circle' || layout === 'rain') {
          size *= count > 4 ? .51 : .65
          radius = extent * (movement === 'gather' ? 1.1 - .63 * rise : .28 + .58 * rise + .25 * settle)
          lift += .23 * Math.sin(angle * 2)
          if (layout === 'rain') {
            lift = 2.45 - 2.16 * smoothstep(0, .68, t)
            if (shape === 'dart') roll = Math.PI + .23
          } else if (shape === 'blade' || shape === 'dart') {
            turn = angle
            pitch = movement === 'bloom' ? 1.23 : .45
            roll = -.62
          }
        } else if (!ground) {
          // Для разных жестов образ опускается, распахивается или поднимается.
          size *= .82
          lift += layout === 'crown' ? .48 : shape === 'hand' ? .53 : .79
          lift += movement === 'fall' ? .8 - 1.16 * rise : movement === 'rise' ? .75 * t : 0
          if (movement === 'gather') {
            lift += .81 * (1 - rise)
            pitch += .65 * (1 - rise)
          } else if (movement === 'surge') {
            lift += .63 * Math.sin(Math.PI * t)
            roll = -.58 * (1 - rise)
          } else if (movement === 'orbit') {
            radius = .43 * Math.sin(Math.PI * t)
            roll = .22 * Math.sin(angle)
          } else if (movement === 'bloom') {
            size *= .5 + .61 * rise
            pitch += .83 * (1 - rise)
          } else if (movement === 'split') {
            roll = .38 * Math.sin(Math.PI * 2 * t)
          }
          if (movement === 'pulse') size *= 1 + .14 * Math.sin(4 * Math.PI * t)
          if (shape === 'steed') radius = .34 * (1 - 2 * t)
          if (shape === 'hand') {
            bearing = 1.57 + .32 * rise
            radius = .64 * (1 - settle)
          }
          turn *= direction * (.7 + .075 * motif.count)
        }
        position.set(feet.x + Math.sin(bearing) * radius, feet.y + lift, feet.z + Math.cos(bearing) * radius)
        rotation.setFromEuler(euler.set(pitch, turn, roll, 'YXZ'))
        const w = size * frame[2]
        const h = size * frame[3] * (wall && !bladeWall ? 1.56 : 1)
        layer.place(slot, position, w, h, w, strength, rotation)
        if (ground) position.y += .48 * h
        gleam?.place(slot, position, w * .93, h, w * .85, strength * material.opacity, rotation)
      }
    }
    layer.commit()
    gleam?.commit()
  }
}
