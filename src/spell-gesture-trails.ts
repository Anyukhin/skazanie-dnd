import * as THREE from 'three'
import { batch, clamp01, smoothstep } from './spell-particles'
import type { MotifAnchor } from './spell-showcase-motifs'
import type { SpellMotif } from './spell-motifs'
import type { SpellEffectDetail } from './spell-effects'
import { revealedAt } from './tactical-map-client'
import type { TacticalMap } from './types'

// След жеста вокруг уже открытой цели. Число нитей — часть рисунка,
// а не число попаданий. Силуэт и исход по-прежнему задаёт основной слой.
type Gesture = 'bind' | 'bars' | 'scan' | 'thought' | 'compass' | 'pulse' | 'ascend' | 'suture'
  | 'slash' | 'cross' | 'flame' | 'quills' | 'echo' | 'veil' | 'fall' | 'lift' | 'gallop' | 'gust'
  | 'claw' | 'horn' | 'flutter' | 'grave' | 'drain' | 'root' | 'bloom' | 'thorn' | 'tide' | 'eddy'
  | 'ward' | 'shell' | 'wall' | 'seal' | 'rift' | 'crack' | 'rain' | 'sun' | 'sound' | 'weave'
  | 'crown' | 'spark' | 'frost' | 'mist' | 'fang' | 'spiral' | 'orbit' | 'forge' | 'shatter'

const gestures = new Map<string, Gesture>()
function register(gesture: Gesture, ids: string) {
  for (const id of ids.split(' ')) gestures.set(id, gesture)
}

