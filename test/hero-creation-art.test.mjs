import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ CreationArt, heroChoiceHint }, { previewInput }, { HeroPreview }] } =
  await compileClientModules(['src/character-creation/art.tsx', 'src/character-creation/hero-scene.ts',
    'src/character-creation/HeroPreview.tsx'], { args: ['--resolveJsonModule'] })

const data = (file) => JSON.parse(readFileSync(new URL(`../data/${file}.json`, import.meta.url)))
const phb = data('backgrounds-dnd-5e-2014')
const srd = data('backgrounds-srd-5-2-1')
const origins = data('character-creation-dnd-5e-2014')
const equipment = data('starter-equipment-dnd-5e-2014')
const markup = (kind, id, label = '') => renderToStaticMarkup(createElement(CreationArt, { kind, id, label }))

function verifyImage(kind, id, label) {
  const html = markup(kind, id, label)
  assert.match(html, /aria-hidden="true"/u)
  const sources = [...html.matchAll(/src="([^"]+)"/gu)].map((match) => match[1])
  for (const src of sources) {
    assert.match(src, /^\/assets\/(?:items|ui)\//u)
    assert.ok(existsSync(`public${src}`), `${kind} ${id} → ${src}`)
  }
  if (!sources.length) {
    assert.match(html, /<svg/u, id)
    assert.notEqual(html, markup('language', 'common'), `Нужна своя иллюстрация для ${id}`)
  }
  return html
}

test('обе редакции — своя иллюстрация для каждой предыстории, характеристики и навыка', () => {
  const backgrounds = [...new Set([...phb.backgrounds, ...srd.backgrounds].map(({ id }) => id))]
  for (const [kind, ids] of [
    ['background', [...backgrounds, 'custom']],
    ['skill', origins.choice_catalogs.skills.map((entry) => entry.id)],
    ['ability', ['str', 'dex', 'con', 'int', 'wis', 'cha']],
  ]) {
    assert.equal(new Set(ids.map((id) => verifyImage(kind, id))).size, ids.length)
  }
})

test('ремёсла дварфа, инструменты артиста, прочие владения и языки имеют разные рисунки и пояснения', () => {
  const tools = [...Object.values(phb.toolChoiceGroups).flat().map(({ id }) => id),
    'disguise_kit', 'forgery_kit', 'herbalism_kit', 'navigators_tools', 'poisoners_kit', 'thieves_tools', 'vehicles_land', 'vehicles_water']
  for (const { id } of origins.choice_catalogs.dwarf_tools) assert.ok(tools.includes(id))
  for (const [kind, ids] of [['tool', tools], ['language', phb.languageOptions.map(({ id }) => id)]]) {
    const images = ids.map((id) => verifyImage(kind, id))
    assert.equal(new Set(images).size, ids.length)
    const hints = ids.map((id) => heroChoiceHint(kind, id))
    assert.ok(hints.every(Boolean))
    assert.equal(new Set(hints).size, ids.length)
  }
})

test('снаряжение — фиксированные варианты и динамические пары из каталога', () => {
  for (const profile of [...equipment.classes, ...equipment.complete_backgrounds]) {
    for (const { options } of profile.choice_groups ?? []) {
      for (const { id, label } of options) {
        verifyImage('equipment', id, label)
        assert.ok(heroChoiceHint('equipment', id, label), id)
      }
    }
  }
  assert.equal(markup('equipment', 'martial-melee-greataxe'), markup('equipment', 'srd_5_2_1:greataxe'))
  assert.match(markup('equipment', 'two-martial-weapons-hand-crossbow-war-pick'), /hand-crossbow\.png.*war-pick\.png/u)
  assert.match(markup('equipment', 'two-simple-melee-light-hammer-spear'), /light-hammer\.png.*spear\.png/u)
  assert.match(markup('equipment', 'martial-and-shield-longsword'), /longsword\.png.*shield\.png/u)
  assert.equal(heroChoiceHint('equipment', 'constructor'), '')
  assert.doesNotMatch(markup('tool', '../неизвестный'), /src=/u)
})

test('отдельные покупки за стартовое золото имеют локальную иллюстрацию', () => {
  const fixtures = JSON.parse(readFileSync(new URL('../rust/crates/sk-chargen/fixtures/character-creation-wealth.json', import.meta.url)))
  const purchases = fixtures.cases.find(({ fn }) => fn === 'startingPurchaseCatalog').result
  for (const { id, name } of purchases) verifyImage('equipment', id, name)
})

test('предпросмотр получает класс и расу, главный предмет сохраняется при выборе запасного', () => {
  const hero = previewInput('barbarian', 'dwarf-hill', ['srd_5_2_1:greataxe', 'two-handaxes', 'explorers-pack'])
  assert.equal(hero.archetype, 'barbarian')
  assert.equal(hero.species, 'dwarf-hill')
  assert.equal(hero.appearance.profile, 'warrior')
  assert.deepEqual(hero.appearance.loadout, { main_hand: { model_key: 'greataxe' } })
  assert.equal(previewInput('wizard', 'elf-high', []).appearance.profile, 'mage')
  assert.equal(previewInput('ranger', 'human', []).appearance.profile, 'rogue')
  const fighter = previewInput('fighter', 'dwarf-mountain', ['longsword-shield', 'chain-mail'])
  assert.deepEqual(Object.keys(fighter.appearance.loadout).sort(), ['body', 'main_hand', 'off_hand'])
})

test('до запуска WebGL доступен портрет выбранной расы', () => {
  const html = renderToStaticMarkup(createElement(HeroPreview, {
    classId: 'barbarian', speciesId: 'dwarf-hill', raceId: 'dwarf', name: 'Финн', equipmentIds: [],
  }))
  assert.match(html, /src="\/assets\/species\/dwarf.png"/u)
  assert.match(html, /aria-label="Финн"/u)
  assert.match(html, /<canvas[^>]*hidden/u)
})
