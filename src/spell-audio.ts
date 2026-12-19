/**
 * Свой звук у заклинаний с образцовым 3D-эффектом (`SHOWCASE_SPELLS` в
 * `src/spell-showcase-3d.ts`, пачки `spell-showcase-bolts.ts` и
 * `spell-showcase-areas.ts`).
 *
 * Модуль чистый: ни three.js, ни Web Audio. Он знает только, в какие доли такта
 * эффект показывает подготовку, полёт, удар и остаток, — и под какими ключами
 * манифеста лежат записи. Проигрыватель один — `src/combat-audio.ts`: он берёт
 * отсюда моменты фаз и ставит профиль заклинания (`spell-id:<id>`) впереди
 * профилей семейства (`spell:<семья>:<вид показа>`, затем `spell:<семья>`).
 *
 * Доли такта списаны с `update(progress)` эффекта: фаза звучит в тот кадр, где
 * эффект показывает событие, и не раньше. Сторож — `test/combat-audio.test.mjs`
 * (сборка эффектов и замер кадра, где эффект дошёл до цели).
 */

import type { SpellAnimationCue } from './combat-animation'
import { combatCastGestureShare, spellProjectileTiming } from './astohan-combat-motion'
import { spellIdFromEffect } from './spell-effects'
import { spellMotif, type SpellMotif } from './spell-motifs'

/** Фаза боевого звука: подготовка, полёт, удар, остаток. */
export type SpellAudioPhase = 'start' | 'launch' | 'contact' | 'complete'

export type SpellAudioStep = {
  phase: SpellAudioPhase
  /** Остаток возникает только при контакте с целью. */
  needsContact?: boolean
  /** Доля такта, в которую эффект показывает событие фазы. */
  progress: number
  /** Что в этот кадр видно на доске — для документации и сообщений проверок. */
  moment: string
}

export type SpellAudioSignature = {
  /** Вид такта, который понимает образцовый эффект; другой вид звучит семейством. */
  kind: SpellAnimationCue['kind']
  steps: readonly SpellAudioStep[]
}

const step = (phase: SpellAudioPhase, progress: number, moment: string): SpellAudioStep => ({ phase, progress, moment })

/**
 * Моменты фаз 27 образцовых эффектов. Подготовка всегда в начале такта:
 * эффект с первого кадра показывает сбор силы у рук. У площадей «от себя»
 * (веер, конус, волна) удар — это выход фронта из рук (`launch`): до разных
 * целей фронт доходит в разные кадры, и звук идёт от исполнителя.
 */
