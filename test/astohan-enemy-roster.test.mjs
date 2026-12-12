import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {Box3,Vector3} from 'three'
import {compileClientModules} from './kit/client-ts.mjs'
import {classicMonstersForTheme} from '../server/encounter-assembler.mjs'
import {actorAppearanceFor} from '../server/actor-appearance.mjs'

const {modules:[models,figures]} = await compileClientModules(['src/actor-models.ts','src/astohan-enemy-figures.ts'])
const manifest=JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json',import.meta.url)))
const rights = JSON.parse(readFileSync(new URL('../data/asset-rights.json', import.meta.url)))
const rustAppearanceFixture = JSON.parse(readFileSync(new URL('../rust/crates/sk-scene-base/fixtures/equipment-appearance.json', import.meta.url)))
const scenario=JSON.parse(readFileSync(new URL('../data/campaign-scenarios-v1.json',import.meta.url))).scenarios.find(s=>s.id==='astohan-dragon-hunt')
const themes=new Set(scenario.locations.flatMap(l=>l.encounter?[l.encounter.theme]:[]))
themes.add(scenario.attention.finale.ready_ambush.theme)
const records=new Map([...themes].flatMap(theme=>classicMonstersForTheme(theme).map(m=>[m.id,m])))

test('каждый вид из встреч Асстохана и финальной засады имеет исполнимую модель', async () => {
  assert.equal(records.size,53)
  for(const monster of records.values()) {
    const slug=monster.id.split(':').at(-1)
    const input={kind:'enemy',id:'opaque',label:monster.name_ru+' 1',archetype:monster.creature_type,
      appearance:actorAppearanceFor('enemy',{name:monster.name_ru,creature_type:monster.creature_type,size:monster.size})}
    assert.equal(figures.campaignEnemySlug(input),slug)
    const entry=models.resolveModelProfile(input,manifest)
    if(entry.url){
      assert.ok(manifest.models.some(m=>m.key===entry.key && m.url===entry.url)
        || (entry.key === 'astohan-red-dragon' && rights.assets.some(([file]) => '/assets/' + file === entry.url)), slug)
      continue
    }
    assert.equal(entry.key,'astohan-figure-'+slug)
    const model=await models.createActorModel(input,{manifest})
    try {
      assert.equal(model.source,'procedural')
      const body=model.getObjectByName('actor-motion')
      assert.ok(body?.children.length && !model.getObjectByName('procedural-body'),slug)
      const pivots = []
      model.traverse(node => { if (node.isGroup && node.name.startsWith('rig-')) pivots.push(node) })
      assert.ok(pivots.length >= 2, `${slug}: суставы`)
      const rotations = () => pivots.map(node => node.quaternion.toArray())
      for(const pose of ['idle','walk','attack','hit','death','cast']) {
        model.setPose(pose,0)
        const start = rotations()
        model.setPose(pose,.35)
        assert.notDeepEqual(rotations(),start,`${slug}: суставы в позе ${pose}`)
        const size=new Box3().setFromObject(model,true).getSize(new Vector3())
        assert.ok(size.toArray().every(v=>Number.isFinite(v)&&v>.01),slug+'/'+pose)
      }
      model.setPose('attack', .42)
      const attack = rotations()
      model.setPose('death', 1)
      const floor = new Box3().setFromObject(model, true).min.y
      assert.ok(Math.abs(floor) < .02, `${slug}: высота упавшей фигуры ${floor}`)
      model.setPose('attack', .42)
      assert.deepEqual(rotations(), attack, `${slug}: воспроизводимый кадр`)
      model.setPose('idle', .42)
      const fixed = rotations()
      model.update(.2)
      assert.deepEqual(rotations(), fixed, `${slug}: фиксированный кадр стойки`)
      model.setPose('idle')
      const standing = rotations()
      model.update(.2)
      assert.notDeepEqual(rotations(), standing, `${slug}: живая стойка`)
    } finally {model.dispose()}
  }
})

