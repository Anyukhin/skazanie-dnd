// Черновик мастера создания героя и бюджет стартовых покупок — плейтест
// 2026-10-04 (OB-01 и цикл 02 «стартовое богатство»).
//
// OB-01: мастер обещал «можно закрыть и вернуться позже», а второй Escape или
// крестик стирали вручную собранного героя — черновик жил только в state
// компонента. Богатство: при остатке 85 зм кираса за 400 зм ложилась в
// корзину, и мастер писал «осталось -315 зм», будто покупка состоялась.
//
// Чистая половина обоих исправлений живёт в `src/character-creation-draft.mjs`
// и проверяется здесь поведением; подключение к мастеру держится контрактом
// исходника ниже.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  CREATION_DRAFT_VERSION,
  abilityPreview,
  addStartingPurchase,
  clearCreationDraft,
  creationChecklist,
  creationDraftKey,
  firstIncompleteStepIndex,
  goldLabel,
  isRolledAssignment,
  mergeCreationDraft,
  pointBuySpent,
  pointBuyStep,
  purchaseShortfallCp,
  readCreationDraft,
  sessionDraftStorage,
  startingPurchaseBudget,
  writeCreationDraft,
  restoredStepId,
  assignByOrder,
  dropDuplicateClassSkills,
  magicStepAvailable,
  splitLoadoutOptions,
  creationSkillSources,
  skillBonusPreview,
  starterItemName,
  alignBackgroundEquipmentWithTools,
} from '../src/character-creation-draft.mjs'
import { characterCreationCatalog, deriveCharacterSheet } from '../server/character-lifecycle.mjs'
import { validateClassChoices } from '../server/character-creation-class-options.mjs'
import { resolveCharacterCreationFeat } from '../server/character-creation-feats.mjs'
import { creationImportDocument, importCreationDocument } from './kit/creation-hero.mjs'

const wizard = readFileSync(new URL('../src/CharacterCreationWizard.tsx', import.meta.url), 'utf8')
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')

/** Хранилище вкладки в памяти — то же API, что у `sessionStorage`. */
function memoryStorage() {
  const values = new Map()
  return {
    values,
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => { values.set(key, String(value)) },
    removeItem: (key) => { values.delete(key) },
  }
}

/** Хранилище, которое бросает на любом обращении: приватный режим, запрет сайта. */
const brokenStorage = {
  getItem: () => { throw new Error('SecurityError') },
  setItem: () => { throw new Error('QuotaExceededError') },
  removeItem: () => { throw new Error('SecurityError') },
}

const alna = {
  classId: 'sorcerer',
  speciesOptionId: 'elf-wood',
  character: 'Ална Верес',
  abilities: { str: 8, dex: 14, con: 13, int: 10, wis: 12, cha: 15 },
  abilitiesCustomized: true,
  purchases: [{ id: 'longsword', quantity: 1 }],
}

test('одноимённые аккаунты не делят черновики, запись прежнего формата остаётся нетронутой', () => {
  const storage = memoryStorage()
  const player = { campaignCode: 'ESC0410', accountName: 'Ира', playerId: 'hero-slot-1', rulesetId: 'dnd_5e_2014' }
  const previous = 'skazanie-hero-draft-v1:ESC0410:%D0%98%D1%80%D0%B0:hero-slot-1:dnd_5e_2014'
  writeCreationDraft(storage, previous, { draft: alna })
  for (const profile of [{}, { catalogPolicyId: 'phb-2014-core-v1' }, { rulesetId: 'srd_5_2_1' }]) {
    const parts = { ...player, ...profile }
    const mine = creationDraftKey({ ...parts, accountId: 'one' })
    const other = creationDraftKey({ ...parts, accountId: 'two' })
    assert.ok(mine && other)
    assert.equal(readCreationDraft(storage, mine), null)
    writeCreationDraft(storage, mine, { draft: { character: 'Ирена' } })
    assert.equal(readCreationDraft(storage, other), null)
    assert.equal(creationDraftKey({ ...parts, accountId: 'one', accountName: 'Ирина' }), mine)
    assert.equal(creationDraftKey(parts), null)
  }
  assert.deepEqual(readCreationDraft(storage, previous).draft, alna)
})

test('черновик переживает закрытие мастера и возвращается тому же месту той же кампании', () => {
  const storage = memoryStorage()
  const key = creationDraftKey({ campaignCode: 'ESC0410', accountId: 'playtest-agent02', playerId: 'hero-slot-1', rulesetId: 'dnd_5e_2014' })
  assert.ok(key)
  assert.equal(writeCreationDraft(storage, key, { draft: alna, step: 'abilities', furthestStep: 'abilities' }), true)

  // Мастер размонтирован и открыт снова: ключ собирается из тех же частей.
  const reopenedKey = creationDraftKey({ campaignCode: 'ESC0410', accountId: 'playtest-agent02', playerId: 'hero-slot-1', rulesetId: 'dnd_5e_2014' })
  assert.deepEqual(readCreationDraft(storage, reopenedKey), { draft: alna, step: 'abilities', furthestStep: 'abilities' })
})

test('черновик не переходит к другому месту, кампании, аккаунту, редакции или набору книг', () => {
  const storage = memoryStorage()
  const parts = { campaignCode: 'ESC0410', accountId: 'playtest-agent02', playerId: 'hero-slot-1', rulesetId: 'dnd_5e_2014' }
  writeCreationDraft(storage, creationDraftKey(parts), { draft: alna, step: 'abilities' })

  for (const other of [
    { ...parts, playerId: 'hero-slot-2' },
    { ...parts, campaignCode: 'ONB0410' },
    { ...parts, accountId: 'playtest-agent01' },
    { ...parts, rulesetId: 'srd_5_2_1' },
    { ...parts, catalogPolicyId: 'phb-2014-core-v1' },
  ]) {
    const key = creationDraftKey(other)
    assert.notEqual(key, creationDraftKey(parts))
    assert.equal(readCreationDraft(storage, key), null, JSON.stringify(other))
  }
  // Без кампании, аккаунта или места ключа нет — и черновика тоже.
  assert.equal(creationDraftKey({ ...parts, campaignCode: '' }), null)
  assert.equal(creationDraftKey({ ...parts, accountId: '   ' }), null)
  assert.equal(creationDraftKey({ ...parts, playerId: undefined }), null)
  assert.equal(writeCreationDraft(storage, null, { draft: alna }), false)
  // Разделитель в id аккаунта не склеивает части ключа.
  assert.notEqual(
    creationDraftKey({ ...parts, accountId: 'a:b', playerId: 'c' }),
    creationDraftKey({ ...parts, accountId: 'a', playerId: 'b:c' }),
  )
})

