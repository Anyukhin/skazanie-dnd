import { readFileSync } from 'node:fs'
import { isOptionalFeatureSelected } from './character-progression.mjs'
import { CLASS_RESOURCES_2024_POLICY_ID, DND_2014_RULESET_ID } from './ruleset-config.mjs'
import { wildShapeFormsFor } from './wild-shape.mjs'

const twinnedSpells = JSON.parse(readFileSync(new URL('../rust/crates/sk-combat-content/src/twinned_spells.json', import.meta.url), 'utf8'))
const catalogPayload = JSON.parse(readFileSync(new URL('../data/dndsu-class-actions-1-12.json', import.meta.url), 'utf8'))
// Служебные хвосты описаний dnd.su латиницей («лимит: proficiency»,
// «состояние: incapacitated») переводятся при загрузке; тот же словарь —
// в `src/combat-actions.ts` (плейтест 2026-10-07).
const CATALOG_DESCRIPTION_TERMS = [
  [/лимит: proficiency/gu, 'лимит: бонус мастерства'],
  [/лимит: ability/gu, 'лимит: модификатор характеристики'],
  [/ · состояние: feature-movement/gu, ''],
  [/состояние: charmed/gu, 'состояние: «Очарованный»'],
  [/состояние: frightened/gu, 'состояние: «Испуганный»'],
  [/состояние: incapacitated/gu, 'состояние: «Недееспособный»'],
  [/состояние: poisoned/gu, 'состояние: «Отравленный»'],
  [/состояние: restrained/gu, 'состояние: «Опутанный»'],
  [/состояние: unconscious/gu, 'состояние: «Бессознательный»'],
]
const readableCatalogDescription = (value) => CATALOG_DESCRIPTION_TERMS
  .reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), String(value ?? ''))
const GENERATED_CLASSES = new Map(catalogPayload.classes.map((entry) => [entry.classKey, Object.freeze({
  ...entry,
  actions: (entry.actions ?? []).map((action) => ({ ...action, description: readableCatalogDescription(action.description) })),
})]))

const clone = (value) => structuredClone(value)
const roleText = (actor) => `${actor?.role ?? ''} ${actor?.class ?? ''} ${actor?.characterClass ?? ''}`.toLowerCase()
// Названия действий нормализуются для каждого героя на каждом событии, а их
// набор конечен — каталог классов. Чистая функция строки запоминается.
const NORMALIZED_NAMES = new Map()
const normalizedName = (value) => {
  const source = String(value ?? '')
  let result = NORMALIZED_NAMES.get(source)
  if (result === undefined) {
    result = source.toLowerCase().replace(/ё/gu, 'е').replace(/[^a-zа-я0-9]+/giu, ' ').trim()
    if (NORMALIZED_NAMES.size >= 10_000) NORMALIZED_NAMES.clear()
    NORMALIZED_NAMES.set(source, result)
  }
  return result
}

const CLASS_URL = Object.freeze({
  barbarian: 'https://www.dnd.su/class/87-barbarian/', bard: 'https://www.dnd.su/class/88-bard/', cleric: 'https://www.dnd.su/class/89-cleric/',
  druid: 'https://www.dnd.su/class/90-druid/', fighter: 'https://www.dnd.su/class/91-fighter/', monk: 'https://www.dnd.su/class/93-monk/',
  paladin: 'https://www.dnd.su/class/94-paladin/', ranger: 'https://www.dnd.su/class/97-ranger/', rogue: 'https://www.dnd.su/class/99-rogue/',
  sorcerer: 'https://www.dnd.su/class/101-sorcerer/', warlock: 'https://www.dnd.su/class/104-warlock/', wizard: 'https://www.dnd.su/class/105-wizard/',
})

const VERIFIED_ACTION_EFFECTS = new Set(['stand_up', 'break_free', 'steady_nerves', 'extinguish_flames', 'dash', 'check', 'contest', 'heal', 'weapon_attack', 'cleanse', 'restore_action', 'stabilize', 'first_aid', 'awaken'])
const DEFAULT_PARTIAL_ACTION_NOTE = 'Сервер исполняет только формализованную часть способности; остальные свойства пока представлены маркером.'
const action = (id, name, options = {}) => {
  const effectKind = options.effect?.kind
  const mechanicsSupport = options.mechanicsSupport
    ?? (effectKind === 'special' ? 'ruling-only' : VERIFIED_ACTION_EFFECTS.has(effectKind) ? 'verified' : 'partial')
  return Object.freeze({
    id, name, category: 'class', target: 'self', actionType: 'action', range: 0, minimumLevel: 1,
    ...options, mechanicsSupport,
    ...((options.supportNote || mechanicsSupport === 'partial') ? { supportNote: options.supportNote ?? DEFAULT_PARTIAL_ACTION_NOTE } : {}),
  })
}