// Подчинение, иллюзии и общение.
register('bind', 'hold-person ensnaring-strike earthbind geas planar-binding snare compelled-duel')
register('bars', 'hold-monster mental-prison soul-cage gate-seal')
register('thought', 'detect-thoughts message skywrite sending rary-s-telepathic-bond dream modify-memory suggestion mass-suggestion contact-other-plane')
register('echo', 'mirror-image blur minor-illusion major-image seeming mislead phantasmal-force hallucinatory-terrain programmed-illusion silent-image')
register('veil', 'invisibility greater-invisibility disguise-self pass-without-trace nondetection nystul-s-magic-aura shadow-of-moil gaseous-form')
register('crown', 'crown-of-madness command dominate-person dominate-beast charm-person charm-monster friends fast-friends enthrall incite-greed compulsion heroism motivational-speech')
register('sound', 'booming-blade thunderous-smite destructive-wave thunderclap dissonant-whispers vicious-mockery magic-mouth knock alarm thaumaturgy gift-of-gab tongues comprehend-languages')
register('spiral', 'confusion hypnotic-pattern synaptic-static tasha-s-hideous-laughter otto-s-irresistible-dance antagonize enemies-abound nathair-s-mischief mind-spike slow catnap')
// Зрение и поиск.
register('scan', 'detect-magic see-invisibility detect-poison-and-disease detect-evil-and-good true-seeing darkvision zone-of-truth identify scrying arcane-eye clairvoyance warp-sense')
register('compass', 'locate-animals-or-plants locate-creature locate-object find-the-path find-traps divination augury commune commune-with-nature guidance true-strike hunter-s-mark legend-lore')
// Жизнь, смерть, исцеление.
register('pulse', 'heal aura-of-vitality beacon-of-hope aid spare-the-dying false-life life-transference')
register('ascend', 'raise-dead revivify reincarnate aura-of-life prayer-of-healing mass-healing-word healing-spirit')
register('suture', 'mending lesser-restoration greater-restoration remove-curse purify-food-and-drink aura-of-purity mass-cure-wounds calm-emotions freedom-of-movement')
register('grave', 'animate-dead create-undead danse-macabre summon-undead spirit-of-death spirit-shroud feign-death gentle-repose death-ward speak-with-dead chill-touch')
register('drain', 'vampiric-touch inflict-wounds harm blight negative-energy-flood circle-of-death enervation ray-of-enfeeblement contagion eyebite bestow-curse blindness-deafness')
// Оружие, удары и физические превращения.
register('slash', 'green-flame-blade shadow-blade steel-wind-strike branding-smite staggering-smite wrathful-smite banishing-smite shillelagh flame-blade')
register('cross', 'sword-burst cloud-of-daggers blade-barrier blade-ward crusader-s-mantle divine-favor holy-weapon blinding-smite')
register('quills', 'hail-of-thorns swift-quiver cordon-of-arrows flame-arrows lightning-arrow spray-of-cards conjure-barrage')
register('forge', 'magic-weapon elemental-weapon heat-metal magic-stone animate-objects tiny-servant fabricate creation create-homunculus distort-value tenser-s-transformation stone-shape')
register('weave', 'illusory-script skill-empowerment enhance-ability ceremony rope-trick unseen-servant create-food-and-water heroes-feast awaken enlarge-reduce alter-self')
// Призыв.
register('claw', 'summon-beast conjure-animals guardian-of-nature primal-savagery mordenkainen-s-faithful-hound polymorph summon-draconic-spirit')
register('horn', 'summon-fiend infernal-calling summon-greater-demon summon-lesser-demons summon-shadowspawn phantasmal-killer cause-fear fear')
register('flutter', 'find-familiar flock-of-familiars animal-messenger beast-bond animal-friendship speak-with-animals beast-sense summon-fey conjure-fey conjure-woodland-beings giant-insect insect-plague')
register('fang', 'summon-aberration evard-s-black-tentacles arms-of-hadar hunger-of-hadar poison-spray ray-of-sickness')
register('gallop', 'find-steed find-greater-steed phantom-steed expeditious-retreat zephyr-strike ashardalon-s-stride kinetic-jaunt spider-climb water-walk')
// Стихии и природа.
register('root', 'plant-growth grasping-vine druid-grove barkskin speak-with-plants wrath-of-nature tree-stride transport-via-plants')
register('bloom', 'druidcraft goodberry wither-and-bloom sanctuary summon-celestial planar-ally tasha-s-otherworldly-guise')
register('thorn', 'spike-growth wall-of-thorns thorn-whip bones-of-the-earth')
register('flame', 'create-bonfire continual-flame produce-flame control-flames hellish-rebuke immolation searing-smite investiture-of-flame fire-shield aganazzar-s-scorcher dragon-s-breath')
register('tide', 'control-water tidal-wave wall-of-water shape-water create-or-destroy-water acid-splash vitriolic-sphere tasha-s-caustic-brew grease melf-s-acid-arrow')
register('eddy', 'maelstrom dust-devil storm-sphere control-winds warding-wind watery-sphere vortex-warp')
register('gust', 'gust gust-of-wind wind-wall wind-walk investiture-of-wind wall-of-sand')
register('frost', 'frostbite ray-of-frost frost-fingers armor-of-agathys rime-s-binding-ice otiluke-s-freezing-sphere wall-of-ice investiture-of-ice')
register('crack', 'earth-tremor erupting-earth mold-earth transmute-rock move-earth investiture-of-stone flesh-to-stone meld-into-stone stoneskin')
register('mist', 'fog-cloud stinking-cloud cloudkill water-breathing sickening-radiance')
register('rain', 'sleet-storm snilloc-s-snowball-swarm melf-s-minute-meteors conjure-volley')
register('sun', 'daylight dawn light word-of-radiance sunbeam wall-of-light color-spray')
register('spark', 'shocking-grasp chaos-bolt pyrotechnics chromatic-orb lightning-lure witch-bolt chain-lightning jims-magic-missile')
// Защита, перемещение и вызов предметов.
register('ward', 'shield-of-faith bless resistance protection-from-poison protection-from-energy protection-from-evil-and-good primordial-ward intellect-fortress fizban-s-platinum-shield absorb-elements warding-bond')
register('shell', 'otiluke-s-resilient-sphere leomund-s-tiny-hut globe-of-invulnerability antilife-shell air-bubble circle-of-power')
register('wall', 'wall-of-stone wall-of-force galder-s-tower mordenkainen-s-private-sanctum summon-construct')
register('seal', 'arcane-lock glyph-of-warding magic-circle hallow forbiddance guards-and-wards contingency teleportation-circle')
register('rift', 'blink dimension-door arcane-gate word-of-recall thunder-step far-step scatter passwall drawmij-s-instant-summons galder-s-speedy-courier')
register('fall', 'feather-fall')
register('lift', 'levitate fly telekinesis catapult bigby-s-hand maximilian-s-earthen-grasp tenser-s-floating-disk')
register('orbit', 'dancing-lights flaming-sphere summon-elemental conjure-elemental conjure-minor-elementals jims-glowing-coin')
register('shatter', 'disintegrate elemental-bane silvery-barbs raulothim-s-psychic-lance')

const tau = Math.PI * 2
const sin = Math.sin, cos = Math.cos