export const SPELL_AUDIO_SIGNATURES: Readonly<Record<string, SpellAudioSignature>> = Object.freeze({
  // Образцы `spell-showcase-3d.ts`.
  'lightning-bolt': { kind: 'burst', steps: [
    step('start', 0, 'заряд копится у руки'),
    step('contact', .17, 'разряд дошёл через линию до цели'),
    step('complete', .74, 'искры ползут по клеткам'),
  ] },
  'burning-hands': { kind: 'burst', steps: [
    step('start', 0, 'ладони вспыхивают'),
    step('launch', .1, 'веер пламени ревёт над конусом'),
    step('complete', .76, 'клетки тлеют'),
  ] },
  'cone-of-cold': { kind: 'burst', steps: [
    step('start', 0, 'вдох холода у рук'),
    step('launch', .1, 'морозный фронт выходит из рук'),
    step('complete', .52, 'ледяные шипы выросли за фронтом'),
  ] },
  'cure-wounds': { kind: 'channel', steps: [
    step('start', 0, 'свет собирается в ладони'),
    step('contact', .34, 'свет раскрывается на цели'),
  ] },
  'magic-missile': { kind: 'projectile', steps: [
    step('start', 0, 'стрелы кружат у руки'),
    step('launch', spellProjectileTiming('magic-missile').launch, 'первая стрела уходит'),
    step('contact', spellProjectileTiming('magic-missile').arrival, 'первая стрела бьёт, остальные следом'),
  ] },
  // Пачка `spell-showcase-bolts.ts`.
  'fire-bolt': { kind: 'projectile', steps: [
    step('start', 0, 'сгусток разгорается у руки'),
    step('launch', spellProjectileTiming('fire-bolt').launch, 'сгусток уходит по дуге'),
    step('contact', spellProjectileTiming('fire-bolt').arrival, 'пламя взбегает по цели'),
    step('complete', .55, 'точка на полу тлеет'),
  ] },
  'guiding-bolt': { kind: 'projectile', steps: [
    step('start', 0, 'свет собирается у руки'),
    step('launch', spellProjectileTiming('guiding-bolt').launch, 'комета уходит по прямой'),
    step('contact', spellProjectileTiming('guiding-bolt').arrival, 'звезда удара на цели'),
    { ...step('complete', .36, 'сияющая метка над целью'), needsContact: true },
  ] },
  'scorching-ray': { kind: 'beam', steps: [
    step('start', 0, 'жар у руки'),
    step('launch', .12, 'росчерк вылетает'),
    step('contact', .22, 'вспышка на цели'),
    step('complete', .26, 'подпалина тлеет'),
  ] },
  'eldritch-blast': { kind: 'beam', steps: [
    step('start', 0, 'тьма собирается у руки'),
    step('launch', .08, 'витой жгут уходит к цели'),
    step('contact', .34, 'жгут бьёт, кольца отдачи'),
  ] },
  'sacred-flame': { kind: 'channel', steps: [
    step('start', 0, 'свет собирается над целью'),
    step('contact', .12, 'столб огня падает сверху'),
    step('complete', .36, 'кольцо свечей у ног'),
  ] },
  'healing-word': { kind: 'channel', steps: [
    step('start', 0, 'слово у губ'),
    step('launch', .05, 'кольца-волны летят к цели'),
    step('contact', .5, 'тёплая вспышка на цели'),
  ] },
  'misty-step': { kind: 'channel', steps: [
    step('start', 0, 'фигура рассыпается туманом'),
    step('contact', .62, 'туман собирается на месте прибытия'),
  ] },
  'spiritual-weapon': { kind: 'channel', steps: [
    step('start', 0, 'свет собирается в оружие'),
    step('launch', .42, 'замах от заклинателя'),
    step('contact', .52, 'вспышка удара в конце замаха'),
  ] },
  // Пачка `spell-showcase-areas.ts`.
  thunderwave: { kind: 'burst', steps: [
    step('start', 0, 'хлопок у рук'),
    step('launch', .08, 'стенки воздуха катятся через куб'),
  ] },
  shatter: { kind: 'burst', steps: [
    step('start', 0, 'звонкая сфера сжимается'),
    step('contact', .36, 'сфера лопается, осколки'),
    step('complete', .5, 'осколки ложатся на пол'),
  ] },
  'flame-strike': { kind: 'burst', steps: [
    step('start', 0, 'венец света в небе'),
    step('contact', .26, 'столб огня бьёт в землю'),
    step('complete', .4, 'столб горит и редеет'),
  ] },
  'ice-storm': { kind: 'burst', steps: [
    step('start', 0, 'туча над областью'),
    step('contact', .15, 'первые градины бьют в пол'),
    step('complete', .5, 'град тает на клетках'),
  ] },
  'call-lightning': { kind: 'burst', steps: [
    step('start', 0, 'туча собирается'),
    step('contact', .24, 'первый удар молнии'),
    step('complete', .58, 'второй удар молнии'),
  ] },
  moonbeam: { kind: 'burst', steps: [
    step('start', 0, 'луч спускается с неба'),
    step('contact', .28, 'луч касается пола'),
  ] },
  sleep: { kind: 'burst', steps: [
    step('start', 0, 'облачко пыльцы раскрывается'),
    step('contact', .08, 'волна сна расходится по области'),
  ] },
  web: { kind: 'burst', steps: [
    step('start', 0, 'щелчок паутины'),
    step('contact', .06, 'нити выстреливают к краям'),
    step('complete', .2, 'нити сплетаются в сеть'),
  ] },
  entangle: { kind: 'burst', steps: [
    step('start', 0, 'земля оживает'),
    step('contact', .04, 'побеги лезут из пола'),
    step('complete', .3, 'побеги стягивают цели'),
  ] },
  'faerie-fire': { kind: 'burst', steps: [
    step('start', 0, 'искры взлетают'),
    step('contact', .34, 'искры оседают на цели'),
  ] },
  darkness: { kind: 'burst', steps: [
    step('start', 0, 'тьма проступает в точке'),
    step('contact', .1, 'тьма растекается по сфере'),
  ] },
  silence: { kind: 'burst', steps: [
    step('start', 0, 'капля падает в макушку'),
    step('contact', .14, 'капля коснулась, купол тишины раскрывается'),
  ] },
  'wall-of-fire': { kind: 'burst', steps: [
    step('start', 0, 'искра у основания стены'),
    step('contact', .06, 'языки поднимаются вдоль линии'),
    step('complete', .3, 'стена гудит жаром'),
  ] },
  'spirit-guardians': { kind: 'aura', steps: [
    step('start', 0, 'стражи выходят спиралью из носителя'),
    step('complete', .36, 'стражи кружат на орбите'),
  ] },
})

