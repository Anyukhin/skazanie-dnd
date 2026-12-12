// В каталоге встречаются как id отдельных вещей, так и варианты из двух
// предметов. Иллюстрация и фигурка должны понимать один и тот же выбор.
const SETS: Readonly<Record<string, string[]>> = {
  'two-handaxes': ['handaxe', 'handaxe'],
  'two-shortswords': ['shortsword', 'shortsword'],
  'two-javelins': ['javelin'],
  'five-javelins': ['javelin'],
  'wooden-shield': ['shield'],
  'leather-and-longbow': ['leather-armor', 'longbow'],
  'longsword-shield': ['longsword', 'shield'],
  'battleaxe-shield': ['battleaxe', 'shield'],
  'warhammer-shield': ['warhammer', 'shield'],
}

export function equipmentParts(id: string): string[] {
  const item = id.replace(/^srd_5_2_1:/u, '').replaceAll('_', '-')
  if (Object.hasOwn(SETS, item)) return SETS[item]
  if (item.startsWith('martial-and-shield-')) return [item.slice('martial-and-shield-'.length), 'shield']
  const pair = /^two-(?:martial-weapons|simple-melee)-((?:light-|heavy-|hand-|war-)?[a-z]+)-(.+)$/u.exec(item)
  if (pair) return [pair[1], pair[2]]
  return [item.replace(/^(?:martial-melee|simple-weapon|simple-melee)-/u, '')]
}
