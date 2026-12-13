/** Размеры включают место для перелистывания внутри секции. */
export const DIVIDER_WIDTH = 22
export const PAGER_WIDTH = 26
const GAP = 4

/** Доли ширины сохраняются отдельно от порядка плиток. Узкая секция
 * оставляет хотя бы одну полную колонку и доступ к остальным страницам. */
export function hotbarLayout(counts: number[], rows: number, width: number, cell: number, shares?: number[]) {
  if (!counts.length) return []
  const columns = counts.map(count => Math.ceil(count / rows))
  const ideal = columns.map(cols => cols * (cell + GAP) - GAP)
  const min = columns.map(cols => cell + (cols > 1 ? PAGER_WIDTH : 0))
  const total = (values: number[]) => values.reduce((a, b) => a + b, 0)
  const available = Math.max(total(min), width - (counts.length - 1) * DIVIDER_WIDTH)
  const largest = counts.indexOf(Math.max(...counts))
  const surplus = available - total(ideal)
  const custom = Array.isArray(shares) && shares.length === counts.length && shares.every(v => Number.isFinite(v) && v > 0) && Math.abs(total(shares) - 1) < 0.001
  // Если хватает места, оставляем плотную сетку у длинной секции.
  // На маленьком экране делим оставшееся место по числу нужных колонок.
  const weights = custom ? shares.map((share, i) => Math.max(0, share * available - min[i]))
    : surplus < 0 ? ideal.map((size, i) => size - min[i])
    : columns.map((cols, i) => i === largest && counts.length > 1 ? 0 : cols)
  const base = custom || surplus < 0 ? min : ideal
  const rest = available - total(base)
  const sum = total(weights)
  return counts.map((_, i) => {
    const size = base[i] + rest * (sum ? weights[i] / sum : 1 / counts.length)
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
