import { useState } from 'react'
import type { PlayerRequestKind } from './types'

function emptyDrafts(campaign: string, hero: string) {
  return { campaign, hero, kind: 'action' as PlayerRequestKind, action: '', discussion: '', question: '' }
}

/** Черновики живут только до смены героя или кампании, включая ответы на старую отправку. */
export function useChronicleDrafts(campaign: string, hero: string) {
  const [drafts, setDrafts] = useState(() => emptyDrafts(campaign, hero))
  if (drafts.hero !== hero || drafts.campaign !== campaign) setDrafts(emptyDrafts(campaign, hero))
  const requestKind = drafts.kind
  function setRequestKind(kind: PlayerRequestKind) {
    setDrafts(current => current.hero === hero && current.campaign === campaign && current.kind === requestKind
      ? { ...current, kind } : current)
  }
  function setFreeText(value: string, kind = requestKind) {
    setDrafts(current => {
      if (current.hero !== hero || current.campaign !== campaign) return current
      if (!value && current[kind] !== drafts[kind]) return current
      return { ...current, [kind]: value }
    })
  }
  return { requestKind, setRequestKind, freeText: drafts[requestKind], setFreeText }
}
