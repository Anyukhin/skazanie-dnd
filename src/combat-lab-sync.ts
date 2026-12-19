/** Разрешения одиночного стенда не переносятся в общую комнату. */
export function labControls(shared: boolean, current: { canAct?: boolean; canAuto?: boolean } | null) {
  return {
    manual: !!current && (!shared || current.canAct === true),
    auto: !!current && (!shared || current.canAuto === true),
  }
}

export function labFrameUpdate(
  current: { id: string; version: number; frame: { index: number } },
  next: { id: string; version: number; frames: { index: number }[] },
) {
  // При смене боя старый курсор мог отрезать начало новой записи.
  if (current.id !== next.id) return 'reload'
  if (next.version <= current.version) return 'ignore'
  const first = next.frames.find(frame => frame.index > current.frame.index)
  return first && first.index === current.frame.index + 1 ? 'append' : 'reload'
}