const COMMON_ACTIONS = Object.freeze([
  // Бой двумя оружиями (PHB 2014): бонусным действием после действия Атака —
  // удар лёгким оружием второй руки; модификатор характеристики к урону — только
  // со стилем «Сражение двумя оружиями» (или если он отрицательный).
  action('offhand-attack', 'Атака второй рукой', { category: 'common', target: 'enemy', actionType: 'bonus_action', range: 5, requiresOffHandWeapon: true, description: 'Бонусным действием после действия Атака ударить лёгким оружием второй руки. Модификатор характеристики к урону — только со стилем «Сражение двумя оружиями».', effect: { kind: 'weapon_attack', attacks: 1, offHand: true } }),
  action('stand-up', 'Встать', { category: 'common', actionType: 'free', description: 'Потратить половину скорости текущего хода и прекратить состояние «сбит с ног».', effect: { kind: 'stand_up' } }),
  action('break-free', 'Высвободиться', { category: 'common', description: 'Действием совершить проверку Силы против Сл удерживающего эффекта и прекратить опутывание.', effect: { kind: 'break_free' } }),
  action('steady-nerves', 'Совладать с собой', { category: 'common', description: 'Действием совершить проверку Мудрости против Сл «Гневной кары» и прекратить испуг либо спасбросок против заклинания, которое позволяет вырваться действием («Неудержимая пляска Отто»).', effect: { kind: 'steady_nerves' } }),
  action('extinguish-self', 'Потушить пламя', { category: 'common', description: 'Действием сбить с себя пламя — «Пылающей кары» или алхимического огня.', effect: { kind: 'extinguish_flames' } }),
  action('extinguish-ally', 'Потушить союзника', { category: 'common', target: 'ally', range: 5, description: 'Действием сбить пламя с существа в пределах 5 футов — «Пылающей кары» или алхимического огня.', effect: { kind: 'extinguish_flames' } }),
  action('expeditious-retreat-dash', 'Стремительный рывок', { category: 'common', actionType: 'bonus_action', description: 'Пока активно «Поспешное отступление», совершить Рывок бонусным действием.', effect: { kind: 'dash' } }),
  action('dash', 'Рывок', { category: 'common', description: 'Дополнительное перемещение, равное скорости, до конца хода.', effect: { kind: 'dash' } }),
  action('disengage', 'Отход', { category: 'common', description: 'Перемещение не провоцирует атак по возможности до конца хода.', effect: { kind: 'condition', condition: 'disengaged', duration: 'until-next-turn' } }),
  action('dodge', 'Уклонение', { category: 'common', description: 'Атаки по вам совершаются с помехой до начала следующего хода.', effect: { kind: 'condition', condition: 'dodging', duration: 'until-next-turn' } }),
  action('hide', 'Засада', { category: 'common', description: 'Проверка Ловкости (Скрытность), чтобы получить преимущество из укрытия.', effect: { kind: 'check', ability: 'dex', skill: 'stealth' } }),
    action('help', 'Помощь', { category: 'common', target: 'ally', range: 5, description: 'Союзник получает преимущество на следующую атаку.', effect: { kind: 'condition', condition: 'helped', duration: 'until-used' } }),
  action('awaken', 'Разбудить', { category: 'common', target: 'ally', range: 5,
    description: 'Действием разбудить союзника рядом. Снимает с него «Усыпление» или «Гипнотический узор», если выбранный эффект принадлежит этому заклинанию.',
    effect: { kind: 'awaken', spellChoices: ['sleep', 'hypnotic-pattern'] } }),
    action('stabilize', 'Стабилизировать', { category: 'common', target: 'ally', range: 5, description: 'Проверка Мудрости (Медицина) СЛ 10, чтобы стабилизировать союзника с 0 ОЗ.', effect: { kind: 'stabilize', ability: 'wis', skill: 'medicine', difficulty: 10 } }),
    action('first-aid', 'Первая помощь', { category: 'common', target: 'creature', range: 5, description: 'Проверка Мудрости (Медицина) СЛ 10, чтобы привести нокаутированное существо в сознание.', effect: { kind: 'first_aid', ability: 'wis', skill: 'medicine', difficulty: 10 } }),
  action('grapple', 'Захват', { category: 'common', target: 'enemy', range: 5, description: 'Состязание Атлетики против Атлетики или Акробатики; при успехе цель схвачена.', effect: { kind: 'contest', condition: 'grappled' } }),
  action('shove', 'Толчок', { category: 'common', target: 'enemy', range: 5, description: 'Состязание Силы; при успехе цель сбита с ног.', effect: { kind: 'contest', condition: 'prone' } }),
  action('ready', 'Подготовка', { category: 'common', description: 'Подготовить действие и сохранить реакцию для указанного условия.', mechanicsSupport: 'partial', supportNote: 'Сервер фиксирует подготовку до следующего хода; настройка условия и автоматический запуск реакции пока не реализованы.', effect: { kind: 'condition', condition: 'readied', duration: 'until-next-turn' } }),
  action('search', 'Поиск', { category: 'common', description: 'Проверка Мудрости (Восприятие) для обнаружения скрытых целей и деталей.', effect: { kind: 'check', ability: 'wis', skill: 'perception' } }),
  action('use-object', 'Использовать предмет', { category: 'common', description: 'Взаимодействовать с немагическим предметом в бою.', effect: { kind: 'special' } }),
  action('ready-action', 'Готовность', {
    category: 'common',
    description: 'Потратить действие, чтобы заготовить атаку оружием или заклинание и выпустить его реакцией, когда сработает выбранный триггер.',
    effect: { kind: 'ready_action', triggers: ['enemy-approaches', 'enemy-casts-spell'] },
    mechanicsSupport: 'partial',
    supportNote: 'Заготавливается атака оружием или заклинание с временем накладывания «действие»: ячейка тратится сразу, магия держится концентрацией. Триггеров два и оба распознаёт сервер — враг подошёл вплотную или начал творить заклинание; произвольное «воспринимаемое обстоятельство» из редакции не исполняется.',
  }),
])

