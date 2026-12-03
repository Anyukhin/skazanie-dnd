import type { Object3D } from 'three'
import type { ActorModelInput } from './actor-models'
import { buildAstohanKaelan } from './astohan-kaelan'
import { dressCourtNpc } from './astohan-court-figures'
import { dressStoryNpc } from './astohan-story-figures'

export type AstohanNpcStyle = 'ares' | 'ivara' | 'oren' | 'mira' | 'lomar' | 'kaelan' | 'sargat' | 'lars' | 'toban' | 'gedrik' | 'trent'

const clean = (value: unknown) => String(value ?? '').toLocaleLowerCase('ru-RU').normalize('NFKC')
  .replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/gu, ' ').trim()

const names: Readonly<Record<string, AstohanNpcStyle>> = {
  'король арес':'ares','арес':'ares','king ares':'ares','ares':'ares',
  'маршал ивара тейн':'ivara','ивара тейн':'ivara','marshal ivara thain':'ivara',
  'орен фаль':'oren','oren fal':'oren','мира венн':'mira','mira venn':'mira',
  'ломар':'lomar','lomar':'lomar','каэлан вердант':'kaelan','каэлан':'kaelan',
  'саргат':'sargat','sargat':'sargat','ларс':'lars','lars':'lars','тобан':'toban','toban':'toban',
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
    case 'lomar': case 'lars': case 'toban': case 'gedrik': case 'trent':
      dressStoryNpc(root, style, orientation)
      break
    case 'kaelan':
      buildAstohanKaelan(root)
      break
    case 'sargat':
      // Силуэт даёт уже выбранный драконий риг.
      break
  }
}

/** Ивара и Мира открыто описаны как женщины. Их базовая модель выбирается
 * по имени/роли, пока ручной modelKey не отменил автоматический выбор. */
export function astohanNpcModelKey(input: Pick<ActorModelInput, 'kind' | 'label' | 'archetype'>): string | null {
  if (input.kind !== 'neutral') return null
  const style = astohanNpcStyle(input)
  return style === 'ivara' || style === 'mira' ? 'hero-female' : null
}

export function applyAstohanNpcFigure(root: Object3D, input: Pick<ActorModelInput, 'label' | 'archetype' | 'kind'>, orientation: 'glb' | 'procedural' = 'procedural'): AstohanNpcStyle | null {
  if (input.kind !== 'neutral' && input.kind !== 'enemy') return null
  const style = astohanNpcStyle(input)
  if (!style) return null
  applyStyle(root, style, orientation)
  root.userData.astohanNpcStyle = style
  return style
}
