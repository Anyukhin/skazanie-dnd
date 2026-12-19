import type { RefObject } from 'react'

/** Дожидаемся перехода на нужный шаг, в том числе при повторном отказе. */
export function focusChoice(main: RefObject<HTMLElement | null>, selector: string) {
  requestAnimationFrame(() => {
    const target = main.current?.querySelector<HTMLElement>(selector) ?? main.current?.firstElementChild
    if (!(target instanceof HTMLElement)) return
    target.tabIndex = -1
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'start', inline: 'nearest' })
  })
}