/** Ключ профиля записи конкретного заклинания в `manifest.profiles`. */
export function spellAudioProfileKey(spellId: string): string {
  return `spell-id:${spellId}`
}

/** Ключ профиля семейства для вида показа: `spell:flame:burst`. */
export function spellAudioFamilyKindKey(family: string, kind: SpellAnimationCue['kind']): string {
  return `spell:${family}:${kind}`
}

/**
 * Моменты фаз образцового эффекта для такта или `null`: другое заклинание,
 * другой вид такта (эффект его не рисует) или снятие ауры (она гаснет с первого
 * кадра, и гул орбиты не звучит).
 */
export function spellAudioSignature(cue: SpellAnimationCue): SpellAudioSignature | null {
  const signature = SPELL_AUDIO_SIGNATURES[spellIdFromEffect(cue.spellId)]
  if (!signature || signature.kind !== cue.kind) return null
  if (cue.kind === 'aura' && cue.active === false) return null
  return signature
}

// У записей с длинным вступлением окно подготовки иногда кончалось ещё
// до первой слышимой ноты. Время в исходной записи, до разброса скорости.
export const SPELL_AUDIO_OFFSET_MS: Readonly<Record<string, number>> = {
  'spell-flame-cast': 470, 'spell-flame-launch': 125, 'spell-flame-impact': 75,
  'spell-electric-cast': 150, 'spell-frost-cast': 215,
  'spell-healing-cast': 675, 'spell-healing-impact': 815,
  'spell-ward-cast': 255, 'spell-ward-impact': 275,
  'spell-necrotic-impact': 130, 'spell-summon-impact': 840, 'spell-water-impact': 365,
  'sig-flame-strike-crown': 135, 'sig-ice-storm-gather': 180, 'sig-call-lightning-rumble': 100,
}

// На коротком отрезке после обрезки у грома, земли и психического импульса
// заметно больше энергии, чем у остальных записей. Оставляем запас для слоя.
export const SPELL_AUDIO_TRIM_DB: Readonly<Record<string, number>> = {
  'spell-earth-impact': -5, 'spell-psychic-impact': -6, 'spell-thunder-impact': -5,
  'spell-thunder-cast': -4, 'spell-wind-impact': -3, 'spell-force-impact': -3,
  'attack-net-cloth': -2,
}

/** Уход ауры и знак концентрации сохраняют профиль события.
 * Фазы образцовых эффектов и их собственные записи тоже остаются вместе. */
export function spellAudioMotif(cue: SpellAnimationCue) {
  if (cue.kind === 'aura' && (!cue.active || cue.auraType === 'concentration')) return
  const id = spellIdFromEffect(cue.spellId)
  if (!SPELL_AUDIO_SIGNATURES[id]) return spellMotif(id)
}