const CLASS_ACTIONS = Object.freeze({
  barbarian: Object.freeze([
    action('rage', 'Ярость', { actionType: 'bonus_action', resource: 'rage', description: 'Сопротивление физическому урону и бонус к урону атак Силой.', effect: { kind: 'condition', condition: 'raging', duration: 'rounds:10' } }),
    action('reckless-attack', 'Безрассудная атака', { actionType: 'free', minimumLevel: 2, description: 'Преимущество на атаки Силой, но атаки по вам тоже с преимуществом.', effect: { kind: 'condition', condition: 'reckless', duration: 'until-next-turn' } }),
    action('extra-attack', 'Дополнительная атака', { target: 'enemy', range: 600, minimumLevel: 5, requiresWeapon: true, description: 'Дважды атаковать оружием действием Атака.', effect: { kind: 'weapon_attack', attacks: 2 } }),
    action('instinctive-pounce', 'Инстинктивный бросок', { actionType: 'free', minimumLevel: 7, description: 'При входе в ярость переместиться на половину скорости.', effect: { kind: 'dash', multiplier: .5 } }),
  ]),
  bard: Object.freeze([
    action('bardic-inspiration', 'Вдохновение барда', { target: 'ally', actionType: 'bonus_action', range: 60, resource: 'bardic_inspiration', description: 'Союзник получает кость вдохновения (к6, с 5-го уровня к8, с 10-го к10): она сама прибавляется к его проваленной атаке, проверке или спасброску — как в BG3 — и тратится.', effect: { kind: 'condition', condition: 'bardic-inspiration', duration: 'rounds:100' } }),
    action('countercharm', 'Контрочарование', { minimumLevel: 6, description: 'Вы и союзники получаете преимущество против испуга и очарования.', effect: { kind: 'condition', condition: 'countercharm', duration: 'until-next-turn' } }),
  ]),
  cleric: Object.freeze([
    action('turn-undead', 'Изгнание нежити', { target: 'self', range: 30, minimumLevel: 2, resource: 'channel_divinity', description: 'Вся нежить в 30 футах спасается Мудростью или на минуту изгнана: бежит прочь, не атакует и не отвечает, пока не получит урон. С 5-го уровня слабая нежить уничтожается (ПО ½, с 8-го — 1).', effect: { kind: 'save', saveAbility: 'wis', condition: 'turned', duration: 'rounds:10', areaUndead: true, radius: 30 } }),
    action('divine-spark', 'Божественная искра', { target: 'ally', range: 30, minimumLevel: 2, resource: 'channel_divinity', description: 'Направить божественную силу и восстановить хиты союзнику.', effect: { kind: 'heal', dice: '1d8', ability: 'wis' } }),
    action('divine-intervention', 'Божественное вмешательство', { minimumLevel: 10, description: 'Просить божество вмешаться; шанс успеха равен уровню жреца в процентах.', effect: { kind: 'percent_check' } }),
  ]),
  druid: Object.freeze([
    action('wild-shape', 'Дикая форма', { minimumLevel: 2, resource: 'wild_shape', description: 'Действием принять облик зверя (ПО ¼ со 2-го уровня, ½ с 4-го, 1 с 8-го): его хиты, КД, скорость и атака. Повторно — вернуться в свой облик бонусным действием. В облике нельзя колдовать.', effect: { kind: 'wild_shape' } }),
    action('wild-companion', 'Дикий спутник', { minimumLevel: 2, resource: 'wild_shape', description: 'Потратить Дикую форму, чтобы призвать временного духа-спутника.', effect: { kind: 'condition', condition: 'wild-companion', duration: 'rounds:600' } }),
  ]),
  fighter: Object.freeze([
    action('second-wind', 'Второе дыхание', { actionType: 'bonus_action', resource: 'second_wind', description: 'Восстановить 1к10 + уровень хитов.', effect: { kind: 'heal', dice: '1d10', addLevel: true } }),
    action('action-surge', 'Всплеск действий', { actionType: 'free', minimumLevel: 2, resource: 'action_surge', description: 'Немедленно получить ещё одно действие.', effect: { kind: 'restore_action' } }),
    action('extra-attack', 'Дополнительная атака', { target: 'enemy', range: 600, minimumLevel: 5, requiresWeapon: true, description: 'Атаковать оружием дважды; с 11-го уровня — трижды.', effect: { kind: 'weapon_attack', attacksByLevel: { 5: 2, 11: 3 } } }),
  ]),
  monk: Object.freeze([
    action('martial-arts-strike', 'Боевые искусства', { target: 'enemy', actionType: 'bonus_action', range: 5, description: 'Совершить безоружную атаку бонусным действием.', effect: { kind: 'weapon_attack', attacks: 1, unarmed: true } }),
    action('flurry-of-blows', 'Шквал ударов', { target: 'enemy', actionType: 'bonus_action', range: 5, minimumLevel: 2, resource: 'ki', description: 'Потратить 1 ци и совершить две безоружные атаки.', effect: { kind: 'weapon_attack', attacks: 2, unarmed: true } }),
    action('extra-attack', 'Дополнительная атака', { target: 'enemy', range: 600, minimumLevel: 5, requiresWeapon: true, description: 'Дважды атаковать оружием действием Атака.', effect: { kind: 'weapon_attack', attacks: 2 } }),
    action('patient-defense', 'Терпеливая оборона', { actionType: 'bonus_action', minimumLevel: 2, resource: 'ki', description: 'Потратить 1 ци и использовать Уклонение.', effect: { kind: 'condition', condition: 'dodging', duration: 'until-next-turn' } }),
    action('step-of-the-wind', 'Шаг ветра', { actionType: 'bonus_action', minimumLevel: 2, resource: 'ki', description: 'Потратить 1 ци: Рывок и Отход, дальность прыжка удваивается.', effect: { kind: 'dash', addCondition: 'disengaged' } }),
    action('quickened-healing', 'Быстрое исцеление', { actionType: 'action', minimumLevel: 4, resource: 'ki', cost: 2, description: 'Потратить 2 ци и восстановить кость боевых искусств + мастерство хитов.', effect: { kind: 'heal', dice: '1d6', addProficiency: true } }),
    action('stunning-strike', 'Ошеломляющий удар', { target: 'enemy', range: 5, minimumLevel: 5, resource: 'ki', requiresWeapon: true, description: 'Атака; при попадании — 1 ци, и цель спасается Телосложением против СЛ ци (8 + мастерство + Мудрость) или ошеломлена до конца вашего следующего хода. Промах ци не тратит.', effect: { kind: 'weapon_attack', attacks: 1, saveAbility: 'con', saveDcAbility: 'wis', condition: 'stunned' } }),
    action('stillness-of-mind', 'Спокойствие разума', { minimumLevel: 7, description: 'Завершить на себе один эффект испуга или очарования.', effect: { kind: 'cleanse', conditions: ['frightened', 'charmed'] } }),
  ]),
  paladin: Object.freeze([
    action('divine-sense', 'Божественное чувство', { resource: 'divine_sense', description: 'Обнаружить небожителей, исчадий и нежить в пределах 60 футов.', effect: { kind: 'condition', condition: 'divine-sense', duration: 'until-next-turn' } }),
    action('lay-on-hands', 'Наложение рук', { target: 'ally', range: 5, resource: 'lay_on_hands', cost: 5, description: 'Восстановить хиты из запаса целительной силы (5 × уровень паладина): сколько не хватает цели или сколько указано, но не больше остатка запаса.', effect: { kind: 'heal', amount: 5, fromPool: true } }),
    action('divine-smite', 'Божественная кара', { target: 'enemy', range: 5, minimumLevel: 2, resource: 'spell_slots_1', requiresWeapon: true, description: 'Атака оружием ближнего боя; при попадании тратится ячейка: 2к8 излучением за 1-й круг и 1к8 за каждый круг выше (не больше 5к8), ещё 1к8 по нежити и исчадиям. Промах ячейку не тратит.', effect: { kind: 'weapon_attack', attacks: 1, divineSmite: true } }),
    action('extra-attack', 'Дополнительная атака', { target: 'enemy', range: 600, minimumLevel: 5, requiresWeapon: true, description: 'Дважды атаковать оружием действием Атака.', effect: { kind: 'weapon_attack', attacks: 2 } }),
  ]),
  ranger: Object.freeze([
    action('favored-foe', 'Избранный враг', { target: 'enemy', actionType: 'free', resource: 'favored_foe', concentration: true, description: 'Пометить цель после попадания и наносить ей дополнительный урон.', effect: { kind: 'condition', condition: 'favored-foe', duration: 'concentration' } }),
    action('hunters-mark', 'Метка охотника', { target: 'enemy', actionType: 'bonus_action', range: 90, resource: 'spell_slots_1', concentration: true, minimumLevel: 2, description: 'Пометить врага: атаки оружием наносят дополнительно 1к6 урона.', effect: { kind: 'condition', condition: 'hunters-mark', duration: 'concentration' } }),
    action('extra-attack', 'Дополнительная атака', { target: 'enemy', range: 600, minimumLevel: 5, requiresWeapon: true, description: 'Дважды атаковать оружием действием Атака.', effect: { kind: 'weapon_attack', attacks: 2 } }),
    action('hide-in-plain-sight', 'Маскировка', { minimumLevel: 10, description: 'Замаскироваться в природном окружении и получить усиленную скрытность.', effect: { kind: 'condition', condition: 'camouflaged', duration: 'rounds:100' } }),
  ]),
  rogue: Object.freeze([
    action('sneak-attack', 'Коварная атака', {
      actionType: 'free',
      mechanicsSupport: 'ruling-only',
      supportNote: 'Это не отдельная атака. Включите «Коварную атаку» в параметрах обычной атаки подходящим оружием; сервер проверит преимущество или союзника рядом с целью.',
      description: 'Памятка: один раз за ход добавить урон к уже попавшей атаке дальнобойным оружием или оружием со свойством finesse.',
      effect: { kind: 'special', rider: 'sneak_attack', commandOption: 'sneak_attack' },
    }),
    action('cunning-dash', 'Хитрое действие: Рывок', { actionType: 'bonus_action', minimumLevel: 2, description: 'Использовать Рывок бонусным действием.', effect: { kind: 'dash' } }),
    action('cunning-disengage', 'Хитрое действие: Отход', { actionType: 'bonus_action', minimumLevel: 2, description: 'Использовать Отход бонусным действием.', effect: { kind: 'condition', condition: 'disengaged', duration: 'until-next-turn' } }),
    action('cunning-hide', 'Хитрое действие: Засада', { actionType: 'bonus_action', minimumLevel: 2, description: 'Использовать Засаду бонусным действием.', effect: { kind: 'check', ability: 'dex', skill: 'stealth' } }),
    action('steady-aim', 'Верный прицел', { actionType: 'bonus_action', minimumLevel: 3, description: 'Не двигаться и получить преимущество на следующую атаку.', effect: { kind: 'condition', condition: 'steady-aim', duration: 'until-used' } }),
    action('uncanny-dodge', 'Невероятное уклонение', { actionType: 'reaction', minimumLevel: 5, description: 'Реакцией уменьшить урон видимой атаки вдвое.', effect: { kind: 'condition', condition: 'uncanny-dodge', duration: 'until-used' } }),
  ]),
  sorcerer: Object.freeze([
    action('font-of-magic', 'Источник магии', { actionType: 'bonus_action', minimumLevel: 2, resource: 'sorcery_points', cost: 2, description: 'Бонусным действием создать ячейку из чародейских очков (1-й круг — 2 очка, 2-й — 3, 3-й — 5, 4-й — 6, 5-й — 7) или перевести ячейку в очки по её кругу.', effect: { kind: 'restore_resource', resource: 'spell_slots_1', amount: 1 } }),
    action('careful-spell', 'Аккуратное заклинание', { actionType: 'free', minimumLevel: 3, resource: 'sorcery_points', description: 'Союзники в области следующего заклинания автоматически преуспевают в спасброске.', effect: { kind: 'condition', condition: 'metamagic-careful', duration: 'until-used' } }),
    action('distant-spell', 'Далёкое заклинание', { actionType: 'free', minimumLevel: 3, resource: 'sorcery_points', description: 'Удвоить дальность следующего заклинания.', effect: { kind: 'condition', condition: 'metamagic-distant', duration: 'until-used' } }),
    action('empowered-spell', 'Непреодолимое заклинание', { actionType: 'free', minimumLevel: 3, resource: 'sorcery_points', description: 'Перебросить часть костей урона следующего заклинания.', effect: { kind: 'condition', condition: 'metamagic-empowered', duration: 'until-used' } }),
    action('extended-spell', 'Продлённое заклинание', { actionType: 'free', minimumLevel: 3, resource: 'sorcery_points', description: 'Удвоить длительность следующего заклинания.', effect: { kind: 'condition', condition: 'metamagic-extended', duration: 'until-used' } }),
    action('quickened-spell', 'Ускоренное заклинание', { actionType: 'free', minimumLevel: 3, resource: 'sorcery_points', cost: 2, description: 'Следующее заклинание с действием накладывается бонусным действием.', effect: { kind: 'condition', condition: 'metamagic-quickened', duration: 'until-used' } }),
    action('heightened-spell', 'Усиленное заклинание', { actionType: 'free', minimumLevel: 3, resource: 'sorcery_points', cost: 3, description: 'Первая цель следующего заклинания спасается с помехой.', effect: { kind: 'condition', condition: 'metamagic-heightened', duration: 'until-used' } }),
    action('twinned-spell', 'Удвоенное заклинание', { actionType: 'free', minimumLevel: 3, resource: 'sorcery_points', cost: 1, mechanicsSupport: 'partial', supportNote: 'Только поддержанные одноцелевые заклинания 2014 года. Выберите двух разных видимых существ.', description: 'Удвойте заклинание при выборе целей. Стоимость в очках чародейства равна кругу ячейки, для заговора — 1.', effect: { kind: 'twinned_spell', spell_ids: twinnedSpells } }),
    action('subtle-spell', 'Неуловимое заклинание', { actionType: 'free', minimumLevel: 3, resource: 'sorcery_points', description: 'Следующее заклинание не требует вербального и соматического компонентов.', effect: { kind: 'condition', condition: 'metamagic-subtle', duration: 'until-used' } }),
    action('seeking-spell', 'Ищущее заклинание', { actionType: 'free', minimumLevel: 3, resource: 'sorcery_points', cost: 2, description: 'Перебросить промах атакой заклинанием.', effect: { kind: 'condition', condition: 'metamagic-seeking', duration: 'until-used' } }),
    action('transmuted-spell', 'Преобразованное заклинание', { actionType: 'free', minimumLevel: 3, resource: 'sorcery_points', description: 'Изменить стихийный тип урона следующего заклинания.', effect: { kind: 'condition', condition: 'metamagic-transmuted', duration: 'until-used' } }),
  ]),
  warlock: Object.freeze([
    action('pact-blade', 'Оружие договора', { minimumLevel: 3, description: 'Создать или призвать оружие договора.', effect: { kind: 'condition', condition: 'pact-weapon', duration: 'rounds:600' } }),
    action('pact-chain', 'Спутник договора', { minimumLevel: 3, description: 'Призвать особого фамильяра договора Цепи.', effect: { kind: 'condition', condition: 'pact-familiar', duration: 'rounds:600' } }),
    action('pact-tome', 'Книга Теней', { minimumLevel: 3, description: 'Открыть заговоры и ритуалы дара Книги.', effect: { kind: 'condition', condition: 'book-of-shadows', duration: null } }),
    action('pact-talisman', 'Талисман договора', { minimumLevel: 3, description: 'Наделить владельца талисмана поддержкой покровителя.', effect: { kind: 'condition', condition: 'pact-talisman', duration: null } }),
  ]),
  wizard: Object.freeze([
    action('arcane-recovery', 'Магическое восстановление', { resource: 'arcane_recovery', description: 'После короткого отдыха восстановить ячейки суммарным уровнем до половины уровня волшебника.', effect: { kind: 'restore_resource', resource: 'spell_slots_1', amount: 1 } }),
  ]),
})