test('после создания героя черновик стирается', () => {
  const storage = memoryStorage()
  const key = creationDraftKey({ campaignCode: 'ESC0410', accountId: 'a', playerId: 'hero-slot-1' })
  writeCreationDraft(storage, key, { draft: alna, step: 'identity' })
  clearCreationDraft(storage, key)
  assert.equal(readCreationDraft(storage, key), null)
  assert.equal(storage.values.size, 0)
})

test('битая, чужая и недоступная запись не роняет мастер, а просто не читается', () => {
  const storage = memoryStorage()
  const key = creationDraftKey({ campaignCode: 'ESC0410', accountId: 'a', playerId: 'hero-slot-1' })
  for (const raw of ['{не json', 'null', '[]', JSON.stringify({ version: CREATION_DRAFT_VERSION + 1, draft: alna }), JSON.stringify({ version: CREATION_DRAFT_VERSION, draft: [] })]) {
    storage.setItem(key, raw)
    assert.equal(readCreationDraft(storage, key), null, raw)
  }
  assert.equal(readCreationDraft(brokenStorage, key), null)
  assert.equal(writeCreationDraft(brokenStorage, key, { draft: alna }), false)
  assert.doesNotThrow(() => clearCreationDraft(brokenStorage, key))
  assert.equal(readCreationDraft(null, key), null)
  // В Node `sessionStorage` нет — доступ к нему не бросает, а даёт `null`.
  assert.doesNotThrow(() => sessionDraftStorage())
})

test('сохранённый черновик ложится на свежий только полями той же формы', () => {
  const fresh = { classId: 'barbarian', character: '', abilities: { str: 15 }, purchases: [], knownSpellIds: [], purchaseQuantity: 1 }
  const merged = mergeCreationDraft(fresh, {
    classId: 'sorcerer',
    character: 'Ална Верес',
    abilities: null,
    purchases: 'кираса',
    knownSpellIds: ['fire-bolt'],
    purchaseQuantity: '3',
    injected: 'не из мастера',
    abilitiesCustomized: true,
  }, { abilitiesCustomized: 'boolean' })
  assert.deepEqual(merged, {
    classId: 'sorcerer',
    character: 'Ална Верес',
    abilities: { str: 15 },
    purchases: [],
    knownSpellIds: ['fire-bolt'],
    purchaseQuantity: 1,
    abilitiesCustomized: true,
  })
  assert.deepEqual(mergeCreationDraft(fresh, null), fresh)
})

const items = [
  { id: 'longsword', price_cp: 1500 },
  { id: 'shield', price_cp: 1000 },
  { id: 'explorers-pack', price_cp: 1000 },
  { id: 'breastplate', price_cp: 40000 },
]

test('протокол богатства: 120 зм, три покупки на 35 зм, кираса за 400 зм не помещается на 315 зм', () => {
  const purchases = [{ id: 'longsword', quantity: 1 }, { id: 'shield', quantity: 1 }, { id: 'explorers-pack', quantity: 1 }]
  const budget = startingPurchaseBudget({ budgetGp: 120, purchases, items })
  assert.deepEqual(budget, { spentCp: 3500, budgetCp: 12000, remainingCp: 8500, overBudgetCp: 0 })
  assert.equal(goldLabel(budget.remainingCp), '85 зм')
  const shortfall = purchaseShortfallCp({ remainingCp: budget.remainingCp, priceCp: 40000, quantity: 1 })
  assert.equal(shortfall, 31500)
  assert.equal(goldLabel(shortfall), '315 зм')
  // Ровно на остаток — можно; на медяк дороже — нельзя.
  assert.equal(purchaseShortfallCp({ remainingCp: 8500, priceCp: 8500, quantity: 1 }), 0)
  assert.equal(purchaseShortfallCp({ remainingCp: 8500, priceCp: 4251, quantity: 2 }), 2)
})

test('корзина дороже бюджета называет точное превышение, а без броска остаток неизвестен', () => {
  const over = startingPurchaseBudget({ budgetGp: 120, purchases: [{ id: 'longsword', quantity: 1 }, { id: 'breastplate', quantity: 1 }], items })
  assert.equal(over.remainingCp, -29500)
  assert.equal(over.overBudgetCp, 29500)
  const unrolled = startingPurchaseBudget({ budgetGp: undefined, purchases: [{ id: 'breastplate', quantity: 1 }], items })
  assert.deepEqual(unrolled, { spentCp: 40000, budgetCp: null, remainingCp: null, overBudgetCp: 0 })
  assert.equal(purchaseShortfallCp({ remainingCp: null, priceCp: 40000 }), 0)
  assert.equal(goldLabel(30), '0.3 зм')
})

test('мастер хранит черновик под ключом кампании и места и стирает его после создания', () => {
  assert.match(wizard, /creationDraftKey\(\{ campaignCode, accountId: draftAccountId, playerId: player\.id, rulesetId: rulesetId \?\? catalog\.ruleset_id, catalogPolicyId: catalog\.catalog_policy\?\.id \}\)/u)
  assert.match(wizard, /readCreationDraft\(draftStorage, draftKey\)/u)
  assert.match(wizard, /writeCreationDraft\(draftStorage, draftKey, \{ draft, step, furthestStep \}\)/u)
  // Стирание — после успешного импорта и до закрытия; при отказе сервера черновик остаётся.
  assert.match(wizard, /await onImport\(JSON\.stringify\(document\)\)[\s\S]{0,240}clearCreationDraft\(draftStorage, draftKey\)\s*\n\s*onClose\(\)/u)
  // Шаг тоже восстанавливается: игрок возвращается туда, где закрыл мастер.
  assert.match(wizard, /useState<CreationStepId>\(restored\?\.step \?\? 'class'\)/u)
  assert.match(app, /<CharacterCreationWizard[\s\S]{0,600}campaignCode=\{state\.sessionCode\}/u)
  assert.match(app, /<CharacterCreationWizard[\s\S]{0,600}draftAccountId=\{account\.id\}/u)
  // Если хранилища нет, обязательный шаг должен предупреждать о потере черновика.
  assert.match(wizard, /draftPersists\s*\? 'Черновик сохраняется в этой вкладке\.'\s*: required \? 'Если закрыть мастер, черновик не сохранится\.'/u)
  // Escape закрывает мастер одним обработчиком, но в поле ввода только снимает
  // фокус: прежде Escape посреди предыстории закрывал весь мастер.
  assert.match(wizard, /if \(event\.key !== 'Escape' \|\| busy\) return/u)
  assert.match(wizard, /target instanceof HTMLInputElement \|\| target instanceof HTMLTextAreaElement \|\| target instanceof HTMLSelectElement\) \{\s*target\.blur\(\)\s*return\s*\}\s*onClose\(\)/u)
})