// Второй голос подготовки повторяет движение у рук. У телесных школ слышно
// натяжение, скольжение, воздух. У чар разума — струна, стекло, перелив.
const MOTION: Record<SpellMotif['movement'], readonly [string, string]> = {
  bloom: ['spell-flight-cast', 'spell-light-cast'],
  gather: ['attack-net-cloth', 'spell-enchantment-cast'],
  orbit: ['spell-environment-cast', 'spell-illusion-cast'],
  rise: ['spell-wind-cast', 'spell-restoration-cast'],
  fall: ['spell-flight-impact', 'spell-invisibility-cast'],
  surge: ['attack-throw-launch', 'spell-psychic-launch'],
  pulse: ['spell-force-cast', 'spell-divination-impact'],
  split: ['attack-bow-launch', 'spell-invisibility-impact'],
}

// Малая деталь, группа и целый венец. Здесь нет числа целей или бросков:
// пучок осколков звучит россыпью льда, пара крыльев — одним взмахом.
const TEXTURE: Record<SpellMotif['shape'], readonly [string, string, string]> = {
  petal: ['spell-restoration-cast', 'spell-light-cast', 'spell-healing-impact'],
  feather: ['attack-net-cloth', 'spell-flight-cast', 'spell-flight-impact'],
  vine: ['attack-bow-draw', 'spell-environment-cast', 'spell-control-impact'],
  wave: ['spell-communication-impact', 'spell-water-cast', 'spell-wind-impact'],
  shard: ['attack-sword-impact', 'spell-frost-impact', 'spell-frost-burst'],
  ember: ['spell-flame-launch', 'spell-flame-impact', 'spell-flame-cast'],
  rune: ['spell-enchantment-cast', 'spell-divination-cast', 'spell-radiant-cast'],
  eye: ['spell-divination-impact', 'spell-illusion-cast', 'spell-light-impact'],
  prism: ['spell-light-cast', 'spell-transmutation-cast', 'spell-ward-impact'],
  veil: ['spell-invisibility-impact', 'spell-illusion-impact', 'spell-invisibility-cast'],
  fang: ['attack-thrust-launch', 'spell-necrotic-launch', 'spell-necrotic-impact'],
  star: ['spell-radiant-launch', 'spell-radiant-cast', 'spell-radiant-impact'],
  wing: ['spell-flight-cast', 'spell-flight-impact', 'spell-wind-cast'],
  gate: ['spell-force-cast', 'spell-teleport-in', 'spell-teleport-out'],
  chain: ['attack-bow-draw', 'spell-control-impact', 'attack-sword-impact'],
  spiral: ['spell-illusion-cast', 'spell-psychic-launch', 'spell-wind-cast'],
}