// Координата движущегося кончика. Предыдущие положения дают хвост без
// накопления истории — перемотка и повтор кадра дают тот же результат.
function tip(out: THREE.Vector3, kind: Gesture, i: number, n: number, t: number, twist: number) {
  const sign = i % 2 ? -1 : 1
  const side = i / (n - 1) - .5
  const phase = tau * i / n
  const arc = sin(Math.PI * t)
  const open = smoothstep(0, .55, t)
  let a = phase + .34, r = .82, h = .95
  switch (kind) {
    case 'bind': a += twist * t; r = 1.17 - .75 * open; h += side * 1.2 * (1 - .5 * open); break
    case 'bars': r = 1.05 - .36 * open; h = .08 + 2.15 * (sign > 0 ? t : 1 - t); break
    case 'scan': a += twist * t; r = .34 + .92 * arc; h = .16 + 1.58 * t; break
    case 'thought': a += sign * twist * t; r = .78 - .49 * t; h = 1.58 + .28 * sin(t * tau + phase); break
    case 'compass': a += .58 * open; r = 1.37 - 1.12 * t; h = .16 + .26 * arc; break
    case 'pulse': a += tau * t; r = .68 + .36 * Math.pow(sin(2 * tau * t), 6); h += .42 * side; break
    case 'ascend': a += 2.4 * t; r = .93 - .68 * t; h = .06 + 2.55 * t; break
    case 'suture': a += sign * twist * t; r = .97 - .61 * arc; h = .2 + 1.55 * t; break
    case 'slash': a += 3.8 * t; r = 1.18 - .48 * t; h = 1.86 - 1.7 * t; break
    case 'cross': a += sign * 2.7 * t; r = .98; h += sign * (t - .5) * 1.6; break
    case 'flame': a += .42 * sin(tau * t); r = .8 - .55 * t; h = .05 + t * (2.1 + .68 * side); break
    case 'quills': r = .22 + 1.06 * t; h = .2 + 1.38 * t; break
    case 'echo': return out.set(sign * (.4 + .86 * arc), .18 + 1.8 * t, side * 1.1 + .16 * sin(tau * t))
    case 'veil': a += 2 * t; r = .98 - .68 * t; h = 2.18 - 2 * t; break
    case 'fall': a += .7 * sin(tau * t); h = 2.38 - 2.28 * t; break
    case 'lift': a += twist * t; h = .09 + 2.23 * t; r = .65 + .27 * arc; break
    case 'gallop': return out.set(side * 1.46, .06 + .57 * arc, 1.19 - 2.38 * t)
    case 'gust': return out.set(1.3 - 2.6 * t, .97 + side * 1.45 + .22 * sin(tau * t), .64 * sign)
    case 'claw': return out.set(side * 1.28 + .36 * arc, 1.91 - 1.79 * t, .36 + .58 * arc)
    case 'horn': return out.set(sign * (.3 + .82 * arc), .64 + 1.55 * t, .3 * cos(tau * t) + side)
    case 'flutter': a += 4 * t; r = .58 + .52 * sin(Math.PI * t); h = .39 + 1.16 * t + .28 * sin(2 * tau * t + phase); break
    case 'grave': a -= 1.2 * t; r = .96 - .63 * t; h = .05 + 1.82 * t * t; break
    case 'drain': a -= twist * t; r = 1.3 - 1.18 * t; h = 1.64 - 1.53 * t; break
    case 'root': a += .16 * sin(10 * t); r = 1.26 - .91 * t; h = .06 + 1.62 * t ** 3; break
    case 'bloom': r = .15 + 1.05 * t; h = .16 + 1.38 * arc; break
    case 'thorn': r = .9 - .44 * t * t; h = .06 + (1.86 + .58 * side) * t; break
    case 'tide': a += 2.25 * t; r = .28 + 1.03 * t; h = .16 + .49 * arc + .18 * sin(t * tau); break
    case 'eddy': a -= twist * t; r = .38 + .85 * t; h = .09 + 1.42 * t; break
    case 'ward': a += .42 * t; r = .94 * arc; h = .09 + 1.92 * t; break
    case 'shell': a += twist * t; r = 1.16 * arc; h = 1.14 - 1.06 * cos(Math.PI * t); break
    case 'wall': return out.set(side * 2, .08 + 1.89 * t, .38 * sign)
    case 'seal': a += twist * t; r = .82 + .28 * cos(tau * 3 * t); h = .09; break
    case 'rift': return out.set(sign * .82 * arc, .11 + 2.12 * t, side * .56)
    case 'crack': a += .14 * sin(17 * t); r = .16 + 1.15 * t; h = .09; break
    case 'rain': r = .28 + i / n; h = 2.53 - 2.43 * t * t; break
    case 'sun': r = .24 + 1.16 * t; h = .84 + .74 * sign * t; break
    case 'sound': a += 2.83 * t; r = .36 + 1.02 * t; h = .96 + .24 * sin(3 * tau * t); break
    case 'weave': a += sign * twist * t; r = .81 + .16 * cos(2 * tau * t); h = .24 + 1.44 * t; break
    case 'crown': a += 3.14 * t; r = .72; h = 1.42 + .48 * Math.abs(sin(2 * tau * t)); break
    case 'spark': a += .17 * sin(23 * t); r = .31 + .76 * t; h = 1.68 - 1.5 * t; break
    case 'frost': a += .58 * open; r = .29 + .73 * t; h = 1.96 - 1.83 * t; break
    case 'mist': a += 3.6 * t; r = .57 + .57 * arc; h = .23 + .66 * t + .19 * sin(8 * t + phase); break
    case 'fang': a -= 1.38 * t; r = .36 + .69 * arc; h = 1.88 - 1.41 * t; break
    case 'spiral': a += twist * t; r = .27 + .65 * arc; h = 1.46 + .4 * cos(tau * t); break
    case 'orbit': a += twist * t; h += .61 * sin(a); break
    case 'forge': a += .34 * t; r = .28 + .81 * t; h = .69 + .98 * arc - .57 * t; break
    case 'shatter': r = .16 + 1.13 * t; h = .88 + side * 1.6 * t + .43 * arc; break
  }
  return out.set(sin(a) * r, h, cos(a) * r)
}

