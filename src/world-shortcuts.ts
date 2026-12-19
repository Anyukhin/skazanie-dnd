// Узкий список клавиш, которыми 3D-поле может управлять общей панелью.
const combatCodes = new Set([
  'KeyK', 'KeyL', 'KeyZ', 'KeyC', 'KeyV', 'KeyU', 'KeyX', 'KeyF', 'KeyT',
  'Minus', 'Equal', 'ControlLeft', 'ControlRight',
])
export function combatKey(code: unknown): code is string {
  return typeof code === 'string' && (combatCodes.has(code) || /^(Digit|Numpad)\d$/.test(code))
}

export type FieldSection = 'characters' | 'inventory' | 'tasks' | 'spells' | 'reactions'
export function fieldSection(code: unknown): FieldSection | undefined {
  switch (code) {
    case 'Tab': return 'characters'
    case 'KeyI': return 'inventory'
    case 'KeyJ': return 'tasks'
    case 'KeyK': return 'spells'
    case 'KeyL': return 'reactions'
  }
}

export function acceptsFieldKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.metaKey) return false
  if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox]')) return false
  return true
}
