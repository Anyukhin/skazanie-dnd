/** Проценты от текущего кегля. Настройки действуют только в данном браузере. */
export const TEXT_SCALE_MIN = 80
export const TEXT_SCALE_MAX = 130
export const TEXT_SCALE_STEP = 5
export const TEXT_SCALE_DEFAULT = 100

const storageKeys = {
  chronicle: 'skazanie.ui.chronicle-text',
  hud: 'skazanie.ui.hud-text',
}
export type TableTextZone = keyof typeof storageKeys
export type TableTextScale = Record<TableTextZone, number>

function checkedPercent(value: number) {
  return Number.isInteger(value) && value >= TEXT_SCALE_MIN && value <= TEXT_SCALE_MAX && value % TEXT_SCALE_STEP === 0
    ? value : TEXT_SCALE_DEFAULT
}

export function loadTableTextScale(): TableTextScale {
  function read(zone: TableTextZone) {
    try {
      return checkedPercent(Number(window.localStorage.getItem(storageKeys[zone])))
    } catch { return TEXT_SCALE_DEFAULT }
  }
  return { chronicle: read('chronicle'), hud: read('hud') }
}

export function saveTableTextScale(zone: TableTextZone, value: number) {
  const percent = checkedPercent(value)
  try {
    if (percent === TEXT_SCALE_DEFAULT) window.localStorage.removeItem(storageKeys[zone])
    else window.localStorage.setItem(storageKeys[zone], String(percent))
  } catch { /* При запрете записи размер остаётся в состоянии приложения. */ }
  return percent
}