export function gestureTrails(
  id: string, motif: SpellMotif, anchors: readonly MotifAnchor[], map: TacticalMap,
  group: THREE.Group, rod: THREE.BufferGeometry, material: THREE.Material, detail: SpellEffectDetail,
) {
  const kind = gestures.get(id)
  if (!kind || !anchors.length || group.children.length >= 16) return
  const n = kind === 'horn' || kind === 'rift' ? 2 : Math.max(2, Math.min(7, motif.count))
  const steps = detail === 'full' ? 10 : detail === 'reduced' ? 6 : 4
  // Длинная стена и массовое заклинание используют один общий лимит.
  const limit = Math.min(anchors.length, Math.max(1, Math.floor(320 / (steps * n))))
  const layer = batch(group, rod, material, limit * n * steps)
  layer.mesh.name = 'gesture:' + kind
  const point = new THREE.Vector3(), previous = new THREE.Vector3()
  const twist = tau * (.74 + .055 * motif.count + .04 * motif.power)
  const width = .019 + .0018 * motif.power
  const span = kind === 'bars' || kind === 'wall' || kind === 'rift' ? .66
    : kind === 'rain' || kind === 'spark' || kind === 'forge' ? .24 : .4
  const reverse = motif.movement === 'gather' || motif.movement === 'fall'
  const stagger = motif.movement === 'split' || kind === 'rift' || kind === 'horn' ? 0
    : motif.movement === 'pulse' ? .23 : .12
  const scopes = Array.from({ length: limit }, (_, index) => {
    const anchor = anchors[Math.floor(index * anchors.length / limit)]
    const { feet, width = 1, yaw = 0 } = anchor
    // За туманом нельзя зажигать даже часть дуги. Один раз при создании
    // вписываем весь рисунок в доступный вокруг точки радиус.
    let radius = Math.max(1, Math.min(1.48, width * .8))
    for (let x = Math.floor(feet.x - 2.4); x <= Math.floor(feet.x + 2.4); x++) {
      for (let z = Math.floor(feet.z - 2.4); z <= Math.floor(feet.z + 2.4); z++) {
        if (revealedAt(map, x, z)) continue
        const edge = Math.hypot(Math.max(0, x - feet.x, feet.x - x - 1), Math.max(0, z - feet.z, feet.z - z - 1))
        radius = Math.min(radius, Math.max(0, edge - .05) / 1.6)
      }
    }
    return { ...anchor, radius, c: cos(yaw), s: sin(yaw) }
  })
  return (beat: number) => {
    layer.hideAll()
    if (beat <= 0 || beat >= 1) { layer.commit(); return }
    for (let k = 0; k < limit; k++) {
      const { feet, delay = 0, strength = 1, radius, c, s } = scopes[k]
      if (radius < .12) continue
      for (let i = 0; i < n; i++) {
        const start = delay + (.98 - delay) * stagger * i / n
        const age = clamp01((beat - start) / Math.max(.08, .98 - start))
        if (age <= 0 || age >= 1) continue
        const travel = motif.movement === 'surge' ? 1 - (1 - age) ** 2
          : motif.movement === 'fall' ? age ** 1.38 : age
        const head = travel * (1 + span)
        const alpha = (.82 - .045 * (n - 2)) * smoothstep(0, .13, age) * (1 - smoothstep(.7, 1, age)) * strength
        for (let j = 0; j <= steps; j++) {
          const u = j / steps
          tip(point, kind, i, n, clamp01(head - u * span), twist)
          const x = point.x * (reverse ? -1 : 1)
          point.set(feet.x + radius * (c * x + s * point.z), feet.y + point.y, feet.z + radius * (c * point.z - s * x))
          if (j) layer.stretch((k * n + i) * steps + j - 1, previous, point, width * (1.3 - u), alpha * (1 - .85 * u))
          previous.copy(point)
        }
      }
    }
    layer.commit()
  }
}
