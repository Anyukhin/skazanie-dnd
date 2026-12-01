import assert from 'node:assert/strict'
import test from 'node:test'
import overrides from '../data/dndsu-spell-mechanics-overrides.json' with { type: 'json' }
import labSpells from '../src/graphics-lab-spells.json' with { type: 'json' }
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ astohanSpellLook, astohanSpellLookFrame }, { spellVisualAudit }] } = await compileClientModules([
  'src/astohan-spell-design.ts',
  'src/spell-effects.ts',
], { args: ['--resolveJsonModule'] })

const audit = spellVisualAudit()
const curated = {
  'magic-missile': 'three-darts',
  'fire-bolt': 'ember-comet',
  'sacred-flame': 'descending-candle',
  'guiding-bolt': 'eight-ray-star',
  'healing-word': 'voice-ripples',
  'cure-wounds': 'closing-stitches',
  bless: 'three-point-diadem',
  bane: 'sinking-trident',
  shield: 'ward-buckler',
  'mage-armor': 'arcane-cuirass',
  thunderwave: 'pressure-front',
  'burning-hands': 'flame-fan',
  sleep: 'drowsing-crescent',
  web: 'radial-web',
  'hold-person': 'closing-shackles',
  'spiritual-weapon': 'floating-mace',
  'spirit-guardians': 'sentinel-wings',
  'lightning-bolt': 'forked-discharge',
  fireball: 'cinder-sun',
  counterspell: 'severed-rune',
  haste: 'triple-speed-chevron',
  'misty-step': 'mist-gates',
  'eldritch-blast': 'splintered-meteor',
  hex: 'inverted-eye',
  'hunter-s-mark': 'split-antlers',
  entangle: 'thorn-vines',
  moonbeam: 'moon-columns',
  'faerie-fire': 'wing-sparks',
  'scorching-ray': 'three-hot-slashes',
  shatter: 'broken-glass-rosette',
  'cone-of-cold': 'glacial-fan',
  'wall-of-fire': 'flame-parapet',
  'ice-storm': 'hailstone-shower',
  banishment: 'pinched-rift',
  invisibility: 'dissolving-veil',
  darkness: 'eclipsed-disc',
  revivify: 'returning-heartbeat',
  'flame-strike': 'crowned-fire-column',
  'call-lightning': 'storm-canopy',
  silence: 'muted-waves',
}

const families = [...new Set(audit.map(({ family }) => family))]
const familyLooks = families.map((family) => astohanSpellLook('unlisted-spell', family))
const curatedLooks = Object.keys(curated).map((id) => astohanSpellLook(id, 'school'))

function geometry(strokes) {
  const points = strokes.flatMap((stroke) => stroke.points)
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  const extent = Math.max(Math.max(...xs) - left, Math.max(...ys) - top)
  assert.ok(extent > 0, 'рисунок должен содержать непустые штрихи')
  return strokes.map(({ points, closed }) => [Boolean(closed),
    points.map(([x, y]) => [+((x - left) / extent).toFixed(3), +((y - top) / extent).toFixed(3)]),
  ])
}

function movement(look) {
  return [.2, .4, .6, .8].map((progress) => {
    const { scale, rotation, rise } = astohanSpellLookFrame(look, progress, 'full')
    return [scale, rotation, rise].map((value) => +value.toFixed(3))
  })
}

function assertDistinct(looks, signature) {
  const seen = new Map()
  for (const look of looks) {
    const shape = JSON.stringify(signature(look))
    assert.equal(seen.has(shape), false, `${look.key} повторяет ${seen.get(shape)}`)
    seen.set(shape, look.key)
  }
}

test('ровно 40 заклинаний со стенда имеют авторские рисунки и исполняемую механику', () => {
  assert.equal(labSpells.length, 40)
  assert.deepEqual([...labSpells].sort(), Object.keys(curated).sort())

  const authored = {}
  for (const { id, family, mechanicsSupport } of audit) {
    const { key } = astohanSpellLook(id, family)
    if (key.startsWith('family-')) continue
    assert.ok(Object.hasOwn(overrides.spells, id), id)
    assert.ok(['verified', 'partial'].includes(mechanicsSupport), `${id}: ${mechanicsSupport}`)
    authored[id] = key
  }
  assert.deepEqual(authored, curated)
  assert.equal(astohanSpellLook(' FIREBALL ', 'fire').key, 'cinder-sun')
  assertDistinct(curatedLooks, ({ strokes }) => geometry(strokes.slice(0, 2)))
  assertDistinct(curatedLooks, ({ residue }) => geometry(residue))
  assertDistinct(curatedLooks, movement)
})

