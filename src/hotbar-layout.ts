/** Размеры включают место для перелистывания внутри секции. */
export const DIVIDER_WIDTH = 16
export const PAGER_WIDTH = 26
const GAP = 4

// Свободная ширина даёт до четырёх пикселей с каждой стороны захвата.
// Размеры колонок и число страниц определяются до этих отступов.
export function ribbonFit(counts: number[], rows: number, cell: number, available: number) {
  const dividers = Math.max(0, counts.length - 1)
  const tiles = counts.reduce((sum, count) => sum + Math.ceil(count / rows) * (cell + GAP) - GAP, 0)
  const minimum = tiles + dividers * DIVIDER_WIDTH
  const gap = dividers ? Math.max(0, Math.min(4, Math.floor((available - minimum) / (2 * dividers)))) : 0
  return { width: minimum + dividers * 8, gap }
}

/** Доли ширины сохраняются отдельно от порядка плиток. Узкая секция
 * оставляет хотя бы одну полную колонку и доступ к остальным страницам. */
export function hotbarLayout(counts: number[], rows: number, width: number, cell: number, shares?: number[]) {
  if (!counts.length) return []
  const columns = counts.map(count => Math.ceil(count / rows))
  const ideal = columns.map(cols => cols * (cell + GAP) - GAP)
  const min = columns.map(cols => cell + (cols > 1 ? PAGER_WIDTH : 0))
  const total = (values: number[]) => values.reduce((a, b) => a + b, 0)
  // Когда всё помещается, оставляем свободное место после последней группы.
  // При перетаскивании сумма ширин остаётся той же, что и при первом показе.
  const available = Math.min(total(ideal), Math.max(total(min), width - (counts.length - 1) * DIVIDER_WIDTH))
  const custom = Array.isArray(shares) && shares.length === counts.length && shares.every(v => Number.isFinite(v) && v > 0) && Math.abs(total(shares) - 1) < 0.001
  const weights = custom ? shares.map((share, i) => Math.max(0, share * available - min[i]))
    : ideal.map((size, i) => size - min[i])
  const rest = available - total(min)
  const sum = total(weights)
  return counts.map((_, i) => {
    const size = min[i] + rest * (sum ? weights[i] / sum : 1 / counts.length)
    const paged = size + 0.01 < ideal[i]
    const cols = paged ? Math.max(1, Math.floor((size - PAGER_WIDTH + GAP) / (cell + GAP))) : columns[i]
    return { size, min: min[i], cols, pages: Math.ceil(columns[i] / cols) }
  })
}

export function resizeSections(layout: ReturnType<typeof hotbarLayout>, index: number, dx: number) {
  const sizes = layout.map(section => section.size)
  const left = layout[index - 1]
  const right = layout[index]
  const delta = Math.min(right.size - right.min, Math.max(left.min - left.size, dx))
  const available = sizes.reduce((a, b) => a + b, 0)
  sizes[index - 1] += delta
  sizes[index] -= delta
  return sizes.map(size => size / available)
}

export const HOTBAR_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=']

export function hotbarKeyIndex(code: string, shift: boolean) {
  const key = code === 'Minus' ? '-' : code === 'Equal' ? '=' : /^Digit(\d)$/.exec(code)?.[1]
  if (!key) return -1
  const index = HOTBAR_KEYS.indexOf(key)
  return index < 0 ? -1 : index + (shift ? HOTBAR_KEYS.length : 0)
}

export function hotbarKeyLabel(index: number) {
  return (index >= HOTBAR_KEYS.length ? '⇧' : '') + HOTBAR_KEYS[index % HOTBAR_KEYS.length]
}

/** При перестановке сохраняем позиции временно недоступных плиток. */
export function reorderHotbar(saved: string[], current: string[], source: string, target: string) {
  const order = [...new Set([...saved, ...current])]
  const from = order.indexOf(source)
  const to = order.indexOf(target)
  if (from >= 0 && to >= 0 && current.includes(source) && current.includes(target)) {
    order.splice(to, 0, ...order.splice(from, 1))
  }
  return order
}

// Знакомые команды остаются первыми при смене сцены. Пользовательская
// раскладка старше базовой, даже если некоторые её кнопки временно скрыты.
const commonOrder = ['hide', 'field-jump', 'pickup', 'throw', 'shove']

export function orderRibbonTiles<T extends { id: string }>(tiles: T[], saved: string[]) {
  const rank = new Map([...new Set([...saved, ...commonOrder])].map((id, i) => [id, i]))
  return [...tiles].sort((a, b) => (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size))
}

export type RibbonKind = 'action' | 'weapon' | 'class' | 'spell' | 'items' | 'special' | 'reaction'
export type RibbonSection = 'action' | 'class' | 'combat' | 'spell' | 'items' | 'special' | 'deck'
type RibbonTile = { id: string; section: 'action' | 'spell' | 'items' | 'bonus'; kind?: RibbonKind }

export function ribbonKind(tile: RibbonTile): RibbonKind {
  return tile.kind ?? (tile.section === 'bonus' ? 'action' : tile.section)
}

export function ribbonActionKind(action: { category: 'common' | 'class', effect?: Record<string, unknown> }): RibbonKind {
  if (action.effect?.kind === 'twinned_spell') return 'special'
  if (typeof action.effect?.condition === 'string' && action.effect.condition.startsWith('metamagic-')) return 'special'
  return action.category === 'class' ? 'class' : 'action'
}

export function ribbonSections<T extends RibbonTile>(tiles: T[], all: boolean, combatOnly: ReadonlySet<string>) {
  const groups = new Map<RibbonSection, T[]>()
  for (const tile of tiles) {
    const kind = ribbonKind(tile)
    const group = !all ? 'deck' : kind === 'special' ? 'special' : combatOnly.has(tile.id) ? 'combat'
      : kind === 'weapon' || kind === 'reaction' ? 'action' : kind
    const list = groups.get(group)
    if (list) list.push(tile)
    else groups.set(group, [tile])
  }
  const order: RibbonSection[] = all ? ['action', 'class', 'combat', 'spell', 'items', 'special'] : ['deck']
  return order.filter(id => groups.has(id)).map(id => ({ id, tiles: groups.get(id)! }))
}

export function ribbonRows(saved: number | null, maximum: number, count: number, desktop: boolean) {
  const automatic = desktop && count >= 20 ? 4 : 2
  return Math.min(maximum, saved ?? automatic)
}

// Раньше ширины запоминались по цене приёмов. Делим долю каждой старой
// секции между её плитками, затем суммируем их уже по новым группам.
export function previousRibbonWidths(groups: { id: RibbonSection, tiles: RibbonTile[] }[], combatOnly: ReadonlySet<string>) {
  const sources = groups.map(group => group.tiles.map(tile => combatOnly.has(tile.id) ? 'combat' : tile.section))
  const counts = new Map<string, number>()
  for (const source of sources.flat()) counts.set(source, (counts.get(source) ?? 0) + 1)
  const ids = ['action', 'spell', 'bonus', 'items', 'combat'].filter(id => counts.has(id))
  return {
    key: ids.join('-'),
    convert(old: unknown): number[] | undefined {
      if (!Array.isArray(old) || old.length !== ids.length || !old.every(n => Number.isFinite(n) && n > 0)) return
      return sources.map(group => group.reduce((sum, id) => sum + old[ids.indexOf(id)] / counts.get(id)!, 0))
    },
  }
}
