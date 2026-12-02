import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Group } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [models, figures] } = await compileClientModules(['src/actor-models.ts', 'src/astohan-hero-figures.ts'])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url), 'utf8'))

const expected = {
  fighter: 'hero-male', paladin: 'hero-male', barbarian: 'hero-male', monk: 'hero-male',
  wizard: 'mage-male', sorcerer: 'mage-male', warlock: 'mage-male', cleric: 'mage-male',
  druid: 'mage-male', bard: 'mage-male', rogue: 'ranger-male', ranger: 'ranger-male',
}

test('все двенадцать классов получают class-specific фигуру Асстохана', () => {
  for (const [classKey, modelKey] of Object.entries(expected)) {
    const entry = models.resolveModelProfile({ id: `hero-${classKey}`, label: classKey, kind: 'hero', archetype: classKey }, manifest)
    assert.equal(entry.key, modelKey, classKey)
    assert.ok(entry.url, `${classKey}: модель должна быть GLB`)
  }
})

test('серверная внешность, ручной выбор и старые входы не ломаются', () => {
  assert.equal(models.resolveModelProfile({ id: 'manual', label: 'Воин', kind: 'hero', archetype: 'fighter', modelKey: 'mage-male' }, manifest).key, 'mage-male')
  assert.equal(models.resolveModelProfile({ id: 'cleric-warrior', label: 'Жрец', kind: 'hero', archetype: 'cleric', appearance: { version: 2, profile: 'warrior', equipment: 'sword', loadout: {} } }, manifest).key, 'hero-male')
  assert.equal(models.resolveModelProfile({ id: 'legacy', label: 'Ильва', kind: 'hero', archetype: 'cleric' }, manifest).key, 'mage-male')
  assert.equal(models.resolveModelProfile({ id: 'enemy', label: 'Гоблин', kind: 'enemy', archetype: 'goblin' }, manifest).profile, 'goblin')
})

test('маленький заклинатель не получает выведенную из роста гендерную модель', () => {
  const cleric = { id: 'cleric', label: 'Жрец', kind: 'hero', archetype: 'cleric' }
  const appearance = { version: 2, profile: 'mage', equipment: 'unarmed', loadout: {} }
  const keyFor = (fields) => models.resolveModelProfile({ ...cleric, ...fields }, manifest).key
  assert.equal(keyFor({ species: 'Легконогий полурослик' }), 'mage-male')
  assert.equal(keyFor({ species: 'forest-gnome', appearance }), 'mage-male')
  assert.equal(keyFor({ appearance: { ...appearance, stature: 'small' } }), 'mage-male')
  assert.equal(keyFor({ species: 'Полурослик', appearance: { ...appearance, stature: 'medium' } }), 'mage-male')
  assert.equal(keyFor({ species: 'Полурослик', appearance: { ...appearance, profile: 'warrior' } }), 'hero-male')
  assert.equal(keyFor({ species: 'Полурослик', modelKey: 'mage-male' }), 'mage-male')
  assert.equal(keyFor({ species: 'Полурослик', modelKey: 'wolf' }), 'wolf')
  assert.equal(keyFor({ label: 'Жрица-полурослик', species: 'Человек' }), 'mage-male')
  const reducedManifest = { ...manifest, models: manifest.models.filter((entry) => entry.key !== 'mage-female') }
  assert.equal(models.resolveModelProfile({ ...cleric, species: 'Гном' }, reducedManifest).key, 'mage-male')
})

test('рост на доске и в примерке учитывает размер ровно один раз, дварф шире костями', () => {
  const fighter = { id: 'fighter', label: 'Воин', kind: 'hero', archetype: 'fighter' }
  const appearance = { version: 2, profile: 'warrior', equipment: 'unarmed', loadout: {} }
  const entry = models.resolveModelProfile(fighter, manifest)
  const small = { ...fighter, species: 'Скальный гном', appearance: { ...appearance, stature: 'small' } }
  assert.equal(models.actorFigureHeight(small, entry, 1), entry.height * .65)
  assert.equal(models.actorFigureHeight(small, entry, 1, 1.4), 1.4 * .65)
  assert.equal(models.actorFigureHeight({ ...small, appearance }, entry, 1), entry.height * .65)
  assert.equal(models.actorFigureHeight({ ...small, appearance: { ...appearance, stature: 'medium' } }, entry, 1), entry.height)
  assert.equal(models.actorFigureHeight(small, entry, 2), entry.height * 1.7)
  const human = models.createProceduralActorModel({ ...fighter, species: 'Человек' }, manifest)
  const dwarf = models.createProceduralActorModel({ ...fighter, species: 'Горный дварф' }, manifest)
  const manual = models.createProceduralActorModel({ ...fighter, species: 'Горный дварф', modelKey: entry.key }, manifest)
  try {
    assert.equal(dwarf.modelKey, human.modelKey)
    assert.equal(dwarf.scale.x, dwarf.scale.y)
    assert.equal(dwarf.scale.z, dwarf.scale.y)
    assert.ok(dwarf.getObjectByName('rig-torso')?.scale.x > 1)
    assert.ok(dwarf.getObjectByName('rig-rightArm')?.position.x > human.getObjectByName('rig-rightArm')?.position.x)
    assert.equal(dwarf.getObjectByName('rig-rightArm')?.scale.x, 1)
    assert.equal(human.scale.x, human.scale.y)
    assert.equal(manual.scale.x, manual.scale.y)
  } finally {
    for (const model of [human, dwarf, manual]) model.dispose()
  }
})