const MANEUVERS = Object.freeze([
  ['trip-attack', 'Подсекающая атака', 'action', 'enemy', { saveAbility: 'str', condition: 'prone' }],
  ['menacing-attack', 'Устрашающая атака', 'action', 'enemy', { saveAbility: 'wis', condition: 'frightened' }],
  ['disarming-attack', 'Обезоруживающая атака', 'action', 'enemy', { saveAbility: 'str', condition: 'disarmed' }],
  ['distracting-strike', 'Отвлекающий удар', 'action', 'enemy', { condition: 'distracted' }],
  ['goading-attack', 'Провоцирующая атака', 'action', 'enemy', { saveAbility: 'wis', condition: 'goaded' }],
  ['lunging-attack', 'Выпад', 'action', 'enemy', {}],
  ['maneuvering-attack', 'Маневрирующая атака', 'action', 'enemy', { condition: 'maneuvered' }],
  ['pushing-attack', 'Толкающая атака', 'action', 'enemy', { saveAbility: 'str', condition: 'pushed' }],
  ['sweeping-attack', 'Размашистая атака', 'action', 'enemy', {}],
  ['precision-attack', 'Точная атака', 'free', 'self', { condition: 'precision-attack' }],
  ['feinting-attack', 'Финт', 'bonus_action', 'enemy', { condition: 'feinted' }],
  ['rally', 'Воодушевление', 'bonus_action', 'ally', { heal: true }],
  ['parry', 'Парирование', 'reaction', 'self', { condition: 'parrying' }],
  ['riposte', 'Ответный удар', 'reaction', 'enemy', {}],
  ['brace', 'Удержание позиции', 'reaction', 'enemy', {}],
  ['quick-toss', 'Быстрый бросок', 'bonus_action', 'enemy', {}],
  ['grappling-strike', 'Захватывающий удар', 'bonus_action', 'enemy', { condition: 'grappled' }],
  ['bait-and-switch', 'Обман и смена', 'free', 'ally', { condition: 'guarded' }],
  ['evasive-footwork', 'Уклонение ногами', 'free', 'self', { condition: 'evasive-footwork' }],
].map(([id, name, actionType, target, extra]) => action(id, name, { actionType, target, range: target === 'self' ? 0 : target === 'ally' ? 5 : 600, minimumLevel: 3, resource: 'superiority_dice', requiresWeapon: target === 'enemy' && actionType === 'action', description: target === 'enemy' && actionType === 'action' ? 'Манёвр мастера боевых искусств: одна из атак действия «Атака»; кость превосходства тратится только при попадании.' : 'Манёвр мастера боевых искусств; расходует кость превосходства.', effect: extra.heal ? { kind: 'heal', dice: '1d8', ability: 'cha' } : target === 'enemy' ? { kind: 'weapon_attack', attacks: 1, extraDamage: '1d8', ...extra } : { kind: 'condition', condition: extra.condition, duration: 'until-next-turn' } })))

