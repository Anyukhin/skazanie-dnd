import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [actions, progression, spells, advancement, cards, milestones, descriptions] } = await compileClientModules([
  'src/combat-actions.ts', 'src/character-progression.ts', 'src/combat-spells.ts', 'src/random-hero-advancement.ts', 'src/hero-combat-catalog.ts', 'src/character-creation/milestones.ts', 'src/subclass-descriptions.ts',
], { args: ['src/phb-rules.d.ts'] })

// Короткий ответ сервера специально уже полного набора PHB. Даже вариант из
// базовой книги нельзя предлагать, если в каталоге этой комнаты его нет.
const policy = {
  id: 'phb-2014-core-v1',
  spell_ids: ['aid', 'shatter', 'light', 'mage-hand', 'counterspell', 'shield', 'web', 'burning-hands', 'wall-of-force'],
  class_spell_ids: {
    bard: ['light', 'mage-hand', 'shatter'],
    cleric: ['aid', 'light'],
    warlock: ['shatter', 'counterspell'],
    wizard: ['mage-hand', 'light', 'shield', 'counterspell', 'web', 'burning-hands', 'wall-of-force'],
  },
  subclass_ids: ['fighter-chempion', 'rogue-vor'],
  feature_ids: ['fighting-style-dueling', 'fighting-style-defense'],
  class_action_ids: ['rogue-hitroe-deystvie', 'fighter-indomitable'],
}

test('редактор берёт подклассы, выбираемые и автоматические умения из своего набора книг', () => {
  const fighter = { level: 10, characterClass: 'fighter', subclass: 'Чемпион', subclassProgressionVersion: 1 }
  const rogue = { level: 5, characterClass: 'rogue', subclass: 'Вор' }
  const ids = (entries) => entries.map(({ id }) => id)
  assert.deepEqual(ids(actions.subclassOptionsFor(fighter, policy)), ['fighter-chempion'])
  const [styles] = progression.featureChoiceGroupsFor(fighter, policy)
  assert.equal(styles.choiceCount, 2)
  assert.deepEqual(ids(styles.options), ['fighting-style-defense', 'fighting-style-dueling'])
  assert.deepEqual(progression.normalizedSelectedFeatures({
    ...fighter, selectedFeatureIds: ['fighter-perehvat', 'fighting-style-dueling'],
  }, policy), ['fighting-style-dueling'])
  assert.deepEqual(ids(actions.classFeatureCatalogFor(rogue, true, 'dnd_5e_2014', policy)), ['rogue-hitroe-deystvie'])
  assert.deepEqual(ids(actions.classFeatureCatalogFor(fighter, true, 'dnd_5e_2014', policy)), ['fighter-indomitable'])

  // При возврате в прежнюю комнату общий каталог остаётся полным.
  assert.ok(ids(actions.subclassOptionsFor(fighter)).includes('fighter-samuray'))
  assert.ok(ids(progression.featureChoiceGroupsFor(fighter)[0].options).includes('fighter-perehvat'))
  assert.ok(ids(actions.classFeatureCatalogFor(rogue, true, 'dnd_5e_2014')).includes('rogue-tochnoe-pritselivanie'))
})

const spellIds = (hero) => spells.fallbackCombatSpells(hero, 'dnd_5e_2014', policy).map((spell) => spell.id).sort()

test('Подмога доступна жрецу, у барда до Тайн магии её выдаёт только TCE', () => {
  const bard = { level: 5, characterClass: 'bard', creationBenefits: {} }
  assert.deepEqual(spellIds(bard), ['light', 'mage-hand', 'shatter'])
  assert.deepEqual(spellIds({ ...bard, characterClass: 'cleric' }), ['aid', 'light'])
  assert.ok(spells.fallbackCombatSpells(bard, 'dnd_5e_2014').some((spell) => spell.id === 'aid'))
  assert.ok(spells.fallbackCombatSpells(bard, 'srd_5_2_1').some((spell) => spell.id === 'aid'))
})

test('выдачи покровителя и Тайн магии ограничены книгой, ступенью и уже сделанным выбором', () => {
  const warlock = { level: 3, characterClass: 'warlock', creationBenefits: { expanded_spells: ['burning-hands', 'absorb-elements'] } }
  assert.deepEqual(spellIds(warlock), ['burning-hands', 'shatter'])
  const bard = { level: 9, characterClass: 'bard', subclass: 'Коллегия знаний', bardSecrets: {} }
  assert.ok(spellIds(bard).includes('aid'))
  assert.ok(spellIds(bard).includes('counterspell'))
  assert.ok(!spellIds(bard).includes('absorb-elements'))
  assert.ok(!spellIds(bard).includes('wall-of-force'))
  const learned = { ...bard, bardSecrets: { 6: ['counterspell', 'shield'] } }
  assert.deepEqual(spellIds(learned), ['counterspell', 'light', 'mage-hand', 'shatter', 'shield'])
  assert.ok(spellIds({ ...learned, level: 10 }).includes('wall-of-force'))
})

