type Entry = { id: string; level: number; prepared?: boolean; innateSpell?: boolean }
type Mode = 'known' | 'spellbook' | 'prepared' | null | undefined
export type BookPage = 'hero' | 'pinned' | 'class' | 'catalog' | 'prepare'

function inReserve(spell: Entry, mode: Mode, known?: readonly string[] | null) {
  return spell.level > 0 && !spell.innateSpell && (mode === 'prepared' ||
    (mode === 'spellbook' && (!known || known.includes(spell.id))))
}

export function spellStatus(spell: Entry, mode: Mode, known?: readonly string[] | null) {
  if (spell.prepared !== false) {
    if (spell.innateSpell) return 'врождённое'
    if (spell.level && mode && mode !== 'known') return 'подготовлено'
    return 'известно'
  }
  if (inReserve(spell, mode, known)) return 'не подготовлено'
  return 'не изучено'
}

// На странице героя остаются и запасные записи книги волшебника.
// Временная нехватка ячеек или компонентов не меняет состав книги.
export function spellbookPage<T extends Entry>(spells: readonly T[], page: BookPage,
  mode: Mode, known: readonly string[] | null | undefined, pinned: ReadonlySet<string>) {
  return spells.filter(spell => {
    if (page === 'pinned') return pinned.has(spell.id)
    if (page !== 'hero' || spell.prepared !== false) return true
    return mode === 'spellbook' && inReserve(spell, mode, known)
  }).sort((a, b) => a.level - b.level || Number(a.prepared === false) - Number(b.prepared === false))
}

export type PreparationList = {
  ids: readonly string[]
  limit: number
  save: (ids: string[]) => Promise<void>
}

// Редактор развития отдельно выбирает известные заклинания. Старый лист
// без явного набора нельзя перезаписывать пустым набором при первом клике.
export function preparationListFor(
  hero: { knownSpellIds?: string[]; preparedSpellIds?: string[]; creationBenefits?: Record<string, unknown> },
  rules: { classKey: string; preparedLimit: number } | null,
  save: PreparationList['save'],
): PreparationList | undefined {
  if (!rules || !['wizard', 'cleric', 'druid', 'paladin'].includes(rules.classKey) || rules.preparedLimit <= 0 ||
    !Array.isArray(hero.knownSpellIds) || !Array.isArray(hero.preparedSpellIds)) return
  const domain = hero.creationBenefits?.domain_spells
  const ids = hero.preparedSpellIds.filter(id => !Array.isArray(domain) || !domain.includes(id))
  return { ids, limit: rules.preparedLimit, save }
}

export function canPrepare(spell: Entry, list: PreparationList, mode: Mode, known?: readonly string[] | null) {
  // Доступная карточка вне выбранного игроком списка — постоянный дар.
  if (!inReserve(spell, mode, known)) return false
  if (list.ids.includes(spell.id)) return true
  return spell.prepared === false
}

export function changePreparation(list: PreparationList, id: string, replace?: string): string[] | undefined {
  if (list.ids.includes(id)) return list.ids.filter(old => old !== id)
  if (list.ids.length < list.limit) return [...list.ids, id]
  if (replace && list.ids.includes(replace)) return list.ids.map(old => old === replace ? id : old)
  // При полной подготовке только игрок может назвать замену.
  return undefined
}