// Один рисунок у разных предметов требует разного материала. Например,
// волны звука у голоса, у колокола и у воды не должны одинаково плескаться.
// Замещаем второй голос, не прибавляя третий.
const ACCENTS: Readonly<Record<string, string>> = {
  // Закрытие замка, утолщение коры, каменная корка, вытеснение яда.
  'arcane-lock': 'attack-crossbow-impact', barkskin: 'attack-bow-draw',
  stoneskin: 'spell-earth-impact', 'protection-from-poison': 'spell-restoration-cast',
  'mage-armor': 'spell-force-impact', 'protection-from-evil-and-good': 'spell-radiant-launch',
  bless: 'spell-restoration-cast', heroism: 'spell-radiant-impact',
  'pass-without-trace': 'spell-invisibility-impact', alarm: 'spell-communication-impact',
  // Проклятие уходит вниз, приказ отзывается голосом. Удержание смыкается,
  // очарование обволакивает, подчинение пронзает.
  bane: 'spell-necrotic-launch', command: 'spell-communication-impact',
  'charm-monster': 'spell-enchantment-cast', 'dominate-person': 'spell-psychic-launch',
  'hold-monster': 'attack-bow-draw', compulsion: 'spell-communication-cast',
  'evard-s-black-tentacles': 'spell-necrotic-impact', 'wrath-of-nature': 'spell-earth-impact',
  'spike-growth': 'attack-bow-draw', 'flesh-to-stone': 'spell-earth-impact',
  'cordon-of-arrows': 'attack-bow-launch', 'cloud-of-daggers': 'attack-thrust-launch',
  'conjure-volley': 'attack-bow-impact', 'magic-weapon': 'spell-transmutation-cast',
  'heat-metal': 'attack-sword-impact', 'holy-weapon': 'attack-sword-impact',
  // Слышна среда, которую исследуют или меняют чары.
  'detect-poison-and-disease': 'spell-poison-cast', 'detect-evil-and-good': 'spell-radiant-launch',
  'hunter-s-mark': 'attack-bow-draw', darkvision: 'spell-darkness-cast',
  clairvoyance: 'spell-communication-cast', 'arcane-eye': 'spell-flight-cast',
  'silent-image': 'spell-invisibility-impact', 'major-image': 'spell-light-impact',
  'phantasmal-force': 'spell-psychic-impact', message: 'spell-psychic-launch',
  sending: 'spell-teleport-in', 'wall-of-ice': 'spell-earth-impact',
  'ray-of-frost': 'spell-wind-impact', frostbite: 'spell-wind-cast',
  'otiluke-s-freezing-sphere': 'spell-water-impact', 'wind-wall': 'spell-force-impact',
  'investiture-of-ice': 'spell-ward-impact', 'produce-flame': 'spell-flame-cast',
  'hellish-rebuke': 'spell-necrotic-launch', 'arcane-gate': 'spell-radiant-launch',
  'purify-food-and-drink': 'spell-water-cast', 'mass-cure-wounds': 'spell-radiant-cast',
  reincarnate: 'spell-transmutation-cast', heal: 'spell-restoration-cast', harm: 'spell-darkness-impact',
  'magic-stone': 'attack-sling-impact', infestation: 'spell-poison-launch',
  'shocking-grasp': 'spell-electric-burst', 'thunder-step': 'spell-thunder-impact',
  'antilife-shell': 'spell-necrotic-launch', 'contact-other-plane': 'spell-communication-impact',
  // Голос, раскат, звон.
  'vicious-mockery': 'spell-psychic-launch', 'dissonant-whispers': 'spell-illusion-impact',
  'toll-the-dead': 'spell-radiant-cast', 'thunderous-smite': 'spell-force-burst',
  'motivational-speech': 'spell-radiant-impact', thaumaturgy: 'spell-thunder-cast',
  knock: 'spell-control-impact', 'mass-suggestion': 'spell-communication-cast',
  'rary-s-telepathic-bond': 'spell-enchantment-cast',
  // У огня на земле важнее горение, у дыхания — напор воздуха,
  // у движущейся сферы — раскат. В центре круга портала остаётся звон.
  'create-bonfire': 'spell-flame-cast', 'dragon-s-breath': 'spell-wind-impact',
  'flaming-sphere': 'spell-earth-cast', 'aganazzar-s-scorcher': 'spell-flame-launch',
  'teleportation-circle': 'spell-radiant-cast', scatter: 'spell-force-launch',
  'word-of-recall': 'spell-communication-impact',
  // След на земле, взмах, завихрение воздуха.
  longstrider: 'spell-environment-cast', 'zephyr-strike': 'spell-wind-impact',
  'otto-s-irresistible-dance': 'spell-mobility-cast',
  'kinetic-jaunt': 'spell-teleport-out', haste: 'spell-force-launch',
  'feather-fall': 'attack-net-cloth', levitate: 'spell-ward-cast',
  'warding-wind': 'spell-ward-impact', 'storm-sphere': 'spell-electric-impact',
  gust: 'spell-flight-cast', 'shape-water': 'spell-enchantment-cast', 'air-bubble': 'spell-water-impact',
  'water-breathing': 'spell-flight-cast', 'plant-growth': 'attack-bow-draw',
  'wall-of-thorns': 'attack-bow-draw', 'wall-of-stone': 'spell-force-burst',
  // Тетива, металл и печати.
  'swift-quiver': 'attack-bow-draw', 'conjure-barrage': 'attack-bow-launch',
  'blade-barrier': 'attack-sword-launch', 'searing-smite': 'attack-sword-impact',
  'green-flame-blade': 'attack-sword-launch', 'witch-bolt': 'spell-electric-launch',
  'intellect-fortress': 'spell-psychic-cast', 'guards-and-wards': 'spell-divination-impact',
  'armor-of-agathys': 'spell-ward-impact', 'soul-cage': 'attack-sword-impact',
  contingency: 'spell-enchantment-cast', hallow: 'spell-healing-impact',
  'skill-empowerment': 'spell-light-cast', 'meld-into-stone': 'spell-earth-cast',
  earthbind: 'attack-bow-draw', 'hold-person': 'attack-net-cloth',
  'vampiric-touch': 'spell-healing-impact', counterspell: 'spell-invisibility-impact',
  // Прорицание и иллюзии.
  'jims-glowing-coin': 'spell-light-impact', 'locate-object': 'spell-utility-cast',
  'fast-friends': 'spell-communication-cast', 'see-invisibility': 'spell-invisibility-impact',
  'find-traps': 'spell-control-impact', 'beast-sense': 'spell-environment-cast',
  'mirror-image': 'spell-light-impact', scrying: 'spell-water-cast',
  blur: 'spell-flight-cast', 'animal-friendship': 'spell-environment-cast',
  'distort-value': 'spell-divination-impact',
  seeming: 'spell-invisibility-cast', 'alter-self': 'spell-invisibility-impact', 'disguise-self': 'attack-net-cloth',
  'dominate-beast': 'spell-environment-cast',
  // Существо, выходящее из круга.
  'create-homunculus': 'spell-transmutation-cast', 'summon-greater-demon': 'spell-flame-impact',
  'summon-fiend': 'spell-necrotic-impact', 'summon-elemental': 'spell-earth-cast',
  'summon-celestial': 'spell-radiant-impact', 'guardian-of-faith': 'spell-radiant-cast',
  'mordenkainen-s-faithful-hound': 'attack-net-cloth',
}