test('мистические рыцарь и ловкач используют список волшебника с пределом своего уровня', () => {
  for (const [characterClass, subclass] of [['fighter', 'Мистический рыцарь'], ['rogue', 'Мистический ловкач']]) {
    const hero = { level: 3, characterClass, subclass }
    assert.deepEqual(spellIds(hero), ['burning-hands', 'light', 'mage-hand', 'shield'])
    assert.deepEqual(spellIds({ ...hero, level: 7 }), ['burning-hands', 'light', 'mage-hand', 'shield', 'web'])
  }
})

test('случайный герой использует тот же список подклассов и умений, что и редактор', () => {
  const fighter = { id: 'hero', level: 3, characterClass: 'fighter', classSkillProficiencies: ['insight', 'history'] }
  const command = advancement.nextRandomAdvancementCommand(fighter, 3, 'dnd_5e_2014', () => 0, {
    ...policy, feature_ids: ['fighting-style-defense'],
  })
  assert.equal(command.command_type, 'SetCharacterChoices')
  assert.equal(command.subclass, 'Чемпион')
  assert.deepEqual(command.selected_feature_ids, ['fighting-style-defense'])
  assert.ok(!Object.hasOwn(command, 'catalog_policy_id'))
})

test('случайный бард учит заклинания из разрешённого списка класса и не добирает из справочника', () => {
  const bard = { id: 'hero', characterClass: 'bard', level: 1, classSkillProficiencies: ['insight', 'history', 'arcana'] }
  const allowed = ['light', 'mage-hand', 'healing-word', 'faerie-fire', 'thunderwave', 'heroism']
  const command = advancement.nextRandomAdvancementCommand(bard, 1, 'dnd_5e_2014', () => 0, {
    ...policy, spell_ids: [...allowed, 'shield'], class_spell_ids: { bard: allowed },
  })
  assert.equal(command.command_type, 'SetSpellSelections')
  assert.deepEqual(command.known_spell_ids.sort(), allowed.sort())
})

test('при открытии Тайн магии случайный бард отдельно добирает свой обязательный заговор', () => {
  const cantrips = ['light', 'mage-hand', 'friends', 'dancing-lights']
  const known = ['healing-word', 'faerie-fire', 'thunderwave', 'heroism', 'shatter', 'charm-person', 'cure-wounds', 'dispel-magic',
    'greater-invisibility', 'hold-person', 'invisibility', 'longstrider']
  const bard = {
    id: 'hero', characterClass: 'bard', level: 10, subclass: 'Коллегия доблести', bardSecrets: {},
    classSkillProficiencies: ['insight', 'history', 'arcana'], abilityScoreIncreases: { 4: ['cha'], 8: ['cha'] },
    knownSpellIds: [...cantrips.slice(0, 3), ...known],
  }
  const list = [...cantrips, ...known]
  const command = advancement.nextRandomAdvancementCommand(bard, 10, 'dnd_5e_2014', () => 0, {
    ...policy, spell_ids: [...list, 'fire-bolt', 'shield', 'counterspell'], class_spell_ids: { bard: list },
  })
  assert.equal(command.command_type, 'SetSpellSelections')
  assert.deepEqual(command.known_spell_ids.sort(), [...list, 'counterspell', 'shield'].sort())
})

test('если каталог утратил обязательную Волшебную руку, случайный ловкач не подставляет её сам', () => {
  const rogue = {
    id: 'hero', characterClass: 'rogue', level: 3, subclass: 'Мистический ловкач',
    classSkillProficiencies: ['insight', 'acrobatics', 'deception', 'athletics'],
  }
  assert.throws(() => advancement.nextRandomAdvancementCommand(rogue, 3, 'dnd_5e_2014', () => 0, {
    ...policy, class_spell_ids: { wizard: ['light', 'shield'] },
  }), /каталог/iu)
})

const strictRoom = { ruleset_id: 'dnd_5e_2014', catalog_policy_id: policy.id }

