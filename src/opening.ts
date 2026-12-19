/** Вход по приглашению тоже считается запуском вкладки. При возврате
 * на главную после игры заставка уже не нужна. */
export function claimOpening(
  url: URL,
  navigation: NavigationTimingType | undefined,
  reducedMotion: boolean,
  session: Pick<Storage, 'getItem' | 'setItem'>,
): boolean {
  const key = 'skazanie:opening-seen'
  if (session.getItem(key)) return false
  session.setItem(key, '1')
  return !reducedMotion && (!navigation || navigation === 'navigate')
    && url.pathname === '/' && !url.hash
    && [...url.searchParams.keys()].every((name) => name === 'setup')
}

export function shouldShowOpening(): boolean {
  try {
    const [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
    return claimOpening(new URL(location.href), navigation?.type,
      matchMedia('(prefers-reduced-motion: reduce)').matches, sessionStorage)
  } catch {
    // Без доступа к хранилищу нельзя гарантировать однократный показ.
    return false
  }
}
