import { useEffect, useState } from 'react'
import type { Enemy } from './types'

export function visibleThreatTarget(enemies: Enemy[], preferred: (string | null | undefined)[],
  visible: (enemy: Enemy) => boolean, distance: (enemy: Enemy) => number) {
  // У слышимого врага нет видимой карточки. Даже старое выделение его не раскроет.
  const known = enemies.filter(enemy => enemy.alive && (enemy.healthKnown || enemy.healthStatus) && visible(enemy))
  for (const id of preferred) {
    const target = id && known.find(enemy => enemy.id === id)
    if (target) return target
  }
  return known.reduce<Enemy | undefined>((best, enemy) =>
    !best || distance(enemy) < distance(best) ? enemy : best, undefined)
}

export function useThreatAlt(enabled: boolean) {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!enabled) return
    return listenForThreatAlt(setHeld)
  }, [enabled])
  return [enabled && held, (active: boolean) => setHeld(enabled && active)] as const
}

// Отпускание принимаем и после смены версии боя, иначе подсветка останется на поле.
export function frameThreatAlt(input: { held?: unknown, locationId?: unknown, version?: unknown },
  combat: { locationId: string, version: number } | null, focused: boolean) {
  if (input.held === false) return false
  if (input.held === true && focused && combat && input.locationId === combat.locationId && input.version === combat.version) return true
}

export function listenForThreatAlt(setHeld: (held: boolean) => void) {
  const blocked = () => document.hidden
    || document.activeElement?.closest('input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox], [role=combobox]')
    || document.querySelector('dialog[open]:not(.open-world-party), [aria-modal=true]:not(.open-world-party), [role=alertdialog], .board3d-view[open], .neutral-token-menu')
  const reset = () => setHeld(false)
  const guard = () => { if (blocked()) reset() }
  // Слушаем до штатного обработчика Alt и не отменяем подсветку предметов.
  const down = (event: KeyboardEvent) => {
    if (event.key === 'Alt' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.isComposing && !blocked()) setHeld(true)
  }
  const up = (event: KeyboardEvent) => { if (event.key === 'Alt' || !event.altKey) reset() }
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  window.addEventListener('keydown', down, options)
  window.addEventListener('keyup', up, options)
  window.addEventListener('blur', reset, { signal: controller.signal })
  document.addEventListener('visibilitychange', reset, options)
  document.addEventListener('focusin', guard, options)
  document.addEventListener('beforeinput', reset, options)
  document.addEventListener('toggle', guard, options)
  return () => { controller.abort(); reset() }
}