test('все 33 семейства каталога различимы без цвета даже по первым двум штрихам', () => {
  assert.equal(familyLooks.length, 33)
  assertDistinct(familyLooks, ({ key }) => key)
  assertDistinct(familyLooks, ({ strokes }) => geometry(strokes.slice(0, 2)))

  for (const { id, family } of audit) {
    if (Object.hasOwn(curated, id)) continue
    assert.equal(astohanSpellLook(id, family), astohanSpellLook('unlisted-spell', family), id)
  }
})

test('все 324 канала имеют роль, различимую по рисунку в минимальном качестве', () => {
  const examples = {
    touch: 'shocking-grasp',
    blessing: 'blade-ward',
    curse: 'vicious-mockery',
    summon: 'find-familiar',
    travel: 'jump',
    divination: 'detect-magic',
    focus: 'mage-hand',
  }
  for (const [role, id] of Object.entries(examples)) {
    const entry = audit.find((spell) => spell.id === id)
    assert.equal(entry?.kind, 'channel', id)
    assert.equal(astohanSpellLook(id, entry.family, 'cast').channel, role, id)
  }
  assert.equal(astohanSpellLook('unlisted-spell', 'utility', 'teleport').channel, 'travel')

  const channels = audit.filter(({ kind }) => kind === 'channel')
  assert.equal(channels.length, 324)
  for (const { id, family } of channels) {
    const look = astohanSpellLook(id, family, 'cast')
    const base = astohanSpellLook(id, family)
    assert.ok(Object.hasOwn(examples, look.channel), id)
    assert.equal(look.strokes[0], base.strokes[0], id)
    if (Object.hasOwn(curated, id)) assert.equal(look.key, base.key, id)
  }

  const roles = Object.keys(examples).map((role) => astohanSpellLook('unlisted-spell', 'utility', role))
  assertDistinct(roles, ({ strokes }) => geometry(strokes.slice(0, 2)))
  assertDistinct(roles, movement)
})

test('детализация ограничивает движение, уменьшенное движение оставляет неподвижный знак', () => {
  const tiers = ['full', 'reduced', 'minimal']
  for (const look of [...curatedLooks, ...familyLooks]) {
    for (const tier of tiers) {
      const first = astohanSpellLookFrame(look, 0, tier)
      const last = astohanSpellLookFrame(look, 1, tier)
      assert.deepEqual(astohanSpellLookFrame(look, -4, tier), first, look.key)
      assert.deepEqual(astohanSpellLookFrame(look, Number.NaN, tier), first, look.key)
      assert.deepEqual(astohanSpellLookFrame(look, 4, tier), last, look.key)
      assert.deepEqual([first.opacity, first.residueOpacity, last.opacity, last.residueOpacity], [0, 0, 0, 0], look.key)
      assert.ok(astohanSpellLookFrame(look, look.peak, tier).opacity > .7, look.key)
      assert.ok(astohanSpellLookFrame(look, .82, tier).residueOpacity > .4, look.key)
    }
    for (const phase of [0, .17, look.peak, .66, .82, 1]) {
      const [full, reduced, minimal] = tiers.map((tier) => astohanSpellLookFrame(look, phase, tier))
      const still = astohanSpellLookFrame(look, phase, 'minimal', true)
      assert.ok(still.scale === 1 && still.rotation === 0 && still.rise === 0, look.key)
      for (const frame of [full, reduced, minimal, still]) {
        assert.ok(frame.scale >= .35 && frame.scale <= 1.45, look.key)
        assert.ok(Math.abs(frame.rotation) <= 1 && Math.abs(frame.rise) <= .5, look.key)
        assert.ok(frame.opacity >= 0 && frame.opacity <= 1, look.key)
        assert.ok(frame.residueOpacity >= 0 && frame.residueOpacity <= 1, look.key)
      }
      for (const [field, neutral] of [['scale', 1], ['rotation', 0], ['rise', 0]]) {
        const [large, medium, small] = [full, reduced, minimal].map((frame) => Math.abs(frame[field] - neutral))
        assert.ok(large >= medium && medium >= small, `${look.key}: ${field}`)
      }
    }
  }
})
