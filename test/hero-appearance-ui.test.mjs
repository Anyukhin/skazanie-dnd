import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compileClientModules } from './kit/client-ts.mjs'
import { mergeCreationDraft, readCreationDraft, restoredStepId, writeCreationDraft } from '../src/character-creation-draft.mjs'

const { modules: [{ appearanceChoices, validAppearance, randomAppearance }, { AppearanceMiniature }, { StyleOptions }] } =
  await compileClientModules(['src/character-creation/appearance.ts', 'src/character-creation/AppearanceMiniature.tsx',
    'src/character-creation/StyleOptions.tsx'], { args: ['--resolveJsonModule'] })
const data = (name) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), 'utf8'))
const { heights, options } = data('hero-appearance-v1')

test('до загрузки 3D-снимков все причёски и бороды можно выбрать по имени, текущий выбор отмечен', () => {
  const speciesId = 'dwarf-hill'
  for (const { look } of appearanceChoices(speciesId).presets) {
    const markup = renderToStaticMarkup(createElement(StyleOptions, { speciesId, classId: 'barbarian', value: look }))
    assert.doesNotMatch(markup, /<(?:canvas|select|img|svg)\b/u)
    const labels = [...markup.matchAll(/<label\b[^>]*>(.*?)<\/label>/gu)].map(match => match[1])
    for (const key of ['hair', 'beard']) {
      const row = labels.filter(label => label.includes('name="' + key + '"'))
      assert.equal(row.length, options[key].length)
      const names = new Set()
      for (const id of options[key]) {
        const label = row.find(item => item.includes('value="' + id + '"'))
        assert.ok(label, id)
        const name = label.match(/<input\b[^>]*type="radio"[^>]*aria-label="([^"]+)"/u)?.[1]
        assert.ok(name && label.includes('>' + name + '</span>'), id)
        assert.equal(label.includes('checked=""'), look[key] === id)
        names.add(name)
      }
      assert.equal(names.size, row.length)
    }
  }
})

test('обе редакции — три разных именных портрета для каждого вида и подрасы', () => {
  const species = ['character-creation-dnd-5e-2014', 'character-creation-policy-v1']
    .flatMap((name) => data(name).species_options.map(({ id }) => id))
  assert.deepEqual(new Set(species), new Set(Object.keys(heights)))
  const names = new Set()
  for (const id of new Set(species)) {
    const choices = appearanceChoices(id)
    assert.equal(choices.presets[0].look.heightCm, heights[id].default)
    const images = new Set()
    const faces = new Set()
    for (const { name, look } of choices.presets) {
      assert.ok(name.trim() && !names.has(name), name)
      names.add(name)
      assert.ok(validAppearance(look, choices), id)
      faces.add(look.face)
      images.add(renderToStaticMarkup(createElement(AppearanceMiniature, { speciesId: id, customization: look })))
    }
    assert.ok(images.size >= 3 && faces.size >= 3, id)
  }
  assert.equal(appearanceChoices('constructor'), undefined)
})

test('случайный облик допускает обе границы роста, а чужой диапазон и лишние поля не проходят', () => {
  for (const [id, range] of Object.entries(heights)) {
    const choices = appearanceChoices(id)
    for (const [value, height] of [[0, range.min], [1 - Number.EPSILON, range.max]]) {
      const look = randomAppearance(choices, () => value)
      assert.equal(look.heightCm, height)
      assert.ok(validAppearance(look, choices))
      for (const invalid of [{ heightCm: height + 0.1 }, { heightCm: range.max + 1 }, { heightCm: range.min - 1 },
        { face: 'missing' }, { beard: null }, { skinTone: 'constructor' }, { eyeColor: ['grey'] }, { version: 2 }, { name: 'чужое поле' }]) {
        assert.equal(validAppearance({ ...look, ...invalid }, choices), false)
      }
    }
  }
})

test('черновик запоминает правки для двух подрас и текстовое описание независимо', () => {
  const hill = { ...appearanceChoices('dwarf-hill').presets[1].look, heightCm: 137 }
  const mountain = { ...appearanceChoices('dwarf-mountain').presets[2].look, heightCm: 155 }
  const key = 'hero-appearance'
  const cache = new Map()
  const storage = { getItem: cache.get.bind(cache), setItem: cache.set.bind(cache) }
  const fresh = { looks: {}, appearance: '' }
  const draft = { looks: { 'dwarf-hill': hill, 'dwarf-mountain': mountain }, appearance: 'Шрам над бровью' }
  assert.ok(writeCreationDraft(storage, key, { draft, step: 'appearance' }))
  const stored = readCreationDraft(storage, key)
  assert.equal(restoredStepId(stored.step, ['race', 'appearance', 'background']), 'appearance')
  assert.deepEqual(mergeCreationDraft(fresh, stored.draft), draft)
  assert.deepEqual(mergeCreationDraft(fresh, { appearance: 'Веснушки' }), { looks: {}, appearance: 'Веснушки' })
  assert.equal(validAppearance(mountain, appearanceChoices('dwarf-hill')), false)
})
