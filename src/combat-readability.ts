/**
 * Чистые помощники «бой читается» (задача И1): чем бьёт щелчок по врагу по
 * умолчанию. Компоненты зовут их, а тесты (`test/combat-readability.test.mjs`)
 * проверяют без браузера.
 */

/** Боевая вещь героя в том виде, в каком её видит панель действий. */
export type WeaponCandidate = {
  id: string
  type: string
  equipped?: boolean
  equipped_slot?: string | null
  combat?: { kind?: string } | null
}

/**
 * Чем бьёт щелчок по врагу, пока игрок сам ничего не выбрал на панели.
 * `base` — идентификатор плитки «Базовая атака» (`BASE_ATTACK_ID`).
 *
 * Первым идёт оружие главной руки: воин с длинным мечом и щитом бьёт мечом, а
 * не кулаком. Вторая рука (`equipped_slot: 'off_hand'`) — только если главной
 * нет. Без надетого оружия — первое оружие из сумки, как и раньше; без оружия
 * вовсе — базовая атака (безоружный герой, монах). Метательная область
 * (граната) щелчком по врагу не бросается, поэтому выбором по умолчанию не
 * бывает никогда.
 */
export function defaultWeaponSelectionId(items: readonly WeaponCandidate[], base: string): string {
  const weapons = items.filter((item) => item.type === 'weapon' && item.combat?.kind !== 'thrown-area')
  const mainHand = weapons.find((item) => item.equipped && item.equipped_slot !== 'off_hand')
  const offHand = weapons.find((item) => item.equipped)
  return (mainHand ?? offHand ?? weapons[0])?.id ?? base
}

/** Что панель помнит о выборе оружия: чей ход, был ли выбор явным и что было по умолчанию. */
export type WeaponChoiceMemory = { actorId: string; explicit: boolean; defaultId: string }

/**
 * Следующий выбор оружия после того, как у героя поменялись вещи или ход.
 *
 * - Сменился герой — выбор по умолчанию, явный выбор забыт.
 * - Вещи появились позже места героя (готовый лист, мастер героя, открытая
 *   вкладка) или в «Вещах» сменили оружие главной руки — панель идёт за
 *   главной рукой, если игрок сам ничего не выбирал или выбрал как раз прежнее
 *   оружие по умолчанию.
 * - Выбранной вещи больше нет (продана, выброшена) — выбор по умолчанию.
 * - Иначе явный выбор игрока остаётся как есть.
 */
export function nextWeaponSelection(
  memory: WeaponChoiceMemory | null,
  input: { actorId: string; selectedId: string; defaultId: string; availableIds: readonly string[]; base: string },
): { selectedId: string; memory: WeaponChoiceMemory } {
  const fresh = { selectedId: input.defaultId, memory: { actorId: input.actorId, explicit: false, defaultId: input.defaultId } }
  if (!memory || memory.actorId !== input.actorId) return fresh
  const selectionGone = input.selectedId !== input.base && !input.availableIds.includes(input.selectedId)
  if (selectionGone) return fresh
  if (memory.defaultId !== input.defaultId) {
    const followDefault = !memory.explicit || input.selectedId === memory.defaultId
    return followDefault ? fresh : { selectedId: input.selectedId, memory: { ...memory, defaultId: input.defaultId } }
  }
  return { selectedId: input.selectedId, memory }
}
