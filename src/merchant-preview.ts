/** Все суммы — целые медные монеты. Положительная разница уходит из кошелька в кассу. */
export function tradeBalances(balanceCp: number, purseCp: number | undefined, delta: number) {
  return { wallet: balanceCp - delta, till: purseCp == null ? null : purseCp + delta }
}

type Line = { cost: number; valid: boolean }

export function barterPreview(offered: Line[], requested: Line[], balanceCp: number, purseCp: number | undefined, gold: number) {
  const offeredCp = offered.reduce((sum, row) => sum + row.cost, 0)
  const requestedCp = requested.reduce((sum, row) => sum + row.cost, 0)
  const change = Math.max(0, offeredCp - requestedCp)
  const difference = Math.max(0, requestedCp - offeredCp)
  const both = offered.length > 0 && requested.length > 0
  const invalid = [...offered, ...requested].some(row => !row.valid)
  const problem = invalid ? 'invalid'
    : !both ? 'incomplete'
    : difference > balanceCp || gold > balanceCp ? 'wallet'
    : change > (purseCp ?? Infinity) ? 'till'
    : gold < difference ? 'short'
    : gold !== difference ? 'excess' : null
  return { offeredCp, requestedCp, change, difference, both, invalid, problem }
}
