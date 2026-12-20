import { appearanceChoices, beastHeads, speciesVisualId } from './appearance'
import catalog from '../../data/hero-appearance-v1.json'
import type { HeroAppearanceV1 } from '../types'

const face = {
  broad: 'M22 30 33 17 64 16 77 27 77 59 65 74 40 77 24 61Z',
  angular: 'M25 29 34 15 64 14 74 27 72 52 62 68 48 78 30 62Z',
  round: 'M23 32Q24 13 50 13T77 35L76 54Q72 74 50 75T23 52Z',
  oval: 'M26 34Q25 12 50 12T74 34L72 52Q66 76 49 78 28 71 26 45Z',
}
const hair = {
  short: 'M21 43 20 24 28 13 38 14 41 8 52 12 61 8 74 17 79 31 74 41 69 28 57 29 43 24 31 31 27 44Z',
  swept: 'M23 45 16 29 23 14 44 6 68 8 82 20 73 19 77 37 66 25 51 24 32 30Z',
  long: 'M22 67 19 34Q18 7 50 8T81 34L77 73 69 48 70 35 47 20 28 35 31 49Z',
  braid: 'M25 45 18 27 29 12 47 5 64 9 78 20 76 39 69 31 57 27 43 18 30 31Z',
  crest: 'M34 28 37 11 46 3 58 1 54 7 69 7 61 22 56 33 45 25Z',
  bald: '',
}
const beard = {
  none: '',
  short: 'M24 45 35 56 50 60 65 55 75 44 73 64 57 76 44 77 27 64Z',
  long: 'M22 41 34 54 51 58 65 53 76 41 76 67 67 81 50 98 32 80 24 76Z',
  braided: 'M22 41 34 55 50 59 65 55 76 42 74 65 58 77 61 83 50 99 40 84 43 77 25 65Z',
  moustache: '',
}

// Маленькие портреты работают и без WebGL. Цвета берём из тех же палитр, что и у фигурки.
export function AppearanceMiniature({ speciesId, customization: look }: { speciesId: string; customization: HeroAppearanceV1 }) {
  const id = speciesVisualId(speciesId)
  const index = beastHeads.indexOf(id)
  if (index >= 0) {
    const variant = appearanceChoices(id)?.presets.findIndex(item => item.look.face === look.face) ?? 0
    const x = (index % 3 * 3 + Math.max(0, variant)) * 160
    const y = Math.floor(index / 3) * 160
    return <svg viewBox={`${x} ${y} 160 160`} overflow="hidden" aria-hidden="true">
      <image href="/assets/species/hero-presets.webp" width="1440" height="1120" />
    </svg>
  }
  const skin = catalog.colors.skinTone[look.skinTone]
  const locks = catalog.colors.hairColor[look.hairColor]
  const eyes = catalog.colors.eyeColor[look.eyeColor]
  const pointed = /elf|gnome|orc|tiefling|goblin|verdan|boggart|khoravar|eladrin|shadar-kai/.test(speciesId)
  const horns = /tiefling|dragonborn|minotaur|satyr|bariaur/.test(speciesId)
  return <svg viewBox="0 0 100 100" aria-hidden="true">
    <path d="M0 100 8 81 42 67H58L91 81 100 100" fill="#79503a" />
    <path d="M1 100 9 82 40 70 37 76 15 86 31 88 47 100M98 100 91 82 61 70 66 77 85 85 67 90 55 100" fill="#cc9c58" />
    <path d="M17 100 33 77 39 57H63L68 78 84 100" fill={skin} />
    <path d="M24 97 38 64 67 69 54 84" fill="#2c151c" opacity=".58" />
    {look.hair === 'long' && <path d="M20 30 16 64 9 81 32 76 42 66 59 63 74 84 89 83 80 41" fill={locks} />}
    {look.hair === 'braid' && <g fill={locks} stroke="#2b161788" strokeWidth="2">
      {[42, 52, 62, 72, 82].map((y, i) => <ellipse key={y} cx={76 + i % 2 * 4} cy={y} rx={8 - i / 2} ry="9" />)}
      <path d="M71 80H82" stroke="#f8c064" strokeWidth="4" />
    </g>}
    <path d={pointed ? 'M34 53 18 48 4 25 31 37M66 54 83 47 96 24 70 38' : 'M29 52 19 47 16 37 26 35M69 51 80 47 84 38 73 35'} fill={skin} />
    <path d={face[look.face]} fill={skin} />
    <path d="M49 15 65 17 72 33 70 54 61 66 49 72 43 65 56 61 50 52" fill="#412433" opacity=".32" />
    <path d="M26 36 42 38 44 45 32 46M54 38 73 34 68 45 54 47" fill="#2c191b" opacity=".54" />
    <path d="M29 29 43 23 48 28 30 32M29 48 39 49 32 53M49 37 49 52 43 50" fill="#ffe4ae" opacity=".42" />
    <path d="M43 51 50 49 54 51 49 55Z" fill="#472627" opacity=".67" />
    {[36, 61].map((x) => <g key={x}>
      <ellipse cx={x} cy="42" rx="5.6" ry="2.6" fill="#f3d9b7" />
      <circle cx={x} cy="42" r="3" fill={eyes} />
      <circle cx={x} cy="42" r="1.6" fill="#231821" />
      <path d={`M${x - 6} 43q4 -9 12 -2q-7 -2 -12 2`} fill="#382029" />
    </g>)}
    <path d="M26 34 35 33 45 37 44 40 34 37 29 37M52 37 64 32 71 34 65 36 53 40" fill={locks} />
    {look.hair !== 'bald' && <g fill={locks}>
      <path d={hair[look.hair]} />
      <path d={look.hair === 'crest' ? 'M40 23 41 13 54 5 46 18' : 'M23 26 34 13 55 10 38 16 30 24'} fill="#ffda99" opacity=".29" />
    </g>}
    {horns && <path d="M34 22Q14 18 8 2L8 16 17 30 27 32ZM65 22Q83 18 92 2L92 16 83 30 73 32Z" fill="#d4ae7d" />}
    {look.beard !== 'none' && <g fill={locks}>
      {look.beard !== 'moustache' && <path d={beard[look.beard]} />}
      <path d="M27 67 36 54 48 53 49 57 40 60ZM49 57 50 53 64 54 73 67 60 61Z" />
      {look.beard === 'braided' && <path d="M41 78H59M44 88 53 81" stroke="#e9b65d" strokeWidth="4" />}
      {look.beard === 'long' && <path d="M31 63 41 68 46 88 36 76" fill="#ffe4ac" opacity=".22" />}
    </g>}
    <path d="M40 60 48 59 58 60 49 62Z" fill="#42262b" />
    {look.beard === 'braided' && <path d="M36 64 48 73 55 68M52 73 63 64 56 74" fill="#5b2b1d" opacity=".6" />}
    {/orc|goblin|boggart/.test(speciesId) && <path d="M35 55 42 62 37 63M64 55 57 62 62 63" fill="#efe4ba" />}
  </svg>
}
