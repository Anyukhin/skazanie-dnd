import type { CityErrand } from '../../src/types'

export function residentErrands(errands: Record<string, CityErrand>, resident: string) {
  return Object.entries(errands).filter(([, step]) =>
    !step.done && step.resident_id === resident && step.choices.length > 0)
}
