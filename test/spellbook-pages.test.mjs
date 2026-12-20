import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ spellbookPage, spellStatus, preparationListFor, canPrepare, changePreparation }] } = await compileClientModules(['src/spellbook-pages.ts'])
const entries = [
  { id: 'later', level: 2, prepared: false },
  { id: 'reserve', level: 1, prepared: false },
  { id: 'active', level: 1, prepared: true },
  { id: 'other', level: 0, prepared: false },
  { id: 'cantrip', level: 0 },
  { id: 'innate', level: 2, innateSpell: true },
]
const pinned = new Set(['reserve', 'active', 'unknown'])
const ids = (mode, page = 'hero', known = ['reserve', 'active']) =>
  spellbookPage(entries, page, mode, known, pinned).map(entry => entry.id)

test('книга волшебника сохраняет запас, отделяя неизвестные заклинания и заговоры', () => {
  assert.deepEqual(ids('spellbook'), ['cantrip', 'active', 'reserve', 'innate'])
  assert.deepEqual(ids('spellbook', 'hero', null), ['cantrip', 'active', 'reserve', 'innate', 'later'])
  assert.equal(spellStatus(entries[0], 'spellbook', []), 'не изучено')
  assert.equal(spellStatus(entries[1], 'spellbook', ['reserve']), 'не подготовлено')
})

test('подготовка и изучение различаются, ярлык не меняет ни одного состояния', () => {
  for (const mode of ['known', 'prepared', null]) {
    assert.deepEqual(ids(mode), ['cantrip', 'active', 'innate'])
    assert.deepEqual(ids(mode, 'pinned'), ['active', 'reserve'])
    assert.equal(ids(mode, 'class').length, entries.length)
    assert.equal(ids(mode, 'catalog').length, entries.length)
  }
  assert.equal(spellStatus(entries[1], 'prepared'), 'не подготовлено')
  assert.equal(spellStatus(entries[1], 'known'), 'не изучено')
  assert.equal(spellStatus(entries[5], 'prepared'), 'врождённое')
})

const save = async () => { throw new Error('Просмотр не должен сохранять выбор') }
const hero = { knownSpellIds: ['active', 'reserve'], preparedSpellIds: ['active'] }

test('быстрая подготовка только у четырёх классов, со своим явным набором и открытым кругом', () => {
  for (const classKey of ['cleric', 'wizard', 'paladin', 'druid']) {
    const rules = { classKey, preparedLimit: 2 }
    const list = preparationListFor(hero, rules, save)
    assert.deepEqual(list.ids, ['active'])
    assert.equal(preparationListFor({}, rules, save), undefined)
    assert.equal(preparationListFor({ knownSpellIds: [] }, rules, save), undefined)
    assert.equal(preparationListFor(hero, { classKey, preparedLimit: 0 }, save), undefined)
    assert.deepEqual(changePreparation(list, 'reserve'), ['active', 'reserve'])
    assert.deepEqual(changePreparation(list, 'active'), [])
  }
  for (const classKey of ['sorcerer', 'warlock', 'bard', 'ranger', 'rogue', 'fighter']) {
    assert.equal(preparationListFor(hero, { classKey, preparedLimit: 2 }, save), undefined)
  }
})

test('при полном наборе нужно явно назвать замену, книга, домен, врождённые и заговоры защищены', () => {
  const full = preparationListFor(hero, { classKey: 'wizard', preparedLimit: 1 }, save)
  assert.equal(changePreparation(full, 'reserve'), undefined)
  assert.equal(changePreparation(full, 'reserve', 'absent'), undefined)
  assert.deepEqual(changePreparation(full, 'reserve', 'active'), ['reserve'])
  assert.deepEqual(hero.preparedSpellIds, ['active'])
  assert.deepEqual(entries.filter(entry => canPrepare(entry, full, 'spellbook', hero.knownSpellIds)).map(entry => entry.id), ['reserve', 'active'])
  const domain = preparationListFor({ ...hero, creationBenefits: { domain_spells: ['active'] } }, { classKey: 'cleric', preparedLimit: 1 }, save)
  assert.deepEqual(domain.ids, [])
  assert.equal(canPrepare(entries[2], domain, 'prepared'), false)
  assert.equal(canPrepare(entries[0], domain, 'prepared'), true)
})