test('«Добавить покупку» гаснет сверх остатка и называет нехватку', () => {
  assert.match(wizard, /purchaseShortfallCp\(\{ remainingCp: purchaseBudget\.remainingCp, priceCp: purchaseCandidatePriceCp, quantity: draft\.purchaseQuantity \}\)/u)
  assert.match(wizard, /draft\.purchaseQuantity < 1 \|\| purchaseShortfall > 0\}/u)
  assert.match(wizard, /if \(purchaseShortfall > 0\) return; setDraft\(\(current\) => \(\{ \.\.\.current, purchases: addStartingPurchase\(current\.purchases, current\.purchaseId, current\.purchaseQuantity\) \}\)\)/u)
  assert.match(wizard, /Не хватает \{goldLabel\(purchaseShortfall\)\}/u)
  assert.match(wizard, /корзина дороже бюджета на \{goldLabel\(purchaseBudget\.overBudgetCp\)\}/u)
  // Отрицательного остатка мастер больше не пишет.
  assert.doesNotMatch(wizard, /осталось \{\(wealthRoll\.total_gp \* 100 - purchaseTotal\) \/ 100\} зм/u)
  // Последняя защита на месте: шаг не пропускает корзину дороже бюджета.
  assert.match(wizard, /purchaseTotal > wealthRoll\.total_gp \* 100/u)
})

// Ревью создания героя 2026-10-24: ошибки мастера, найденные в браузере и по коду.

test('одинаковая покупка прибавляется к своей строке', () => {
  const once = addStartingPurchase([], 'srd_5_2_1:dagger', 1)
  assert.deepEqual(addStartingPurchase(once, 'srd_5_2_1:dagger', 2), [{ id: 'srd_5_2_1:dagger', quantity: 3 }])
  assert.deepEqual(addStartingPurchase(once, 'srd_5_2_1:rope', 1), [{ id: 'srd_5_2_1:dagger', quantity: 1 }, { id: 'srd_5_2_1:rope', quantity: 1 }])
  assert.deepEqual(once, [{ id: 'srd_5_2_1:dagger', quantity: 1 }], 'корзина не меняется на месте')
})

test('восстановленная расстановка бросков 4к6 не сбрасывается в порядок бросков', () => {
  const scores = [12, 15, 9, 14, 11, 13]
  assert.equal(isRolledAssignment({ str: 15, dex: 14, con: 13, int: 12, wis: 11, cha: 9 }, scores), true)
  assert.equal(isRolledAssignment({ str: 15, dex: 14, con: 13, int: 12, wis: 11, cha: 10 }, scores), false)
  assert.equal(isRolledAssignment({ str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 }, scores), false)
  assert.match(wizard, /setDraft\(\(current\) => isRolledAssignment\(current\.abilities, abilityRoll\.scores\)\s*\? current/u)
})

test('создание героя проверяет все шаги и ведёт к первому незавершённому', () => {
  const issues = { class: '', race: '', proficiencies: 'Выберите 4 классовых навыка.', magic: 'Выберите 2 заговора.', identity: '' }
  assert.equal(firstIncompleteStepIndex(Object.keys(issues), (step) => issues[step]), 2)
  assert.equal(firstIncompleteStepIndex(['class', 'identity'], () => ''), -1)
  // Кнопка «Создать героя» не шлёт документ, пока хоть один шаг не завершён,
  // а переводит на этот шаг; галочка в навигации — только до него.
  assert.match(wizard, /const submit = async \(\) => \{\s*const incomplete = steps\[firstIncompleteIndex\]\s*if \(incomplete\) \{\s*setStep\(incomplete\.id\)/u)
  assert.match(wizard, /const verified = firstIncompleteIndex < 0 \|\| index < firstIncompleteIndex/u)
})

test('заклинания расширенного списка покровителя колдуна выбираются', () => {
  // Расширенный список приходит из каталога PHB, а не из списка класса:
  // поиск только в `spellRules.spells` молча отбрасывал щелчок.
  assert.match(wizard, /const spell = \[\.\.\.cantrips, \.\.\.leveledSpells\]\.find\(\(entry\) => entry\.id === id\)/u)
  assert.doesNotMatch(wizard, /const spell = spellRules\.spells\.find\(\(entry\) => entry\.id === id\)/u)
})

test('богатство, брошенное за другой класс, не запирает шаг снаряжения', () => {
  assert.match(wizard, /wealthRollForOtherClass = Boolean\(wealthRoll && wealthRoll\.class_id !== draft\.classId\)/u)
  assert.match(wizard, /draft\.equipmentMode === 'wealth' && wealthRollForOtherClass\) return wealthRollMismatchMessage/u)
  assert.match(wizard, /onClick=\{\(\) => patch\('equipmentMode', 'standard'\)\}>Взять наборы класса и предыстории/u)
})

test('случайный герой сразу открывает все шаги и ведёт к «Личности»', () => {
  assert.match(wizard, /character: pick\(RANDOM_NAMES\) \?\? 'Безымянный герой',\s*\}\)\)[\s\S]{0,240}setStep\('identity'\)\s*setFurthestStep\('identity'\)/u)
})

