import type { Object3D } from 'three'
import type { ActorModelInput } from './actor-models'
import { buildAstohanKaelan } from './astohan-kaelan'
import { dressCourtNpc } from './astohan-court-figures'
import { dressStoryNpc } from './astohan-story-figures'

export type AstohanNpcStyle = 'ares' | 'ivara' | 'oren' | 'mira' | 'lomar' | 'kaelan' | 'sargat' | 'lars' | 'toban' | 'gedrik' | 'halvar' | 'watcher' | 'trent' | 'marten' | 'torren' | 'elva' | 'ilara'

const clean = (value: unknown) => String(value ?? '').toLocaleLowerCase('ru-RU').normalize('NFKC')
  .replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/gu, ' ').trim()

const names: Readonly<Record<string, AstohanNpcStyle>> = {
  'король арес':'ares','арес':'ares','king ares':'ares','ares':'ares',
  'маршал ивара тейн':'ivara','ивара тейн':'ivara','marshal ivara thain':'ivara',
  'орен фаль':'oren','oren fal':'oren','мира венн':'mira','mira venn':'mira',
  'ломар':'lomar','lomar':'lomar','каэлан вердант':'kaelan','каэлан':'kaelan',
  'саргат':'sargat','sargat':'sargat','ларс':'lars','lars':'lars','тобан':'toban','toban':'toban',
  'хальвар':'halvar','halvar':'halvar','человек в выцветшем плаще':'watcher',
  'мартен рыжий':'marten','торрен вяз':'torren','элва камнеключ':'elva','илара медный перст':'ilara',
  'гедрик сол':'gedrik','gedrik sol':'gedrik','трент':'trent','trent':'trent',
}

export function astohanNpcStyle(input: Pick<ActorModelInput, 'label' | 'archetype'>): AstohanNpcStyle | null {
  return names[clean(input.label).replace(/\s+\d+$/u,'')] ?? null
}

function applyStyle(root: Object3D, style: AstohanNpcStyle, orientation: 'glb' | 'procedural') {
  switch (style) {
    case 'ares': case 'ivara': case 'oren': case 'mira':
      dressCourtNpc(root, style, orientation)
      break
    case 'marten': case 'torren': case 'elva': case 'ilara':
    case 'lomar': case 'lars': case 'toban': case 'gedrik': case 'halvar': case 'watcher':
      dressStoryNpc(root, style, orientation)
      break
    case 'kaelan':
      buildAstohanKaelan(root)
      break
    case 'trent': case 'sargat':
      // Собственные силуэты собираются вместе со скелетом.
      break
  }
}

/** Открытое имя уточняет автоматический выбор. Ручной modelKey приоритетнее. */
export function astohanNpcModelKey(input: Pick<ActorModelInput, 'kind' | 'label' | 'archetype'>): string | null {
  const style = astohanNpcStyle(input)
  // При переходе в бой профиль Ломара меняется на warrior, а сам чародей остаётся тем же.
  if (style === 'lomar' && (input.kind === 'neutral' || input.kind === 'enemy')) return 'mage-male'
  if (input.kind !== 'neutral') return null
  return style === 'ivara' || style === 'mira' || style === 'elva' || style === 'ilara' ? 'hero-female' : null
}

export function applyAstohanNpcFigure(root: Object3D, input: Pick<ActorModelInput, 'label' | 'archetype' | 'kind'>, orientation: 'glb' | 'procedural' = 'procedural'): AstohanNpcStyle | null {
  if (input.kind !== 'neutral' && input.kind !== 'enemy') return null
  const style = astohanNpcStyle(input)
  if (!style) return null
  if (input.kind !== 'neutral' && ['marten', 'torren', 'elva', 'ilara'].includes(style)) return null
  applyStyle(root, style, orientation)
  root.userData.astohanNpcStyle = style
  return style
}