function actorClass(actor) {
  const role = roleText(actor)
  for (const [key, pattern] of [
    ['barbarian', /варвар|barbarian/u], ['bard', /бард|bard/u], ['cleric', /жрец|cleric/u], ['druid', /друид|druid/u],
    ['fighter', /воин|fighter/u], ['monk', /монах|monk/u], ['paladin', /паладин|paladin/u], ['ranger', /следопыт|ranger/u],
    ['rogue', /плут|разбойник|rogue/u], ['sorcerer', /чарод|sorcer/u], ['warlock', /колдун|warlock/u], ['wizard', /волшеб|wizard|маг\b/u],
  ]) if (pattern.test(role)) return key
  return null
}

function actorSubclass(actor, classKey) {
  const selected = normalizedName(actor?.subclass ?? actor?.subClass ?? actor?.archetype)
  const catalog = GENERATED_CLASSES.get(classKey)
  if (!catalog) return null
  if (selected) {
    return catalog.subclasses.find((entry) => normalizedName(entry.id) === selected || normalizedName(entry.name) === selected)?.name ?? null
  }
  const role = normalizedName(roleText(actor))
  return catalog.subclasses.find((entry) => role.includes(normalizedName(entry.name)))?.name ?? null
}

function generatedActionsFor(classKey, subclass) {
  const catalog = GENERATED_CLASSES.get(classKey)
  if (!catalog) return []
  const selected = normalizedName(subclass)
  return catalog.actions
    .filter((entry) => !entry.subclass || normalizedName(entry.subclass) === selected)
    .map((entry) => ({
      // Внутренние потребители только читают запись; наружу копию выдаёт combatActionsFor.
      ...entry,
      mechanicsSupport: entry.effect?.kind === 'special' ? 'ruling-only' : 'heuristic',
      resource: entry.uses ? `feature_${entry.id}` : undefined,
      cost: entry.uses ? 1 : undefined,
    }))
}

export function combatSubclassOptionsFor(actor) {
  const classKey = actorClass(actor)
  const catalog = GENERATED_CLASSES.get(classKey)
  if (!catalog) return []
  return catalog.subclasses.map((entry) => clone(entry))
}

export function normalizedCombatSubclassFor(actor) {
  const classKey = actorClass(actor)
  const catalog = GENERATED_CLASSES.get(classKey)
  if (!catalog || Math.max(1, Math.min(12, Number(actor?.level) || 1)) < Number(catalog.subclassLevel ?? 1)) return null
  return actorSubclass(actor, classKey)
}

/**
 * Каталожная запись может повторять curated-умение PHB по имени. Список
 * действий уже оставляет curated-запись; ресурсы обязаны принять то же решение,
 * иначе рядом с настоящим пулом рождается недостижимый `feature_*`.
 */
/**
 * Исполнимые умения подклассов под id каталога dnd.su — тем же, под которым у
 * них рисунок; каталожная запись с тем же id из списка уходит. Разбор каталога
 * местами неточен (Священное оружие там — «реакция со спасброском»), поэтому
 * профиль задан здесь по PHB 2014, в духе BG3.
 */
