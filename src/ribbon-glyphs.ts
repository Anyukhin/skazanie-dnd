import { hudIconAssetId, iconAssetIdFor, type CombatIconKind } from './CombatIcon'

export type RibbonSheet = {
  file: string
  columns: number
  rows: number
  ids: readonly (string | readonly string[])[]
  /** Границы неравномерных ячеек в пикселях, включая оба края листа. */
  xs?: readonly number[]
  ys?: readonly number[]
  inset?: number
}

export type RibbonIdentity = {
  id: string
  kind: CombatIconKind
  category?: string
  source?: string
  detailKind?: string
  damageType?: string | null
}

function crop(bounds: readonly number[] | undefined, count: number, index: number, inset: number) {
  const full = bounds?.[count] ?? count
  const start = (bounds?.[index] ?? index) + inset
  const length = (bounds?.[index + 1] ?? index + 1) - inset - start
  return { size: 100 * full / length + '%', offset: -100 * start / length + '%' }
}

export function indexRibbonSheets(sheets: readonly RibbonSheet[]) {
  const cells = new Map<string, { src: string, style: { width: string, height: string, left: string, top: string } }>()
  for (const { file, columns, rows, ids, xs, ys, inset = 0 } of sheets) {
    const src = '/assets/ui/ribbon-stone/' + file
    ids.forEach((names, i) => {
      const x = crop(xs, columns, i % columns, inset)
      const y = crop(ys, rows, Math.floor(i / columns), inset)
      const cell = { src, style: { width: x.size, height: y.size, left: x.offset, top: y.offset } }
      for (const name of typeof names === 'string' ? [names] : names) {
        if (name) cells.set(name, cell)
      }
    })
  }
  return cells
}

const mobility = new Set(['movement', 'jump', 'shove', 'dash', 'disengage', 'fly', 'levitate'])
const peril = new Set([
  'rage', 'reckless-attack', 'hex', 'darkness', 'inflict-wounds', 'shadow-blade',
  'shadow-of-moil', 'summon-shadowspawn', 'bestow-curse', 'animate-dead',
])

export function ribbonStone({ id, kind, category, source, damageType }: RibbonIdentity) {
  const canonical = iconAssetIdFor(id)
  if (source === 'equipment' || kind === 'item' ||
      (kind === 'weapon' && canonical !== '__base-attack__' && canonical !== 'base-attack')) return 'gold'
  if (damageType === 'necrotic' || peril.has(canonical)) return 'wine'
  if (category === 'class' || source === 'class') return 'amethyst'
  if (kind === 'movement' || mobility.has(canonical)) return 'slate'
  return 'brown'
}

// Цвет начертания уже заложен в рисунке. При редком варианте берём
// родственный знак по профилю правила, без разбора переведённой подсказки.
const elements = new Map([
  ['fire', 'fireball'], ['cold', 'ray-of-frost'], ['lightning', 'lightning-bolt'],
  ['necrotic', 'inflict-wounds'], ['radiant', 'sacred-flame'], ['acid', 'acid-splash'],
  ['poison', 'poison-spray'], ['force', 'magic-missile'], ['thunder', 'thunderwave'],
  ['psychic', 'mind-sliver'],
])
const spellKinds = new Map([
  ['healing', 'cure-wounds'], ['teleport', 'misty-step'], ['debuff', 'hold-person'],
  ['buff', 'bless'], ['summon', 'find-familiar'],
])

export function ribbonCell(cells: ReturnType<typeof indexRibbonSheets>, identity: RibbonIdentity) {
  const { id, kind, source, category, damageType, detailKind } = identity
  const canonical = iconAssetIdFor(id)
  const hud = hudIconAssetId(id, kind)
  const direct = (key: string) => cells.get(kind + ':' + key) ?? cells.get(key)
  const exact = direct(id) ?? direct(canonical) ?? (hud && direct(hud))
  if (exact) return exact
  if (kind === 'spell') {
    const related = (damageType && elements.get(damageType)) || (detailKind && spellKinds.get(detailKind))
    if (related && direct(related)) return direct(related)
  }
  if (detailKind) {
    const detail = cells.get(kind + ':' + detailKind)
    if (detail) return detail
  }
  if ((source === 'class' || category === 'class') && cells.has('class')) return cells.get('class')
  return cells.get(kind)
}
