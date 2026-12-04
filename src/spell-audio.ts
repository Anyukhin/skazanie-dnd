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
import { spellIdFromEffect } from './spell-effects'

/** Фаза боевого звука: подготовка, полёт, удар, остаток. */
export type SpellAudioPhase = 'start' | 'launch' | 'contact' | 'complete'

export type SpellAudioStep = {
  phase: SpellAudioPhase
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
    step('launch', .04, 'первая стрела уходит'),
    step('contact', .46, 'первая стрела бьёт, остальные следом'),
  ] },
  // Пачка `spell-showcase-bolts.ts`.
  'fire-bolt': { kind: 'projectile', steps: [
    step('start', 0, 'сгусток разгорается у руки'),
    step('launch', .05, 'сгусток уходит по дуге'),
    step('contact', .45, 'пламя взбегает по цели'),
    step('complete', .55, 'точка на полу тлеет'),
  ] },
  'guiding-bolt': { kind: 'projectile', steps: [
    step('start', 0, 'свет собирается у руки'),
    step('launch', .06, 'комета уходит по прямой'),
    step('contact', .32, 'звезда удара на цели'),
    step('complete', .36, 'сияющая метка над целью'),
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
