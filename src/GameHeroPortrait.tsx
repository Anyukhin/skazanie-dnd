import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { HeroFaceInitials, hasHeroPortrait, heroFaceMode, heroFaceStyle } from './app-shared'
import { ancestryOf, speciesLayer, validAppearance } from './character-creation/appearance'
import { AppearanceMiniature } from './character-creation/AppearanceMiniature'
import type { CampaignHero } from './types'
import { portraitCache, type Portrait } from './character-creation/portrait-cache'

export { portraitCache }

const cache = portraitCache()

function PortraitImage({ id, portrait }: { id: string; portrait: Portrait }) {
  const [url, setUrl] = useState(() => cache.get(id))
  useEffect(() => cache.subscribe(id, portrait, setUrl), [id])
  return url ? <img src={url} alt="" /> : <AppearanceMiniature {...portrait} />
}

type Props = { player: CampaignHero | undefined; className: string; style?: CSSProperties; children?: ReactNode; as?: 'span' | 'div' }

export function GameHeroPortrait({ player, className, style, children, as: Frame = 'span' }: Props) {
  const customization = player?.appearanceV1
  const source = player?.portrait?.trim()
  if (!player || player.portraitCustom || (source && source !== '/assets/party-portraits.png') || !validAppearance(customization)) {
    return <Frame className={className} data-face={heroFaceMode(player)} style={heroFaceStyle(player, style)}>
      {!hasHeroPortrait(player) && <HeroFaceInitials hero={player} />}{children}
    </Frame>
  }
  const speciesId = player.abilityGeneration?.speciesOptionId || speciesLayer(player.species || '') || ancestryOf(player.species || '')
  const portrait = { classId: player.characterClass ?? player.role ?? '', speciesId, customization }
  // Новый ключ сразу убирает предыдущего героя, даже до выполнения эффекта.
  const id = JSON.stringify(portrait)
  return <Frame className={className} data-face="appearance" style={style}>
    <PortraitImage key={id} id={id} portrait={portrait} />{children}
  </Frame>
}