test('боевые карточки и ресурсы строгого мира берутся только из проекции, даже пустой', () => {
  const hero = { id: 'hero', level: 7, characterClass: 'wizard', role: 'Волшебник', combatActions: [], combatSpells: [] }
  assert.deepEqual(cards.heroCombatCardsFor(strictRoom, hero), { actions: [], spells: [] })
  assert.deepEqual(cards.heroResourcesFor(strictRoom, hero.id, hero), {})
  const spell = { id: 'light', prepared: false }
  const action = { id: 'hide' }
  const projected = { ...hero, combatSpells: [spell], combatActions: [action] }
  assert.deepEqual(cards.heroCombatCardsFor(strictRoom, projected), { spells: [spell], actions: [action] })
  const pool = { spell_slots_1: { current: 0, max: 1 } }
  assert.deepEqual(cards.heroResourcesFor({ ...strictRoom, mechanics: { resources: { hero: pool } } }, hero.id, hero), pool)
  for (const ruleset_id of ['dnd_5e_2014', 'srd_5_2_1']) {
    const previous = cards.heroCombatCardsFor({ ruleset_id }, hero)
    assert.ok(previous.actions.length > 0 && previous.spells.length > 0)
    assert.ok(cards.heroResourcesFor({ ruleset_id }, hero.id, hero).spell_slots_1)
  }
})

test('книга для чтения отделена от действий героя и не расширяется при отказе или чужом ответе', () => {
  const hero = { combatSpells: [{ id: 'aid', prepared: false, sourceClasses: ['бард (TCE)', 'жрец'] }] }
  const ids = (entries) => entries.map(({ id }) => id)
  for (const response of [undefined, { ...policy, id: 'other' }]) {
    const pending = cards.spellbookForRoom(strictRoom, hero.combatSpells, response)
    assert.deepEqual(ids(pending.catalog), ['aid'])
    assert.deepEqual(ids(pending.hero), ['aid'])
  }
  const book = cards.spellbookForRoom(strictRoom, hero.combatSpells, policy)
  assert.deepEqual(ids(book.catalog).sort(), [...policy.spell_ids].sort())
  assert.deepEqual(ids(book.hero), ['aid'])
  assert.equal(book.hero[0].prepared, false)
  for (const list of [book.hero, book.catalog]) {
    const aid = list.find((spell) => spell.id === 'aid')
    assert.deepEqual(aid.classes, ['cleric'])
    assert.deepEqual(aid.subclasses, [])
    assert.ok(!aid.sourceClasses?.some((name) => name.includes('TCE')))
  }
  const legacy = cards.spellbookForRoom({ ruleset_id: 'dnd_5e_2014' }, hero.combatSpells)
  assert.ok(ids(legacy.catalog).includes('absorb-elements'))
  assert.equal(legacy.hero[0].sourceClasses[0], 'бард (TCE)')
})

test('мастер показывает фактические этапы паладина и жреца, включая отличия кампании от правил 2024', () => {
  for (const edition of ['dnd_5e_2014', 'srd_5_2_1']) {
    const plan = (key) => milestones.classMilestones(key, actions.DND_CLASS_OPTIONS.find((entry) => entry.key === key).subclassLevel, edition)
    assert.equal(plan('cleric').title, 'Домен')
    assert.match(plan('cleric').choice, /Владения.*Умения/u)
    assert.match(plan('paladin').choice, /3-й уровень/u)
    assert.equal(plan('paladin').magic, 'со 2-го уровня')
    const hero = { characterClass: 'paladin', abilities: { cha: 16 } }
    assert.equal(spells.spellSelectionRules({ ...hero, level: 1 }, edition).preparedLimit, 0)
    assert.equal(spells.spellSelectionRules({ ...hero, level: 2 }, edition).preparedLimit, 4)
    assert.equal(spells.spellSelectionRules({ ...hero, level: 7 }, edition).preparedLimit, 6)
    assert.equal(Boolean(plan('cleric').difference), edition === 'srd_5_2_1')
    assert.equal(Boolean(plan('paladin').difference), edition === 'srd_5_2_1')
  }
})

test('новый каталог монаха 2024 отделён от сохранённых путей 2014', () => {
  const hero = { characterClass: 'monk', level: 12, subclassCatalogVersion: 'phb-2024-v1' }
  const options = actions.subclassOptionsFor(hero)
  assert.equal(options.length, 5)
  assert.ok(options.every(option => option.id.startsWith('2024-monk-') && option.mechanicsSupport === 'ruling-only'))
  for (const { name } of options) {
    assert.ok(!actions.classFeatureCatalogFor({ ...hero, subclass: name }, true).some(action => action.subclass))
  }
  assert.equal(actions.subclassOptionsFor({ characterClass: 'monk', level: 12 }).length, 10)
})