const SUBCLASS_ACTIONS = Object.freeze({
  [normalizedName('Путь берсерка')]: Object.freeze([
    action('barbarian-put-berserka-beshenstvo', 'Бешенство', { target: 'enemy', actionType: 'bonus_action', range: 5, minimumLevel: 3, requiresWeapon: true, requiresCondition: 'raging', description: 'В ярости — бонусным действием ещё одна атака оружием ближнего боя (как в BG3; истощения после ярости нет).', effect: { kind: 'weapon_attack', attacks: 1 } }),
  ]),
  [normalizedName('Клятва преданности')]: Object.freeze([
    action('paladin-klyatva-predannosti-bozhestvennyy-kanal', 'Священное оружие', { target: 'self', minimumLevel: 3, resource: 'channel_divinity', description: 'Божественный канал: на минуту оружие светится, считается магическим и прибавляет модификатор Харизмы (не меньше +1) к броскам атаки.', effect: { kind: 'condition', condition: 'sacred-weapon', duration: 'rounds:10' } }),
  ]),
  [normalizedName('Круг луны')]: Object.freeze([
    action('wild-shape', 'Дикая форма', { actionType: 'bonus_action', minimumLevel: 2, resource: 'wild_shape', description: 'Боевой дикий облик: бонусным действием принять облик зверя (ПО 1 со 2-го уровня, с 6-го — уровень / 3): его хиты, КД, скорость и атака. Повторно — вернуться в свой облик. В облике нельзя колдовать.', effect: { kind: 'wild_shape' } }),
    action('druid-krug-luny-boevoy-dikiy-oblik', 'Целебный облик', { actionType: 'bonus_action', minimumLevel: 2, description: 'В диком облике бонусным действием потратить ячейку заклинаний и восстановить 1к8 хитов за каждый её круг.', effect: { kind: 'wild_shape_heal' } }),
  ]),
  // Острое словцо: реакция на бросок атаки врага. Окно открывает Rules
  // Engine (`allyAttackReactionFor`); вне окна действия нет.
  [normalizedName('Коллегия знаний')]: Object.freeze([
    action('bard-kollegiya-znaniy-ostroe-slovtso', 'Острое словцо', { actionType: 'reaction', target: 'self', minimumLevel: 3, resource: 'bardic_inspiration', description: 'Реакцией, когда враг в 60 футах попадает броском атаки по герою, вычесть из броска кость Вдохновения барда — удар может сорваться. Тратит одно Вдохновение.', effect: { kind: 'ally_attack_reaction', reaction: 'cutting-words' } }),
  ]),
  [normalizedName('Путь открытой ладони')]: Object.freeze([
    action('monk-put-otkrytoy-ladoni-tehniki-otkrytoy-ladoni', 'Шквал открытой ладони', { target: 'enemy', actionType: 'bonus_action', range: 5, minimumLevel: 3, resource: 'ki', description: 'Шквал ударов: 1 ци, две безоружные атаки; каждое попадание — спасбросок Ловкости против СЛ ци, иначе цель сбита с ног.', effect: { kind: 'weapon_attack', attacks: 2, unarmed: true, saveAbility: 'dex', saveDcAbility: 'wis', condition: 'prone', conditionDuration: 'none' } }),
  ]),
})

function curatedActionsFor(actor, classKey, subclass) {
  // Умение подкласса с тем же id заменяет умение класса (Боевой дикий облик
  // Круга луны — та же «Дикая форма», только бонусным действием).
  const subclassActions = ownEntry(SUBCLASS_ACTIONS, normalizedName(subclass)) ?? []
  const subclassIds = new Set(subclassActions.map((entry) => entry.id))
  const curated = classKey
    ? [
      ...(CLASS_ACTIONS[classKey] ?? []).filter((entry) => !subclassIds.has(entry.id)),
      ...(classKey === 'fighter' && normalizedName(subclass) === normalizedName('Мастер боевых искусств') ? MANEUVERS : []),
      ...subclassActions,
    ]
    : []
  return curated.filter((entry) => isOptionalFeatureSelected(actor, entry.id))
}

function curatedActionNamesFor(curated) {
  return new Set(curated.map((entry) => normalizedName(entry.name)))
}

/**
 * Каталожная «шапка» умения, чей запас уже ведёт curated-пул под другим
 * именем. «Божественный канал» dnd.su — не действие, а счётчик «Изгнания
 * нежити» и «Божественной искры», которые тратят `channel_divinity`; его
 * собственный `feature_*` был вторым, недостижимым запасом — в бою жрец видел
 * «1/1» и «3/3» (плейтест 2026-10-03).
 */
const GENERATED_POOLS_OWNED_BY_CURATED = Object.freeze({
  'cleric-bozhestvennyy-kanal': 'channel_divinity',
})

/**
 * Каталожные умения, которые Rules Engine играет пассивно: плитки у них нет.
 * «Добыча охотника» dnd.su собралась реакцией с лечением 1к8 по противнику;
 * в игре это «Убийца колоссов» — лишняя к8 по раненой цели раз в ход, как
 * выбор по умолчанию в BG3 (`colossusSlayerReady` в rules-engine).
 */
const PASSIVE_GENERATED_ACTION_IDS = new Set(['ranger-ohotnik-dobycha-ohotnika'])

/**
 * Боевой стиль «Защита» (PHB 2014): реакцией, со щитом, помеха на атаку
 * врага по союзнику в 5 футах. Каталожная «Защита» dnd.su была особым
 * эффектом без исполнителя; здесь — то же id, только при выбранном стиле.
 */
const PROTECTION_STYLE_ACTIONS = Object.freeze(['fighter', 'paladin'].map((classKey) => action(`${classKey}-zaschita`, 'Защита', {
  actionType: 'reaction', target: 'self', minimumLevel: classKey === 'fighter' ? 1 : 2,
  description: 'Реакцией, когда враг атакует союзника в 5 футах от вас, наложить помеху на бросок. Нужен щит в руке.',
  effect: { kind: 'ally_attack_reaction', reaction: 'protection' },
})))

/** Каталожные умения, сыгранные пассивно (без плитки действия). */
export function passiveClassFeatureIds() {
  return [...PASSIVE_GENERATED_ACTION_IDS]
}

function generatedPoolSuperseded(entry, curatedNames) {
  return curatedNames.has(normalizedName(entry.name)) || Object.hasOwn(GENERATED_POOLS_OWNED_BY_CURATED, entry.id)
}

/**
 * Каталожные пулы, заменённые реализованными действиями, определяются
 * той же политикой, что и список `combatActionsFor`.
 *
 * @param {any} actor
 * @returns {string[]}
 */
export function supersededFeatureResourceIdsFor(actor) {
  const classKey = actorClass(actor)
  const subclass = actorSubclass(actor, classKey)
  const curatedNames = curatedActionNamesFor(curatedActionsFor(actor, classKey, subclass))
  return generatedActionsFor(classKey, subclass)
    .filter((entry) => entry.uses && generatedPoolSuperseded(entry, curatedNames))
    .map((entry) => `feature_${entry.id}`)
}

export function combatClassCatalogInfo() {
  return {
    rulesProfile: catalogPayload.rulesProfile,
    maximumCharacterLevel: catalogPayload.maximumCharacterLevel,
    classes: catalogPayload.classes.map((entry) => ({
      classKey: entry.classKey,
      label: entry.label,
      sourceUrl: entry.sourceUrl,
      subclassLevel: entry.subclassLevel,
      subclassOptions: entry.subclasses.map((subclass) => clone(subclass)),
      subclasses: entry.subclasses.length,
      actions: entry.actions.length,
      coverage: clone(entry.coverage),
    })),
  }
}