export type SpellAudioMix = {
  clip: string
  mainDb: number
  layerDb: number
  tailMs: number
  attackMs: number
  layerDelayMs?: number
  soft?: boolean
}

// Когда сам предмет узнаваем на слух, он появляется ещё до контакта.
const PREPARATION: Readonly<Record<string, string>> = {
  // При промахе остаются лишь замах и полёт. Оружие слышно уже при
  // извлечении, кнут и лоза натягиваются, касание собирает заряд в руке.
  'steel-wind-strike': 'attack-sword-launch', 'ice-knife': 'attack-sword-launch',
  'lightning-lure': 'attack-bow-draw', 'shocking-grasp': 'spell-electric-launch',
  'thorn-whip': 'attack-bow-draw', 'grasping-vine': 'attack-bow-draw',
  'chaos-bolt': 'spell-illusion-cast', 'ray-of-enfeeblement': 'spell-necrotic-cast',
  'vampiric-touch': 'spell-invisibility-cast', 'investiture-of-ice': 'spell-frost-launch',
  'lightning-arrow': 'attack-bow-draw', scatter: 'spell-force-cast',
  'arcane-lock': 'spell-enchantment-cast', barkskin: 'spell-earth-cast',
  'protection-from-poison': 'spell-water-cast', 'magic-stone': 'spell-earth-cast',
  'zephyr-strike': 'spell-flight-cast', 'animate-dead': 'spell-necrotic-cast',
  'conjure-volley': 'attack-bow-draw', 'transport-via-plants': 'spell-environment-cast',
  'flaming-sphere': 'spell-flame-launch', 'cordon-of-arrows': 'attack-bow-draw',
  'thunder-step': 'spell-thunder-cast',
}