test('варианты SRD выбираются по открытой подписи и типу', () => {
  assert.equal(figures.campaignEnemySlug({ kind:'enemy', label:'Гнолл-воин 2', archetype:'fiend' }), 'gnoll-warrior')
  assert.equal(figures.campaignEnemySlug({ kind:'enemy', label:'Гоблин-воин', archetype:'humanoid' }), 'goblin-warrior')
  assert.equal(figures.campaignEnemySlug({ kind:'enemy', label:'Гнолл', archetype:'humanoid' }), 'gnoll')
  assert.equal(figures.campaignEnemySlug({ kind:'enemy', label:'Гоблин', archetype:'humanoid' }), 'goblin')
  assert.equal(figures.campaignEnemySlug({ kind:'enemy', label:'Гнолл-воин', archetype:'celestial' }), null)
  assert.equal(figures.campaignEnemySlug({ kind:'enemy', label:'Существо', archetype:'humanoid' }), null)
})

test('размер из проекции не масштабирует уже уменьшенные фигурки дважды', () => {
  for (const slug of ['giant-rat', 'spider', 'jackal', 'awakened-shrub', 'crawling-claw', 'flameskull']) {
    const monster = [...records.values()].find(item => item.id.endsWith(':' + slug))
    const appearance = actorAppearanceFor('enemy', { name: monster.name_ru, creature_type: monster.creature_type, size: monster.size })
    const entry = models.resolveModelProfile({ id:'visible', label:monster.name_ru, kind:'enemy', archetype:monster.creature_type, appearance }, manifest)
    assert.equal(entry.nativeStature, monster.size, slug)
    assert.equal(models.figureHeightFor(entry.height, entry.profile, 1, appearance.stature, entry.nativeStature), entry.height, slug)
  }
})

test('позы проверяют конечности отдельно: удар вперёд, ноги в противофазе, смерть у пола', () => {
  const model = models.createProceduralActorModel({
    id: 'limb-contract',
    label: 'Проверочный враг',
    kind: 'enemy',
    modelKey: 'warrior',
    appearance: { version: 2, profile: 'warrior', equipment: 'sword', loadout: {} },
  }, manifest)
  try {
    const hand = model.getObjectByName('right-hand')
    const leftLeg = model.getObjectByName('rig-leftLeg')
    const rightLeg = model.getObjectByName('rig-rightLeg')
    const torso = model.getObjectByName('rig-torso')
    assert.ok(hand && leftLeg && rightLeg && torso, 'процедурный риг должен объявить конечности и корпус')
    const world = (object) => object.getWorldPosition(new Vector3())
    model.setPose('idle', 0)
    model.update(0)
    const idleHand = world(hand).clone()
    model.setPose('attack', .5)
    model.update(0)
    assert.ok(world(hand).z - idleHand.z > .025, 'конец оружейной руки должен уйти вперёд по +Z')

    model.setPose('walk', .25)
    model.update(0)
    assert.ok(Math.abs(world(leftLeg).x - world(rightLeg).x) > .05, 'ноги должны оставаться раздельными по ширине')
    assert.ok(leftLeg.rotation.x * rightLeg.rotation.x < 0, 'ноги в ходьбе идут в противофазе')

    model.setPose('death', 1)
    model.update(0)
    const bounds = new Box3().setFromObject(model)
    assert.ok(bounds.min.y < .02, 'смерть должна опустить корпус к полу')
    assert.ok(world(torso).y < 1, 'корпус мёртвой фигуры ниже стойки')
  } finally {
    model.dispose()
  }
})

test('рост фигуры сверяется с публичной Rust-проекцией, а не с замороженным JS-сервером', () => {
  const cases = rustAppearanceFixture.appearances
    .filter(({ kind, stature }) => kind === 'enemy' && stature)
    .slice(0, 16)
  assert.ok(cases.length >= 8)
  for (const entry of cases) {
    const actor = entry.actor
    const input = {
      id: 'rust-projection-fixture',
      label: actor.name ?? actor.role ?? 'Неизвестный враг',
      kind: 'enemy',
      archetype: actor.creature_type,
      appearance: entry.appearance,
    }
    const selected = models.resolveModelProfile(input, manifest)
    const height = models.figureHeightFor(selected.height ?? 1, selected.profile, 1, entry.stature, selected.nativeStature)
    assert.equal(entry.appearance.stature ?? entry.stature, entry.stature, `${input.label}: fixture projection`)
    assert.ok(Number.isFinite(height) && height > 0, `${input.label}: finite projected height`)
    assert.equal(models.figureHeightFor(selected.height ?? 1, selected.profile, 1, entry.stature, selected.nativeStature), height,
      `${input.label}: same public stature must be deterministic`)
  }
})