export function combatActionsFor(actor) {
  const level = Math.max(1, Math.min(12, Number(actor?.level) || 1))
  const classKey = actorClass(actor)
  const subclass = actorSubclass(actor, classKey)
  const protectionStyle = PROTECTION_STYLE_ACTIONS.filter((entry) => entry.id === `${classKey}-zaschita` && level >= entry.minimumLevel)
  const curated = [...curatedActionsFor(actor, classKey, subclass), ...(isOptionalFeatureSelected(actor, 'fighting-style-protection') ? protectionStyle : [])]
  const curatedNames = curatedActionNamesFor(curated)
  const curatedIds = new Set(curated.map((entry) => entry.id))
  const generated = classKey ? generatedActionsFor(classKey, subclass).filter((entry) => entry.actionType !== 'free' && !PASSIVE_GENERATED_ACTION_IDS.has(entry.id)
    && !PROTECTION_STYLE_ACTIONS.some((style) => style.id === entry.id) && isOptionalFeatureSelected(actor, entry.id) && !curatedNames.has(normalizedName(entry.name)) && !curatedIds.has(entry.id)) : []
  const classActions = [...curated, ...generated]
  const ancestry = actor?.speciesBenefits?.mechanics?.dragon_ancestry
  const speciesActions = actor?.speciesBenefits?.mechanics?.breath_weapon === true && ancestry
    ? [action('breath-weapon', 'Оружие дыхания', {
        category: 'class',
        target: 'enemy',
        range: Math.max(5, Number(ancestry.distance_feet) || 15),
        resource: 'species_breath_weapon',
        mechanicsSupport: 'verified',
        sourceUrl: actor?.speciesBenefits?.source_url,
        description: `${ancestry.label}: ${ancestry.shape === 'line' ? 'линия' : 'конус'} ${ancestry.distance_feet} футов, спасбросок Ловкости, половина урона при успехе.`,
        effect: {
          kind: 'species_breath',
          shape: ancestry.shape,
          distanceFeet: ancestry.distance_feet,
          damageType: ancestry.damage_type,
          saveAbility: ancestry.save_ability ?? 'dex',
        },
      })]
    : []
  const holdsOffHandWeapon = (Array.isArray(actor?.inventory) ? actor.inventory : []).some((item) => item?.equipped === true && item.equipped_slot === 'off_hand')
  return [...COMMON_ACTIONS, ...classActions, ...speciesActions]
    .filter((entry) => level >= entry.minimumLevel)
    .filter((entry) => !entry.requiresOffHandWeapon || holdsOffHandWeapon)
    .map((entry) => ({
      ...clone(entry),
      sourceUrl: entry.sourceUrl ?? ownEntry(CLASS_URL, classKey) ?? 'https://www.dnd.su/articles/actions-in-combat/',
      exploration: explorationUseFor(entry),
      // Звери Дикого облика, доступные друиду по кругу и уровню: панель даёт
      // выбрать, Rules Engine сверяет `form_id` тем же списком.
      ...(entry.effect?.kind === 'wild_shape' ? { forms: wildShapeFormsFor(actor).map((form) => ({
        id: form.id, name: form.name, challenge_rating: form.challenge_rating, hp: form.hp, armor: form.armor,
      })) } : {}),
    }))
}

/* Эффекты, у которых нет смысла без хода: лишняя скорость, второе действие и
   заготовка живут ровно до конца хода, а хода вне боя нет. */
const TURN_BOUND_EFFECT_KINDS = new Set(['dash', 'restore_action', 'ready_action', 'special'])

/**
 * Чем действие становится вне боя, в режиме исследования.
 *
 * - `opens-combat` — действие против противника. Нападение начинается с
 *   инициативы (решение владельца от 2026-07-27), поэтому такое действие из
 *   исследования открывает бой: Rules Engine бросает инициативу и исполняет
 *   удар, только если нападающий ходит первым (`resolveOpeningStrike`).
 * - `allowed` — мирное действие с лечением, проверкой или эффектом, который
 *   переживает ход: «Второе дыхание», «Засада», «Ярость», «Помощь».
 * - `combat-only` — реакция или эффект, привязанный к ходу: «Рывок», «Отход»,
 *   «Уклонение», «Всплеск действий». Вне боя он ничего не значит.
 *
 * Признак один на сервер и клиент: движок по нему пропускает команду, панель —
 * зажигает плитку. Второй таблицы в интерфейсе нет.
 *
 * @param {{ actionType?: string, target?: string, effect?: { kind?: string, duration?: string } } | null | undefined} entry
 * @returns {'opens-combat' | 'allowed' | 'combat-only'}
 */
export function explorationUseFor(entry) {
  if (!entry || entry.actionType === 'reaction') return 'combat-only'
  if (entry.target === 'enemy') return 'opens-combat'
  const effect = entry.effect ?? {}
  if (TURN_BOUND_EFFECT_KINDS.has(String(effect.kind ?? ''))) return 'combat-only'
  if (effect.kind === 'condition' && String(effect.duration ?? 'until-next-turn') === 'until-next-turn') return 'combat-only'
  return 'allowed'
}

export function combatActionFor(actor, actionId) {
  return combatActionsFor(actor).find((entry) => entry.id === String(actionId ?? '')) ?? null
}

/**
 * How many weapon attacks one Attack action is worth for this actor.  Extra
 * Attack is a property of the action rather than a separate button, so the
 * number is read from the same catalog entry that describes the feature and
 * never duplicated as a second table.
 */
export function weaponAttacksPerActionFor(actor) {
  const level = Math.max(1, Math.min(12, Number(actor?.level) || 1))
  const extra = combatActionFor(actor, 'extra-attack')
  if (!extra || level < Number(extra.minimumLevel ?? 1)) return 1
  const tier = Object.entries(extra.effect?.attacksByLevel ?? {})
    .sort(([left], [right]) => Number(right) - Number(left))
    .find(([minimum]) => level >= Number(minimum))
  return Math.max(1, Math.min(4, Number(tier?.[1] ?? extra.effect?.attacks ?? 1)))
}

/**
 * Политика запасов редакции 2024. Таблица ниже исторически написана по 2014:
 * «Божественный канал» 1/2, «Второе дыхание» 1, «Дикий облик» 2, и короткий
 * отдых возвращает их целиком. В 2024 зарядов больше, а короткий отдых
 * возвращает один. Число берётся из таблицы при каждом пересчёте, поэтому
 * подмена для всех 2024-кампаний разом изменила бы запасы уже идущих при
 * replay. Отсюда маркер в `enabled_house_rules`: его получают только кампании,
 * созданные с профилем 2024 после 2026-10-03, — по тому же пути, что и
 * политика экономики торговцев.
 */
export { CLASS_RESOURCES_2024_POLICY_ID }

/**
 * Флаг таблицы запасов для состояния кампании: маркер политики и не 2014.
 * @param {any} state
 */
export function classResourceOptionsFor(state) {
  const policies = Array.isArray(state?.enabled_house_rules) ? state.enabled_house_rules.map(String) : []
  return { classResources2024: String(state?.ruleset_id ?? '') !== DND_2014_RULESET_ID && policies.includes(CLASS_RESOURCES_2024_POLICY_ID) }
}

/**
 * Восстановление «один заряд за короткий отдых, все — за продолжительный».
 * Отличается от `short_or_long`, который за короткий отдых возвращает всё.
 */
export const ONE_ON_SHORT_REST = 'one_short_all_long'

/**
 * @param {any} actor
 * @param {{ classResources2024?: boolean }} [options]
 */