test('таблица уровней сохраняет выданные действия и не выдаёт справочные варианты за полученные', () => {
  const monk = { characterClass: 'monk', level: 2, combatActions: [
    { id: 'step-of-the-wind', category: 'class', name: 'Шаг ветра', minimumLevel: 2, mechanicsSupport: 'verified' },
    { id: 'monk-postup-vetra', category: 'class', name: 'ПОСТУПЬ ВЕТРА', minimumLevel: 2, mechanicsSupport: 'ruling-only' },
    { id: 'patient-defense', category: 'class', name: 'Терпеливая оборона', minimumLevel: 2, mechanicsSupport: 'partial' },
    { id: 'dodge', category: 'common', name: 'Уклонение' },
  ] }
  const visible = progression.developmentActions(monk, 'dnd_5e_2014', {
    ...policy, class_action_ids: ['monk-postup-vetra', 'monk-terpelivaya-oborona', 'monk-medlennoe-padenie'],
  })
  assert.deepEqual(visible.map(({ action, projected }) => [action.id, projected]), [
    ['step-of-the-wind', true], ['patient-defense', true], ['monk-medlennoe-padenie', false],
  ])
  assert.equal(visible[1].action.mechanicsSupport, 'partial')
  assert.equal(monk.level, 2)
  assert.equal(monk.combatActions.length, 4)
})

test('прибавки +2 и +1/+1 передаются в формате команды сервера', () => {
  assert.deepEqual(progression.abilityIncreaseCommand(['dex', 'dex']), ['dex'])
  assert.deepEqual(progression.abilityIncreaseCommand(['dex', 'wis']), ['dex', 'wis'])
})

test('у специализаций есть описание, у каждого пути монаха 2014 — вехи до 12 уровня', () => {
  const versions = [undefined, 'phb-2024-v1']
  for (const [index, subclassCatalogVersion] of versions.entries()) {
    const ids = new Set()
    for (const { key: characterClass } of actions.DND_CLASS_OPTIONS) {
      const player = { characterClass, level: 12, subclassCatalogVersion }
      for (const { id, name } of actions.subclassOptionsFor(player)) {
        assert.ok(descriptions.subclassDescriptions[id]?.length > 20, id)
        assert.ok(!ids.has(id))
        ids.add(id)
        if (index || characterClass !== 'monk') continue
        const techniques = actions.classFeatureCatalogFor({ ...player, subclass: name }, true, 'dnd_5e_2014')
          .filter(action => action.subclass === name)
        const levels = new Set(techniques.map(action => action.minimumLevel))
        for (const action of techniques) assert.ok(descriptions.monkFeatureDescriptions[action.id], action.id)
        for (const item of descriptions.monkMilestones[name] ?? []) levels.add(item.level)
        for (const level of [3, 6, 11]) assert.ok(levels.has(level), name + ' · ' + level)
      }
    }
    assert.equal(ids.size, index ? 70 : 114)
  }
})

test('дары жреца не занимают места в редакторе и при случайной подготовке 2014', () => {
  const cleric = {
    id: 'hero', level: 1, characterClass: 'cleric', subclass: 'Домен света',
    classSkillProficiencies: ['insight', 'medicine'], abilities: { wis: 16 },
    creationSpellGrants: [{ id: 'light', source: 'light-domain' }], creationBenefits: { domain_spells: ['burning-hands', 'faerie-fire'] },
  }
  const ordinary = ['mending', 'guidance', 'sacred-flame', 'bane', 'guiding-bolt', 'bless', 'healing-word']
  const all = [...ordinary, 'light', 'burning-hands', 'faerie-fire']
  const room = { ...policy, spell_ids: all, class_spell_ids: { cleric: [...ordinary, 'light'] }, subclass_ids: ['cleric-domen-sveta'] }
  const command = advancement.nextRandomAdvancementCommand(cleric, 1, 'dnd_5e_2014', () => 0, room)
  assert.equal(command.command_type, 'SetSpellSelections')
  assert.deepEqual(command.known_spell_ids.sort(), ordinary.slice(0, 3).sort())
  assert.deepEqual(command.prepared_spell_ids.sort(), ordinary.slice(3).sort())
  const life = { ...cleric, subclass: 'Домен жизни', creationSpellGrants: [], creationBenefits: { domain_spells: ['bless', 'cure-wounds'] } }
  const ids = (edition) => spells.fallbackCombatSpells(life, edition, room).map((spell) => spell.id)
  assert.ok(!ids('dnd_5e_2014').includes('bless'))
  assert.ok(ids('dnd_5e_2014').includes('light'))
  assert.ok(ids('srd_5_2_1').includes('bless'))
})


test('обновление другого места не сбрасывает черновик, смена уровня или серверного выбора его заменяет', () => {
  const old = { id: 'hero', characterClass: 'paladin', level: 3, hp: 24, characterSetupStage: 'leveling' }
  const draft = { ...old, subclass: 'Клятва смотрителей', preparedSpellIds: ['bless'] }
  const update = { ...old, hp: 19 }
  assert.deepEqual(progression.refreshDevelopmentDraft(old, update, draft), { ...draft, hp: 19 })
  for (const change of [{ id: 'ally' }, { level: 4 }, { subclass: 'Клятва мести' }, { characterSetupStage: undefined }]) {
    const next = { ...update, ...change }
    assert.deepEqual(progression.refreshDevelopmentDraft(old, next, draft), next)
  }
})
