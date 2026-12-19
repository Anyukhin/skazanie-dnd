export type ChronicleFilter = 'all' | 'story' | 'combat' | 'party'

export const CHRONICLE_FILTERS: readonly ChronicleFilter[]
export function recentChronicleMessages(messages: readonly import('./types').Message[]): import('./types').Message[]
export function chronicleMessageText(text: string): string

export function chronicleMatchesFilter(
  speaker: 'narrator' | 'player' | 'system',
  filter: ChronicleFilter,
  isStoryCard?: boolean,
): boolean

export function isChronicleNearBottom(
  viewport: { scrollHeight: number; clientHeight: number; scrollTop: number },
  threshold?: number,
): boolean

export function chronicleFollowAfterScroll(
  viewport: { scrollHeight: number; clientHeight: number; scrollTop: number },
  previousScrollTop: number,
  following: boolean,
): boolean