export function combatResourceMaximumsFor(actor, { classResources2024 = false } = {}) {
  const level = Math.max(1, Math.min(12, Number(actor?.level) || 1))
  const classKey = actorClass(actor)
  const subclass = actorSubclass(actor, classKey)
  const curatedNames = curatedActionNamesFor(curatedActionsFor(actor, classKey, subclass))
  const proficiency = 2 + Math.floor((level - 1) / 4)
  const resources = {}
  if (classKey === 'barbarian') resources.rage = level >= 12 ? 5 : level >= 6 ? 4 : level >= 3 ? 3 : 2
  if (classKey === 'bard') resources.bardic_inspiration = Math.max(1, Number(actor?.abilities?.cha ? Math.floor((Number(actor.abilities.cha) - 10) / 2) : 1))
  if (classKey === 'cleric' && level >= 2) resources.channel_divinity = classResources2024 ? (level >= 18 ? 4 : level >= 6 ? 3 : 2) : level >= 6 ? 2 : 1
  if (classKey === 'druid' && level >= 2) resources.wild_shape = classResources2024 ? (level >= 17 ? 4 : level >= 6 ? 3 : 2) : 2
  if (classKey === 'fighter') {
    resources.second_wind = classResources2024 ? (level >= 10 ? 4 : level >= 4 ? 3 : 2) : 1
    if (level >= 2) resources.action_surge = 1
    if (level >= 9) resources.indomitable = 1
    if (level >= 3 && normalizedName(subclass) === normalizedName('Мастер боевых искусств') && MANEUVERS.some((entry) => isOptionalFeatureSelected(actor, entry.id))) resources.superiority_dice = level >= 7 ? 5 : 4
  }
  if (classKey === 'monk' && level >= 2) resources.ki = level
  if (classKey === 'paladin') {
    resources.divine_sense = Math.max(1, Number(actor?.abilities?.cha ? Math.floor((Number(actor.abilities.cha) - 10) / 2) + 1 : 1))
    resources.lay_on_hands = level * 5
    // Божественный канал клятвы — с 3-го уровня, один на короткий отдых.
    if (level >= 3) resources.channel_divinity = 1
  }
  if (classKey === 'ranger') resources.favored_foe = proficiency
  if (classKey === 'sorcerer' && level >= 2) resources.sorcery_points = level
  if (classKey === 'wizard') resources.arcane_recovery = 1
  for (const entry of generatedActionsFor(classKey, subclass)) {
    if (!entry.uses || level < entry.minimumLevel || generatedPoolSuperseded(entry, curatedNames)) continue
    const maximum = entry.uses.maximum === 'proficiency' ? proficiency
      : String(entry.uses.maximum).startsWith('ability:')
        ? Math.max(1, Math.floor((Number(actor?.abilities?.[String(entry.uses.maximum).slice(8)]) - 10) / 2))
        : Math.max(1, Number(entry.uses.maximum) || 1)
    resources[`feature_${entry.id}`] = maximum
  }
  for (const spell of [...(Array.isArray(actor?.speciesBenefits?.innate_spells) ? actor.speciesBenefits.innate_spells : []), ...(actor?.creationSpellGrants ?? [])]) {
    if (level < Math.max(1, Number(spell?.minimum_level) || 1)) continue
    const uses = Number(spell?.uses)
    if (Number.isFinite(uses) && uses > 0) resources[`species_spell_${spell.id}`] = Math.max(1, Math.trunc(uses))
  }
  if (actor?.speciesBenefits?.mechanics?.breath_weapon === true) resources.species_breath_weapon = 1
  return resources
}

/**
 * Server-owned recovery schedule for class resources.  Resource maxima and
 * recovery timing deliberately live together so a rest cannot restore every
 * pool merely because a client happened to name it.
 */
/**
 * @param {any} actor
 * @param {{ classResources2024?: boolean }} [options]
 */
export function combatResourceRecoveryFor(actor, { classResources2024 = false } = {}) {
  const level = Math.max(1, Math.min(12, Number(actor?.level) || 1))
  const classKey = actorClass(actor)
  const subclass = actorSubclass(actor, classKey)
  const curatedNames = curatedActionNamesFor(curatedActionsFor(actor, classKey, subclass))
  const recovery = {}
  if (classKey === 'barbarian') recovery.rage = classResources2024 ? ONE_ON_SHORT_REST : 'long'
  if (classKey === 'bard') recovery.bardic_inspiration = level >= 5 ? 'short_or_long' : 'long'
  if (classKey === 'cleric' && level >= 2) recovery.channel_divinity = classResources2024 ? ONE_ON_SHORT_REST : 'short_or_long'
  if (classKey === 'paladin' && level >= 3) recovery.channel_divinity = 'short_or_long'
  if (classKey === 'druid' && level >= 2) recovery.wild_shape = classResources2024 ? ONE_ON_SHORT_REST : 'short_or_long'
  if (classKey === 'fighter') {
    recovery.second_wind = classResources2024 ? ONE_ON_SHORT_REST : 'short_or_long'
    if (level >= 2) recovery.action_surge = 'short_or_long'
    if (level >= 9) recovery.indomitable = 'long'
    if (level >= 3 && normalizedName(subclass) === normalizedName('Мастер боевых искусств')) recovery.superiority_dice = 'short_or_long'
  }
  if (classKey === 'monk' && level >= 2) recovery.ki = 'short_or_long'
  if (classKey === 'paladin') {
    recovery.divine_sense = 'long'
    recovery.lay_on_hands = 'long'
  }
  if (classKey === 'ranger') recovery.favored_foe = 'long'
  if (classKey === 'sorcerer' && level >= 2) recovery.sorcery_points = 'long'
  if (classKey === 'wizard') recovery.arcane_recovery = 'long'
  for (const entry of generatedActionsFor(classKey, subclass)) {
    if (!entry.uses || level < entry.minimumLevel || generatedPoolSuperseded(entry, curatedNames)) continue
    recovery[`feature_${entry.id}`] = entry.uses.recovery === 'short_or_long' ? 'short_or_long' : 'long'
  }
  for (const spell of [...(Array.isArray(actor?.speciesBenefits?.innate_spells) ? actor.speciesBenefits.innate_spells : []), ...(actor?.creationSpellGrants ?? [])]) {
    if (level < Math.max(1, Number(spell?.minimum_level) || 1)) continue
    const uses = Number(spell?.uses)
    if (Number.isFinite(uses) && uses > 0) recovery[`species_spell_${spell.id}`] = 'long'
  }
  if (actor?.speciesBenefits?.mechanics?.breath_weapon === true) recovery.species_breath_weapon = 'short_or_long'
  return recovery
}

/** Запись таблицы по собственному ключу: ключи `Object.prototype` (`constructor`, `toString`…) записями не считаются. */
function ownEntry(table, key) {
  return Object.hasOwn(table, String(key)) ? table[String(key)] : undefined
}