// Когда движение уже звучит в основе семейства, берём другой материал
// того же жеста. Две одинаковые записи проигрыватель намеренно не складывает.
const MOTION_ALTERNATE: Record<SpellMotif['movement'], string> = {
  bloom: 'spell-radiant-launch', gather: 'attack-bow-draw', orbit: 'spell-mobility-cast',
  rise: 'spell-flight-cast', fall: 'attack-net-cloth', surge: 'spell-force-launch',
  pulse: 'spell-light-impact', split: 'spell-psychic-launch',
}

// Время вступления второго голоса относительно раскрытия ладоней.
// Быстрый выпад предваряет полёт, завихрение набирает силу позднее.
const LEAD_IN: Record<SpellMotif['movement'], number> = {
  bloom: 1.12, gather: .52, orbit: 1.35, rise: .76, fall: 1.22, surge: .88, pulse: .4, split: 1,
}

/** У коротких записей между замахом и раскрытием на длинном такте возникала
 * пауза до 900 мс. Разносим их по такту, оставляя время на сам акцент.
 * Быстрая очередь и контакт сохраняют исходный рисунок. */
export function spellLayerDelayMs(mix: SpellAudioMix, phase: SpellAudioPhase, primaryMs: number, layerMs: number, windowMs: number) {
  const natural = Math.min(mix.layerDelayMs ?? 0, Math.max(0, primaryMs - 60), windowMs * .5)
  if (phase !== 'start' || !mix.layerDelayMs || windowMs < 900) return natural
  const span = Math.min(layerMs, mix.tailMs)
  // Последняя треть затухающей записи уже не держит основной тон.
  const body = primaryMs * .7
  const gap = windowMs - Math.max(body, natural + span)
  if (gap < 250) return natural
  // Делим незанятое время поровну до и после второго голоса.
  return Math.max(natural, Math.min(windowMs * .65, (windowMs + body - span) / 2))
}

export function spellAudioMix(cue: SpellAnimationCue, phase: SpellAudioPhase, primary: readonly string[] = []): SpellAudioMix | undefined {
  // При смене стихии оставляем звук выбранной семьи без исходной фактуры.
  if (cue.visualFamily) return
  const motif = spellAudioMotif(cue)
  if (!motif) return
  const { shape, movement, count, power } = motif
  const mental = cue.school === 'illusion' || cue.school === 'enchantment' || cue.school === 'divination'
  if (phase === 'start') {
    const gesture = PREPARATION[spellIdFromEffect(cue.spellId)] ?? MOTION[movement][mental ? 1 : 0]
    const clip = primary.includes(gesture) ? MOTION_ALTERNATE[movement] : gesture
    // Сначала слышен сбор силы. Воздух или струна вступают при раскрытии
    // рук и тянутся до контакта. В быстрой очереди оставляем короткий акцент.
    const layerDelayMs = cue.durationMs > 1000 ? combatCastGestureShare(cue) * cue.durationMs * LEAD_IN[movement] : 0
    const swell = movement === 'rise' || movement === 'gather' || movement === 'bloom'
    return {
      clip, mainDb: -3, layerDb: -6, layerDelayMs,
      tailMs: layerDelayMs ? (swell ? 1150 : 460 + count * 55) : 350, attackMs: swell ? (layerDelayMs ? 90 : 45) : 4,
    }
  }
  if (phase !== 'contact') return
  const clip = ACCENTS[spellIdFromEffect(cue.spellId)] ?? TEXTURE[shape][count <= 2 ? 0 : count <= 5 ? 1 : 2]
  const soft = cue.kind === 'aura' || (cue.kind === 'channel' && cue.channelType !== 'teleport' && !cue.targetOutcomes)
  // Раскрытие оберега или знака на цели: ближе слышна фактура, за ней
  // тихо остаётся основа семьи. У снаряда и площади ведущий голос — удар.
  return {
    clip, soft, mainDb: soft ? -12 : -3, layerDb: (soft ? -3 : -6) + (SPELL_AUDIO_TRIM_DB[clip] ?? 0),
    layerDelayMs: soft ? 18 + count * 9 : Math.min(24, count * 3),
    tailMs: 480 + power * 85, attackMs: soft && (movement === 'bloom' || movement === 'rise') ? 30 : 3,
  }
}