test('автоматический дварф в Quaternius GLB расширяет кости, а не корень и оружие', async () => {
  const previousSelf = globalThis.self
  const previousCreateImageBitmap = globalThis.createImageBitmap
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  const entry = manifest.models.find((item) => item.key === 'hero-male')
  const bytes = readFileSync(new URL('../public' + entry.url, import.meta.url))
  const make = (species) => models.createActorModel({ id: species, label: 'Воин', kind: 'hero', archetype: 'fighter', species }, {
    manifest,
    loader: new GLTFLoader(),
    fetcher: async () => new Response(bytes, { status: 200 }),
  })
  const human = await make('Человек')
  const dwarf = await make('Горный дварф')
  try {
    assert.equal(human.source, 'glb')
    assert.equal(dwarf.source, 'glb')
    assert.equal(dwarf.scale.x, dwarf.scale.y)
    assert.equal(dwarf.scale.z, dwarf.scale.y)
    assert.ok(dwarf.getObjectByName('spine_03')?.scale.x > 1)
    assert.ok(Math.abs((dwarf.getObjectByName('upperarm_r')?.position.x ?? 0))
      > Math.abs(human.getObjectByName('upperarm_r')?.position.x ?? 0))
    assert.ok(Math.abs((dwarf.getObjectByName('upperarm_r')?.scale.x ?? 1) - 1) < 1e-4)
    const shoulder = Math.abs(dwarf.getObjectByName('upperarm_r')?.position.x ?? 0)
    for (const pose of ['idle', 'attack', 'ranged-attack', 'hit', 'death']) {
      dwarf.setPose(pose, pose === 'death' ? 1 : 0)
      assert.ok(Math.abs(Math.abs(dwarf.getObjectByName('upperarm_r')?.position.x ?? 0) - shoulder) < 1e-4, pose)
    }
  } finally {
    human.dispose()
    dwarf.dispose()
    if (previousSelf === undefined) delete globalThis.self; else globalThis.self = previousSelf
    if (previousCreateImageBitmap === undefined) delete globalThis.createImageBitmap
    else globalThis.createImageBitmap = previousCreateImageBitmap
  }
})

test('class-specific детали героя не попадают в выбор целей', () => {
  for (const [classKey, detailName] of [['cleric', 'cleric-medallion'], ['druid', 'druid-leaf-focus'], ['bard', 'bard-lute-body'], ['monk', 'monk-sash'], ['warlock', 'warlock-arcane-orb'], ['fighter', 'fighter-shoulder'], ['wizard', 'wizard-spellbook'], ['rogue', 'rogue-scarf'], ['ranger', 'ranger-feather']]) {
    const root = new Group()
    figures.decorateAstohanHeroFigure(root, { kind: 'hero', archetype: classKey })
    const details = []
    root.traverse((object) => { if (object.name === detailName || object.name.startsWith(detailName + '-')) details.push(object) })
    assert.ok(details.length, classKey)
    assert.ok(details.every((object) => object.userData.board3dPickable === false), classKey)
  }
  const npc = new Group()
  assert.equal(figures.decorateAstohanHeroFigure(npc, { kind: 'enemy', archetype: 'cleric' }), null)
  assert.equal(npc.children.length, 0)
})

test('публичный loadout переживает обновление фигурки и не убирает class-specific деталь', () => {
  const hero = models.createProceduralActorModel({
    id: 'bard-1', label: 'Бард', kind: 'hero', archetype: 'bard',
    appearance: { version: 2, profile: 'mage', equipment: 'staff', loadout: {} },
  }, manifest)
  try {
    assert.equal(hero.modelKey, 'mage-male')
    assert.ok(hero.getObjectByName('astohan-hero-detail:bard'))
    hero.setAppearance({
      version: 2, profile: 'mage', equipment: 'dagger',
      loadout: { main_hand: { model_key: 'dagger' } },
    })
    assert.equal(hero.appearance?.equipment, 'dagger')
    assert.equal(hero.appearance?.version, 2)
    assert.deepEqual(hero.appearance?.loadout, { main_hand: { model_key: 'dagger' } })
    assert.ok(hero.getObjectByName('astohan-hero-detail:bard'))
  } finally {
    hero.dispose()
  }
})

test('деталь барда действительно прикреплена к кости реального Quaternius GLB', async () => {
  const entry = manifest.models.find((item) => item.key === 'mage-male')
  const bytes = readFileSync(new URL('../public' + entry.url, import.meta.url))
  const previousSelf = globalThis.self
  const previousCreateImageBitmap = globalThis.createImageBitmap
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  const actor = await models.createActorModel({
    id: 'bard-glb', label: 'Бард', kind: 'hero', archetype: 'bard',
    appearance: { version: 2, profile: 'mage', equipment: 'unknown', loadout: {} },
  }, {
    manifest,
    loader: new GLTFLoader(),
    fetcher: async () => new Response(bytes, { status: 200 }),
    height: 1.3,
  })
  try {
    const detail = actor.getObjectByName('astohan-hero-detail:bard')
    assert.ok(detail)
    assert.match(detail.parent?.name ?? '', /spine_0[23]/u)
    assert.ok(detail.getObjectByName('bard-lute-body'))
    assert.ok(detail.getObjectByName('bard-lute-body').position.z < 0, 'лютня крепится за спиной')
    assert.ok(detail.getObjectByName('bard-lute-rosette'))
    assert.ok(detail.getObjectByName('bard-lute-pegs'))
    actor.setAppearance({ version: 2, profile: 'mage', equipment: 'dagger', loadout: { main_hand: { model_key: 'dagger' } } })
    assert.equal(actor.appearance?.equipment, 'dagger')
    assert.ok(actor.getObjectByName('bard-lute-body'))
  } finally {
    actor.dispose()
    if (previousSelf === undefined) delete globalThis.self; else globalThis.self = previousSelf
    if (previousCreateImageBitmap === undefined) delete globalThis.createImageBitmap; else globalThis.createImageBitmap = previousCreateImageBitmap
  }
})