test('мелочи мастера: имя первым, мастерство после навыков, сокращения и aria-pressed', () => {
  const identity = wizard.slice(wizard.indexOf("currentStep === 'identity' && <div"))
  assert.ok(identity.indexOf('aria-label="Имя героя"') < identity.indexOf('Мировоззрение'), 'имя — первое поле личности')
  const choices = wizard.slice(wizard.indexOf("currentStep === 'proficiencies' && <div"))
  assert.ok(choices.indexOf('Классовые навыки') < choices.indexOf('<PhbCharacterOptions'), 'классовые выборы PHB — после навыков')
  assert.match(wizard, /wis: 'Мдр'/u)
  // Карточка нажимается целиком. Полученные навыки нельзя снять, а выбранные
  // пользователем можно снять даже при полном лимите.
  assert.match(wizard, /const blocked = !canChoose \|\| \(!chosen && skillsFull\)/u)
  assert.match(wizard, /<button key=\{skill\.id\} type="button" className="hw-card hw-skill-card"\s+aria-pressed=\{chosen \|\| granted\} disabled=\{blocked\}/u)
  assert.match(wizard, /automaticSkills\.map\(renderSkill\)/u)
  assert.match(wizard, /<ClassPicker options=\{catalog\.classes\.map\(entry => \(\{\s+id: entry\.id, name: entry\.label, description: CLASS_COPY/u)
  assert.doesNotMatch(wizard, /roleFilter|copy\.difficulty/u)
  assert.match(wizard, /role="tab"/u)
  assert.match(wizard, /recommendedStandardArray\(current\.classId, catalog\.ability_policy\.standard_array\)/u)
})

test('импорт листа в редакторе виден игроку только у неготового героя', () => {
  assert.match(app, /onImport=\{isAdmin \|\| state\.players\.find\(\(player\) => player\.id === editingPlayerId\)\?\.characterSetupRequired/u)
})

// Шаг характеристик (−/+, бюджет, предпросмотр) и итоговый шаг — перенос с холста дизайна.

const POINT_BUY_COSTS = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 }

test('покупка за очки: шаг −/+ укладывается в 8–15 и бюджет 27', () => {
  const scores = { str: 15, dex: 14, con: 14, int: 8, wis: 10, cha: 8 }
  assert.equal(pointBuySpent(scores, POINT_BUY_COSTS), 25)
  assert.deepEqual(pointBuyStep({ scores, ability: 'wis', delta: 1, costs: POINT_BUY_COSTS }), { ok: true, score: 11, cost: 1 })
  // 14 → 15 стоит два очка, осталось ровно два — можно.
  assert.deepEqual(pointBuyStep({ scores, ability: 'dex', delta: 1, costs: POINT_BUY_COSTS }), { ok: true, score: 15, cost: 2 })
  const tight = { ...scores, wis: 11 }
  const refused = pointBuyStep({ scores: tight, ability: 'dex', delta: 1, costs: POINT_BUY_COSTS })
  assert.equal(refused.ok, false)
  assert.match(refused.reason, /Нужно 2 оч\., осталось 1/u)
  assert.equal(pointBuyStep({ scores, ability: 'str', delta: 1, costs: POINT_BUY_COSTS }).ok, false, 'выше 15 до прибавок нельзя')
  assert.equal(pointBuyStep({ scores, ability: 'int', delta: -1, costs: POINT_BUY_COSTS }).ok, false, 'ниже 8 нельзя')
  assert.deepEqual(pointBuyStep({ scores, ability: 'str', delta: -1, costs: POINT_BUY_COSTS }), { ok: true, score: 14, cost: -2 })
})

test('предпросмотр 1 уровня считает хиты, инициативу, атаку, спасброски и СЛ заклинаний', () => {
  const fighter = abilityPreview({
    abilities: { str: 15, dex: 16, con: 14, int: 8, wis: 11, cha: 8 },
    hitDie: 10, savingThrows: ['str', 'con'], primaryAbility: 'str',
  })
  assert.equal(fighter.hitPoints, 12)
  assert.equal(fighter.initiative, 3)
  assert.deepEqual(fighter.attack, { ability: 'str', bonus: 4 })
  assert.deepEqual(fighter.savingThrows, [{ ability: 'str', bonus: 4 }, { ability: 'con', bonus: 4 }])
  assert.equal(fighter.spell, null)
  const wizard = abilityPreview({ abilities: { str: 8, dex: 14, con: 8, int: 16, wis: 12, cha: 10 }, hitDie: 6, spellcastingAbility: 'int' })
  assert.equal(wizard.hitPoints, 5)
  assert.deepEqual(wizard.spell, { ability: 'int', saveDc: 13, attack: 5 })
  assert.equal(abilityPreview({ abilities: { con: 3 }, hitDie: 6 }).hitPoints, 2, 'не ниже 1 и с модификатором −4')
  assert.equal(abilityPreview({ abilities: {} }).hitPoints, null, 'без кости хитов не выдумывает число')
})

test('итоговый шаг показывает каждый шаг с отметкой и тем, чего не хватает', () => {
  const issues = { class: '', proficiencies: 'Выберите 2 классовых навыка.', identity: 'Назовите персонажа.' }
  assert.deepEqual(creationChecklist([
    { id: 'class', title: 'Класс' }, { id: 'proficiencies', title: 'Владения' }, { id: 'identity', title: 'Итог' },
  ], (step) => issues[step]), [
    { id: 'class', title: 'Класс', done: true, message: '' },
    { id: 'proficiencies', title: 'Владения', done: false, message: 'Выберите 2 классовых навыка.' },
    { id: 'identity', title: 'Итог', done: false, message: 'Назовите персонажа.' },
  ])
})

test('мастер подключает −/+, бюджет, предпросмотр и список «перед созданием»', () => {
  assert.match(wizard, /pointBuyStep\(\{ scores: draft\.abilities, ability, delta, costs: pointBuyCosts, budget: pointBuyBudget \}\)/u)
  assert.match(wizard, /aria-label=\{`Увеличить: \$\{abilityLabels\[ability\]\}`\} title=\{up\.ok \? undefined : up\.reason\} disabled=\{!up\.ok\}/u)
  assert.match(wizard, /className="creation-point-cells" role="img"/u)
  // Спасброски — класса и черты, прибавки к хитам и инициативе — те же, что у листа.
  assert.match(wizard, /hitDie: classOption\?\.hit_die \?\? null, savingThrows: \[\.\.\.new Set\(\[\.\.\.\(classOption\?\.saving_throws \?\? \[\]\), \.\.\.featSavingThrows\]\)\],\s+hitPointBonus, initiativeBonus,/u)
  // §3 UI-5: атаку и СЛ заклинаний лист не считает — мастер их не показывает.
  assert.doesNotMatch(wizard, /levelOnePreview\.(attack|spell)/u)
  assert.match(wizard, /creationChecklist\(steps, \(stepId\) => validateStepFor\(stepId as CreationStepId\)\)/u)
  assert.match(wizard, /\{ id: 'identity' as const, title: 'Итог', description: 'Имя и проверка' \}/u)
  // Итоговый шаг: имя, затем лист героя; список недостающего (UI-5) — в
  // правой панели итога, рядом с листом.
  const identity = wizard.slice(wizard.indexOf("currentStep === 'identity' && <div"))
  assert.ok(identity.indexOf('creation-identity-name') >= 0)
  assert.ok(identity.indexOf('creation-identity-name') < identity.indexOf('creation-review-sheet'))
  assert.match(wizard, /currentStep === 'identity' \? renderReviewAside\(\)/u)
  const reviewAside = wizard.slice(wizard.indexOf('const renderReviewAside'), wizard.indexOf('const renderAside'))
  assert.match(reviewAside, /creation-review-checklist/u)
  assert.match(reviewAside, /setStep\(item\.id as CreationStepId\) \}\}>Перейти</u)
  assert.match(reviewAside, /нет на 1 уровне/u, 'пропущенная магия — строкой с прочерком')
})

test('§4.5: на итоге «Создать героя» недоступна, пока выбор не завершён, главная кнопка ведёт к шагу', () => {
  assert.match(wizard, /const blockingStep = currentStep === 'identity' \? steps\[firstIncompleteIndex\] : undefined/u)
  const footer = wizard.slice(wizard.indexOf('<footer className="hw-footer hf-footer">'))
  assert.match(footer, /\{blockingOtherStep && <button[^>]*\bis-primary\b[^>]*onClick=\{\(\) => \{ setError\(''\); setStep\(blockingOtherStep\.id\) \}\}>\{destination\[blockingOtherStep\.id\]\}/u)
  assert.match(footer, /blockingOtherStep \? '' : ' is-primary'[\s\S]*?disabled=\{busy \|\| Boolean\(blockingStep\)\} onClick=\{\(\) => \{ void submit\(\) \}\}/u)
  // Навыки итога — из того же предпросмотра, что сверен с листом.
  assert.match(wizard, /\.filter\(\(skill\) => skillPreview\.skills\[skill\.id\]\?\.proficient\)/u)
  // Заклинания итога — и подготовленные (жрец 1 круг только готовит),
  // снаряжение — вместе с вещами предыстории.
  assert.match(wizard, /draft\.knownSpellIds\.includes\(spell\.id\) \|\| draft\.preparedSpellIds\.includes\(spell\.id\)/u)
  assert.match(wizard, /<dd>\{reviewKit\.join\(', '\)/u)
})

// UI-5, «Тёмный пергамент»: чистые функции нового мастера. Числа, которые
// мастер показывает до создания героя (бонусы навыков, пассивное
// восприятие), сверяются здесь с листом замороженной библиотеки
// (`deriveCharacterSheet`) на импортированных героях разных классов и рас.
test('черновик, закрытый на «Подрасе», открывается на шаге расы', () => {
  const ids = ['class', 'race', 'background', 'abilities', 'proficiencies', 'equipment', 'magic', 'identity']
  assert.equal(restoredStepId('subrace', ids), 'race')
  assert.equal(restoredStepId('magic', ids), 'magic')
  assert.equal(restoredStepId('unknown', ids), null)
  assert.equal(restoredStepId(null, ids), null)
  // Мастер: подрасы выбираются на шаге расы, отдельного шага нет, черновик
  // восстанавливается через ту же функцию.
  const stepIds = wizard.match(/const CREATION_STEP_IDS[^\n]*/)?.[0] ?? ''
  assert.match(stepIds, /'race', 'appearance', 'background'/)
  assert.doesNotMatch(stepIds, /subrace/)
  assert.doesNotMatch(wizard, /currentStep === 'subrace'/)
  assert.match(wizard, /restoredStepId\(stored\.step, CREATION_STEP_IDS\)/)
  assert.match(wizard, /className="hw-subraces"[\s\S]{0,400}role="radiogroup" aria-label="Выбор подрасы"/)
})

test('повторный выбор расы или её подрасы сохраняет настроенные прибавки, размер и навыки', () => {
  const handler = wizard.slice(wizard.indexOf('const selectSpecies'), wizard.indexOf('const selectBackground'))
  assert.match(handler, /selectSpecies\(selectedSubrace \?\? choice\.option\)/)
  assert.match(handler.slice(0, handler.indexOf('setDraft(')), /if \(option\.id === draft\.speciesOptionId\) return/)
})

test('раса не выбрана заранее: шаг расы просит выбор, случайный герой и сборки ставят её сами', () => {
  const initial = wizard.slice(wizard.indexOf('function initialDraft'), wizard.indexOf('function restoredCreationDraft'))
  assert.match(initial, /speciesOptionId: '',/)
  assert.doesNotMatch(initial, /species_options\[0\]/)
  assert.match(wizard, /currentStep === 'race' && !speciesOption\) return 'Выберите расу\.'/)
  // Случайный герой и сборка Асстохана заполняют расу сами.
  assert.match(wizard, /speciesOptionId: species\?\.id/)
  assert.match(wizard, /speciesOptionId: recipe\.species,/)
})

test('«Расставить как советует класс»: лучшее — первой, стандартный массив стоит ровно 27 очков', () => {
  const catalog = characterCreationCatalog('dnd_5e_2014')
  const scores = assignByOrder(['str', 'con', 'dex', 'wis', 'int', 'cha'], catalog.ability_policy.standard_array)
  assert.deepEqual(scores, { str: 15, con: 14, dex: 13, wis: 12, int: 10, cha: 8 })
  assert.equal(pointBuySpent(scores, catalog.point_buy.costs), catalog.point_buy.budget)
  assert.deepEqual(assignByOrder(['dex', 'str'], [9, 17]), { dex: 17, str: 9 }, 'броски 4к6 — в том же порядке')
})

test('навык класса, полученный от расы или предыстории, снимается из выбора класса', () => {
  assert.deepEqual(dropDuplicateClassSkills(['athletics', 'perception', 'animal_handling'], ['perception', 'animal-handling']), ['athletics'])
  assert.deepEqual(dropDuplicateClassSkills(['athletics'], []), ['athletics'])
  // Мастер снимает повтор только в обработчиках смены расы, её выборов и
  // предыстории — не эффектом и не при восстановлении черновика.
  assert.match(wizard, /const stripRepeatedClassSkills = \(next: CreationDraft\): CreationDraft => \{[\s\S]{0,900}dropDuplicateClassSkills\(next\.classSkillIds, granted\)/)
  for (const handler of ['const selectSpecies', 'const selectBackground', 'const toggleCustomBackground']) {
    const body = wizard.slice(wizard.indexOf(handler), wizard.indexOf(handler) + 400)
    assert.match(body, /setDraft\(\(current\) => stripRepeatedClassSkills\(\{/, handler)
  }
  assert.match(wizard, /return field === 'speciesChoices' \? stripRepeatedClassSkills\(updated\) : updated/)
  assert.match(wizard, /stripRepeatedClassSkills\(\{ \.\.\.current, customBackgroundSkills: toggleBounded/)
  assert.doesNotMatch(wizard, /useEffect\([^)]*stripRepeatedClassSkills/)
})

test('шаг магии есть только у класса, которому на 1 уровне есть что выбрать', () => {
  for (const rulesetId of ['dnd_5e_2014', 'srd_5_2_1']) {
    const catalog = characterCreationCatalog(rulesetId)
    const available = (id) => {
      const rules = catalog.classes.find((entry) => entry.id === id).spell_selection
      return magicStepAvailable({ cantripLimit: rules?.cantrips ?? 0, leveledSpellCount: (rules?.spells ?? []).filter((spell) => spell.level === 1).length })
    }
    // Паладин и следопыт получают объект `spell_selection` с нулями и пустым списком.
    assert.equal(available('paladin'), false, `${rulesetId}: паладин`)
    assert.equal(available('ranger'), false, `${rulesetId}: следопыт`)
    assert.equal(available('fighter'), false, `${rulesetId}: воин`)
    assert.equal(available('wizard'), true, `${rulesetId}: волшебник`)
    assert.equal(available('warlock'), true, `${rulesetId}: колдун`)
  }
  // Мастер: без выбора шаг выпадает из потока (Дальше/Назад, проверка, итог),
  // в навигации остаётся прочерком, а черновик на «магии» уходит к итогу.
  assert.match(wizard, /const magicAvailable = magicStepAvailable\(\{ cantripLimit, leveledSpellCount: leveledSpells\.length \}\)/)
  assert.match(wizard, /const steps = useMemo\(\(\) => magicAvailable \? allSteps : allSteps\.filter\(\(entry\) => entry\.id !== 'magic'\), \[allSteps, magicAvailable\]\)/)
  assert.match(wizard, /className="hw-step skipped" disabled/)
  assert.match(wizard, /if \(step === 'magic' && !magicAvailable\) setStep\('identity'\)/)
  // Выбор заклинания ищет и в расширенном списке покровителя; неисполнимое
  // в бою помечено и в пуле, и на карточке.
  assert.match(wizard, /const spell = \[\.\.\.cantrips, \.\.\.leveledSpells\]\.find\(\(entry\) => entry\.id === id\)/)
  const grid = readFileSync(new URL('../src/hero-forge/SpellGrid.tsx', import.meta.url), 'utf8')
  assert.match(wizard, /<SpellGrid mode=\{spellRules\.mode\}/u)
  assert.match(grid, /blocked \? ' · не в бою' : ''/u)
  assert.match(grid, /support\.blocked \? ' · не в бою' : ''/u)
  assert.equal(grid.match(/aria-label=\{label\} title=\{label\}/gu)?.length, 2)
  assert.match(grid, /support\.blocked && ' · не в бою'/u)
  assert.match(wizard, /\['combat', 'Исполняются в бою'\]/)
  // Панель заговора: «Выбран: да/нет», а не «Заговор — нет» (ревью UI-5).
  assert.match(grid, /<dt>\{spell\.level === 0 \? 'Выбран' : book \? 'В книге'/u)
})

test('длинный боевой комплект раскладывается в два шага без потери вариантов каталога', () => {
  const catalog = characterCreationCatalog('dnd_5e_2014')
  for (const [classId, groupId] of [['fighter', 'melee-loadout'], ['paladin', 'melee-loadout'], ['ranger', 'melee']]) {
    const group = catalog.classes.find((entry) => entry.id === classId).starter_equipment.choice_groups.find((entry) => entry.id === groupId)
    const split = splitLoadoutOptions(group.options)
    assert.ok(split, `${classId}: группа разбирается`)
    const ids = [...split.shield.map((entry) => entry.optionId), ...split.pair.map((entry) => entry.optionId)]
    assert.deepEqual([...ids].sort(), group.options.map((option) => option.id).sort(), `${classId}: каждый вариант ровно один раз`)
  }
  const fighter = splitLoadoutOptions(catalog.classes.find((entry) => entry.id === 'fighter').starter_equipment.choice_groups.find((entry) => entry.id === 'melee-loadout').options)
  assert.equal(fighter.shield.find((entry) => entry.weapon.id === 'srd_5_2_1:longsword')?.optionId, 'longsword-shield')
  assert.ok(fighter.pair.some((entry) => entry.weapons.every((weapon) => weapon.name === 'Сеть')), 'сеть PHB приходит описанием и тоже разбирается')
  assert.equal(splitLoadoutOptions([{ id: 'odd', label: 'Три меча', items: [{ catalog_id: 'a:longsword', quantity: 3 }] }]), null)
  // Мастер: оба шага выбора сводятся к id варианта каталога; число вариантов
  // нигде не зашито — разбор включается по длине группы, иначе карточки или список.
  assert.match(wizard, /const split = group\.options\.length > 6 && group\.count === 1 \? splitLoadoutOptions\(group\.options\) : null/)
  for (const pool of ['split.shield', 'partners']) {
    assert.ok(wizard.includes('options={' + pool + '.map(({ optionId, weapon }) => ({ id: optionId, label: weapon.name, artId: weapon.id }))}'),
      'выбор передаёт серверный id комплекта отдельно от рисунка ' + pool)
  }
  // Группа из одного варианта — «всегда в наборе», а не выбор.
  assert.match(wizard, /group\.options\.length === 1 \? 'всегда в наборе'/)
})

test('бонусы навыков и пассивное восприятие совпадают с листом героя после импорта', () => {
  const cases = [
    ['dnd_5e_2014', { class: 'rogue', species: 'elf-wood', background: 'criminal', order: ['dex', 'con', 'wis', 'int', 'cha', 'str'], class_skills: ['acrobatics', 'insight', 'investigation', 'sleight_of_hand'], classChoices: { expertise: ['stealth', 'perception'] } }],
    ['dnd_5e_2014', { class: 'bard', species: 'half-elf', background: 'entertainer', order: ['cha', 'dex', 'con', 'wis', 'int', 'str'], speciesBonus: ['dex', 'con'], class_skills: ['history', 'insight', 'persuasion'], classChoices: { instruments: ['drum', 'flute', 'lyre'] } }],
    ['dnd_5e_2014', { class: 'barbarian', species: 'half-orc', background: 'outlander', order: ['str', 'con', 'dex', 'wis', 'cha', 'int'], class_skills: ['perception', 'animal_handling'] }],
    ['dnd_5e_2014', { class: 'wizard', species: 'human-variant', background: 'sage', order: ['int', 'con', 'dex', 'wis', 'cha', 'str'], speciesBonus: ['int', 'con'], class_skills: ['investigation', 'insight'], feat: { id: 'observant', choices: { ability: 'wis' } } }],
    ['dnd_5e_2014', { class: 'cleric', species: 'human-variant', background: 'acolyte', order: ['wis', 'con', 'str', 'dex', 'int', 'cha'], speciesBonus: ['wis', 'con'], class_skills: ['history', 'medicine'], subclass: 'Домен жизни', feat: { id: 'tough', choices: {} } }],
    ['dnd_5e_2014', { class: 'sorcerer', species: 'tiefling', background: 'sage', order: ['cha', 'con', 'dex', 'wis', 'int', 'str'], class_skills: ['arcana', 'deception'], classChoices: { draconic_ancestry: 'red' } }],
    ['dnd_5e_2014', { class: 'fighter', species: 'dwarf-hill', background: 'soldier', order: ['str', 'con', 'dex', 'wis', 'int', 'cha'], class_skills: ['perception', 'survival'], features: ['fighting-style-defense'] }],
    ['srd_5_2_1', { class: 'fighter', species: 'dwarf', background: 'soldier', order: ['str', 'con', 'dex', 'wis', 'int', 'cha'], class_skills: ['perception', 'survival'], features: ['fighting-style-defense'] }],
    ['srd_5_2_1', { class: 'cleric', species: 'elf', background: 'acolyte', order: ['wis', 'con', 'str', 'dex', 'int', 'cha'], class_skills: ['history', 'medicine'] }],
  ]
  for (const [rulesetId, recipe] of cases) {
    const catalog = characterCreationCatalog(rulesetId)
    const label = `${rulesetId} ${recipe.class}/${recipe.species}`
    const built = creationImportDocument(catalog, recipe)
    const sheet = deriveCharacterSheet(importCreationDocument(rulesetId, built.document))
    const sources = creationSkillSources({
      classSkillIds: recipe.class_skills, species: built.species, speciesChoices: built.speciesChoices,
      backgroundSkillIds: built.background.skillProficiencies, replacementSkillIds: built.replacementSkills,
      classChoices: built.classChoices, feat: recipe.feat ?? null,
    })
    // Мастерство и пассивная прибавка приходят в мастер из тех же проверок
    // классовых выборов и черты, которые он уже зовёт (`validateClassChoices`,
    // `resolveCharacterCreationFeat`).
    const classPreview = catalog.phb ? validateClassChoices(recipe.class, { ...built.classChoices, skills: recipe.class_skills, ...(built.document.character.subclass ? { subclass: built.document.character.subclass } : {}) }, {
      skill_proficiencies: [...sources.class, ...sources.species, ...sources.background, ...sources.other], tool_proficiencies: ['thieves_tools'],
    }) : null
    const feat = recipe.feat ? resolveCharacterCreationFeat(recipe.feat.id, recipe.feat.choices, {
      abilities: built.abilities, armor: [], weapons: [], skills: [], tools: [], languages: [], canCastSpells: true,
    }) : null
    const allSkills = [...new Map(catalog.classes.flatMap((entry) => entry.class_skills?.options ?? []).map((skill) => [skill.id, skill])).values()]
    const preview = skillBonusPreview({
      abilities: built.abilities, skills: allSkills, sources,
      expertise: classPreview?.ok ? classPreview.benefits.expertise : [],
      passivePerceptionBonus: feat?.ok ? feat.benefits.passive_skill_bonuses?.perception ?? 0 : 0,
    })
    assert.equal(Object.keys(preview.skills).length, Object.keys(sheet.skills).length, `${label}: все навыки`)
    for (const [id, skill] of Object.entries(sheet.skills)) {
      assert.equal(preview.skills[id]?.total, skill.total, `${label}: ${id}`)
      assert.equal(preview.skills[id]?.proficient, skill.proficient, `${label}: владение ${id}`)
    }
    assert.equal(preview.passivePerception, sheet.passive_perception, `${label}: пассивное восприятие`)
    // «Что получится на 1 уровне»: хиты, инициатива и спасброски — с теми же
    // прибавками вида, черты и класса, что видит лист.
    const entry = catalog.classes.find((option) => option.id === recipe.class)
    const level = abilityPreview({
      abilities: built.abilities, hitDie: entry.hit_die,
      savingThrows: [...new Set([...(entry.saving_throws ?? []), ...(feat?.ok ? feat.benefits.saving_throw_proficiencies ?? [] : [])])],
      hitPointBonus: Number(built.species.mechanics?.extra_hit_points_per_level ?? 0)
        + Number(feat?.ok ? feat.benefits.hit_point_maximum_bonus_per_level ?? 0 : 0)
        + Number(classPreview?.ok ? classPreview.benefits.max_hit_points_bonus_per_class_level ?? 0 : 0),
      initiativeBonus: Number(feat?.ok ? feat.benefits.initiative_bonus ?? 0 : 0),
    })
    assert.equal(level.hitPoints, sheet.hit_points.value, `${label}: хиты`)
    assert.equal(level.initiative, sheet.initiative, `${label}: инициатива`)
    for (const save of level.savingThrows) assert.equal(save.bonus, sheet.saving_throws[save.ability].total, `${label}: спасбросок ${save.ability}`)
    assert.deepEqual(level.savingThrows.map((save) => save.ability).sort(), [...sheet.saving_throw_proficiencies].sort(), `${label}: владение спасбросками`)
  }
})

test('у каждой стартовой вещи обеих редакций есть название — заглушка «Предмет» игроку не видна', () => {
  // Ревью UI-5: у мудреца кинжал в fixed_items предыстории — только
  // catalog_id, и мастер писал «Предмет». Название берётся из каталога покупок.
  let checked = 0
  for (const rulesetId of ['dnd_5e_2014', 'srd_5_2_1']) {
    const catalog = characterCreationCatalog(rulesetId)
    const wealthItems = catalog.starting_wealth?.items ?? []
    const profiles = [
      ...catalog.classes.map((entry) => [`класс ${entry.id}`, entry.starter_equipment]),
      ...(catalog.starter_equipment?.classes ?? []).map((entry) => [`класс ${entry.class_id}`, entry]),
      ...(catalog.starter_equipment?.backgrounds ?? []).map((entry) => [`предыстория ${entry.background_id}`, entry]),
    ]
    for (const [where, profile] of profiles) {
      const items = [
        ...(profile?.fixed_items ?? []),
        ...(profile?.choice_groups ?? []).flatMap((group) => group.options.flatMap((option) => option.items ?? [])),
      ]
      for (const item of items) {
        checked += 1
        assert.ok(starterItemName(item, wealthItems), `${rulesetId}, ${where}: без названия ${JSON.stringify(item)}`)
      }
    }
  }
  assert.ok(checked > 0)
  assert.equal(starterItemName({ catalog_id: 'srd_5_2_1:dagger' }, [{ id: 'srd_5_2_1:dagger', name: 'Кинжал' }]), 'Кинжал')
  assert.equal(starterItemName({ catalog_id: 'нет-такого' }, []), null)
  assert.doesNotMatch(wizard, /'Предмет'/u)
  assert.match(wizard, /const name = starterItemName\(item, catalog\.starting_wealth\?\.items \?\? \[\]\)/u)
})

test('быстрые переключатели считают выбор от текущего черновика, а не от замыкания', () => {
  // Ревью UI-5: два щелчка в одном тике — второй затирал первый.
  for (const field of ['classSkillIds', 'selectedFeatureIds', 'knownSpellIds', 'preparedSpellIds', 'purchases', 'phb']) {
    assert.doesNotMatch(wizard, new RegExp(`patch\\('${field}', [^)]*draft\\.`, 'u'), field)
  }
  assert.match(wizard, /const next = toggleBounded\(current\.classSkillIds, id, limit\)/u)
  assert.match(wizard, /const next = pick\(current\.selectedFeatureIds\)/u)
  assert.match(wizard, /const result = pick\(current\.knownSpellIds\)/u)
  assert.match(wizard, /const next = toggleBounded\(current\.preparedSpellIds, id, preparedLimit\)/u)
  assert.match(wizard, /const fresh = pointBuyStep\(\{ scores: current\.abilities/u)
  assert.match(wizard, /onUpdate=\{\(update\) => \{ setDraft\(\(current\) => \(\{ \.\.\.current, phb: update\(current\.phb\) \}\)\)/u)
  const phb = readFileSync(new URL('../src/PhbCharacterOptions.tsx', import.meta.url), 'utf8')
  assert.match(phb, /const apply = \(update: \(current: PhbCharacterOptionsValue\) => PhbCharacterOptionsValue\) => \(onUpdate \? onUpdate\(update\) : onChange\(update\(value\)\)\)/u)
  assert.doesNotMatch(phb, /toggle\(selectedExpertise|toggle\(selected, id/u)
})

test('портрет расы до загрузки показывает эмблему на тоне плитки, а не пустой квадрат', () => {
  // Ревью UI-5: до загрузки картинки карточка расы была тёмным квадратом.
  const emblems = readFileSync(new URL('../src/character-creation/emblems.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../src/character-creation.css', import.meta.url), 'utf8')
  assert.match(emblems, /const ready = settled\?\.src === src && settled\.ok/u)
  assert.match(emblems, /\{!ready && \(glyph/u)
  assert.match(emblems, /onLoad=\{\(\) => setSettled\(\{ src, ok: true \}\)\}/u)
  assert.match(emblems, /className=\{`species-art\$\{ready \? ' ready' : ''\}`\}/u)
  assert.match(css, /\.hero-wizard \.species-art img\{position:absolute;inset:0;[^}]*opacity:0\}/u)
  assert.match(css, /\.hero-wizard \.species-art\.ready img\{opacity:1\}/u)
  assert.match(css, /@media\(prefers-reduced-motion:no-preference\)\{\.hero-wizard \.species-art img\{transition:opacity/u)
})

test('после выбора расы панель подрас прокручивается в вид, а выбранная подраса подписана', () => {
  // Ревью UI-5: подраса выбирается сама, а при 1280×720 её панель была за краем.
  assert.match(wizard, /if \(choice\.subraces\.length > 0\) setSubraceReveal\(\(count\) => count \+ 1\)/u)
  assert.match(wizard, /window\.matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches/u)
  assert.match(wizard, /subracesRef\.current\?\.scrollIntoView\(\{ block: 'nearest', behavior: reduced \? 'auto' : 'smooth' \}\)/u)
  assert.match(wizard, /<section ref=\{subracesRef\} className="hw-subraces"/u)
  assert.match(wizard, /\{chosen && <>\{' '\}<span className="hw-tag accent">выбрана<\/span><\/>\}/u)
})

test('инструмент в наборе предыстории по умолчанию совпадает с инструментом владения', () => {
  const groups = [{ id: 'musical-instrument', count: 1, options: [{ id: 'bagpipes' }, { id: 'drum' }, { id: 'lute' }, { id: 'gladiator-trident' }] }]
  // Выбор предыстории: первый вариант списка уступает инструменту владения.
  assert.deepEqual(alignBackgroundEquipmentWithTools(groups, { 'musical-instrument': ['bagpipes'] }, [], ['lute']), { 'musical-instrument': ['lute'] })
  // Смена владения тянет за собой вещь, пока игрок её не выбирал сам.
  assert.deepEqual(alignBackgroundEquipmentWithTools(groups, { 'musical-instrument': ['lute'] }, ['lute'], ['drum']), { 'musical-instrument': ['drum'] })
  // Явный выбор игрока (не первый вариант и не прежнее владение) остаётся.
  assert.deepEqual(alignBackgroundEquipmentWithTools(groups, { 'musical-instrument': ['gladiator-trident'] }, ['lute'], ['drum']), { 'musical-instrument': ['gladiator-trident'] })
  // Владение вне вариантов группы и группы с несколькими выборами не трогаются.
  assert.deepEqual(alignBackgroundEquipmentWithTools(groups, { 'musical-instrument': ['bagpipes'] }, [], ['smiths_tools']), { 'musical-instrument': ['bagpipes'] })
  const pair = [{ id: 'kit', count: 2, options: [{ id: 'bagpipes' }, { id: 'lute' }] }]
  assert.deepEqual(alignBackgroundEquipmentWithTools(pair, { kit: ['bagpipes', 'lute'] }, [], ['lute']), { kit: ['bagpipes', 'lute'] })
  assert.deepEqual(alignBackgroundEquipmentWithTools(undefined, {}, [], ['lute']), {})
})

test('скорость при создании учитывает только надетую броню, порог Силы и особенности героя', async () => {
  const { creationSpeed } = await import('../src/character-creation-draft.mjs')
  const armor = { equipped: true, strength_requirement: 13 }
  const input = { base: 30, strength: 12, items: [armor] }
  assert.equal(creationSpeed(input), 20)
  assert.equal(creationSpeed({ ...input, strength: 13 }), 30)
  assert.equal(creationSpeed({ ...input, base: 25, ignorePenalty: true }), 25)
  assert.equal(creationSpeed({ ...input, bonus: 10 }), 30)
  assert.equal(creationSpeed({ ...input, items: [{ ...armor, equipped: false }] }), 30)
})

test('кобольд получает навык только от Хитрости, расовый заговор сохраняет выбранную характеристику', async () => {
  const { chosenSpeciesSkills } = await import('../src/character-creation-draft.mjs')
  const { characterCreationPolicyFor, speciesBenefitsFor } = await import('../server/character-creation-catalog.mjs')
  const rules = 'dnd_5e_2014'
  const species = characterCreationPolicyFor(rules).species_options.find((option) => option.id === 'kobold')
  const groups = species.choice_groups
  const choices = { language: ['orc'], 'kobold-legacy': ['medicine'] }
  assert.deepEqual(chosenSpeciesSkills(groups, choices), ['medicine'])
  assert.deepEqual(speciesBenefitsFor('kobold', rules, choices).skill_proficiencies, ['medicine'])
  choices['kobold-legacy'] = ['fire-bolt-wis']
  assert.deepEqual(chosenSpeciesSkills(groups, choices), [])
  assert.equal(speciesBenefitsFor('kobold', rules, choices).innate_spells[0].ability, 'wis')
  choices['kobold-legacy'] = ['fire-bolt-str']
  assert.equal(speciesBenefitsFor('kobold', rules, choices), null)
})
