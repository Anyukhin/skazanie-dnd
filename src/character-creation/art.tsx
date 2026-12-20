import { useState } from 'react'
import { itemImageFor, starterItemPresentationFor } from '../item-images'
import { equipmentParts } from './equipment-parts'
import { LanguageSeal, Sailboat, TheatreMask } from './illustrations'
import { TravelGoods, hasTravelArt } from './travel-goods'
export { heroChoiceHint } from './choice-hints'

export type CreationArtKind = 'background' | 'tool' | 'language' | 'equipment' | 'skill' | 'ability'

const starter = (id: string) => `/assets/items/starter-2014/${id}.png`
const item = (id: string) => `/assets/items/item-srd-5-2-1-${id}.png`
const action = (id: string) => `/assets/ui/action-icons/${id}.png`

// Для предысторий берём узнаваемую деталь биографии из иллюстраций игры.
const backgrounds: Record<string, string> = {
  acolyte: starter('prayer-wheel'), artisan: item('smiths-tools'), charlatan: starter('marked-deck'),
  criminal: starter('thieves-tools'), farmer: item('sickle'), 'folk-hero': starter('shovel'),
  guard: item('shield'), 'guild-artisan': item('jewelers-tools'), guide: action('find-the-path'),
  hermit: starter('incense'), merchant: action('jims-glowing-coin'), noble: starter('signet-ring'),
  outlander: starter('hunting-trophy'), sage: starter('reference-book'), scribe: starter('quill'),
  soldier: starter('insignia'), urchin: starter('pet-mouse'), wayfarer: item('explorers-pack'),
  custom: starter('spellbook'),
}

const skills: Record<string, string> = {
  acrobatics: action('jump'), 'animal-handling': action('animal-friendship'), arcana: action('detect-magic'),
  athletics: item('climbers-kit'), deception: action('disguise-self'), history: starter('reference-book'),
  insight: action('detect-thoughts'), intimidation: action('cause-fear'), investigation: action('find-traps'),
  medicine: item('healers-kit'), nature: action('plant-growth'), perception: action('true-seeing'),
  performance: action('bardic-inspiration'), persuasion: action('friends'), religion: item('holy-symbol-amulet'),
  'sleight-of-hand': action('mage-hand'), stealth: action('pass-without-trace'), survival: action('find-the-path'),
}

const abilities: Record<string, string> = {
  str: action('bigby-s-hand'), dex: action('step-of-the-wind'), con: action('resistance'),
  int: starter('spellbook'), wis: '/assets/ui/wisdom.svg', cha: action('charm-person'),
}

const exceptions: Record<string, string> = {
  'dice-set': starter('gaming-dice'), 'playing-cards': starter('playing-cards'), dragonchess: starter('dragonchess'),
  'three-dragon-ante': starter('three-dragon-ante'), 'disguise-kit': starter('disguise-kit'),
  'forgery-kit': starter('quill'), 'navigators-tools': action('find-the-path'), 'poisoners-kit': item('poison-basic'),
  'thieves-tools': starter('thieves-tools'), 'vehicles-land': action('find-steed'),
  'arcane-focus': starter('arcane-focus'), 'druidic-focus': starter('druidic-focus'), net: starter('net'),
  'prayer-book': starter('prayer-book'), 'prayer-wheel': starter('prayer-wheel'),
  'colored-bottles': item('alchemists-supplies'), 'weighted-dice': starter('gaming-dice'),
  'marked-cards': starter('marked-deck'), 'imaginary-duke-ring': starter('signet-ring'),
  'trophy-dagger': item('dagger'), 'trophy-broken-blade': starter('broken-blade'), 'trophy-banner': starter('banner-scrap'),
  'diplomats-pack': starter('ink-bottle'), 'entertainers-pack': starter('disguise-kit'),
  'priests-pack': starter('incense'), 'scholars-pack': starter('reference-book'),
  'burglars-pack': item('crowbar'), 'dungeoneers-pack': item('torch'),
  'animal-feed': item('rations-one-day'), barrel: item('brewers-supplies'), bell: action('alarm'),
  blanket: item('bedroll'), book: starter('reference-book'), 'bottle-glass': item('oil-flask'),
  'case-crossbow-bolt': item('bolts-20'), 'chain-10-feet': action('pact-chain'),
  chest: action('leomund-s-secret-chest'), hammer: item('light-hammer'), 'hammer-sledge': item('maul'),
  ink: starter('ink-bottle'), lamp: item('lantern-hooded'), 'lantern-bullseye': item('lantern-hooded'),
  lock: action('arcane-lock'), 'mess-kit': item('cooks-utensils'), 'miners-pick': item('war-pick'),
  'mount:mastiff': action('mordenkainen-s-faithful-hound'), 'pot-iron': starter('iron-pot'),
  'pole-10-feet': item('quarterstaff'), quiver: item('arrows-20'), robes: starter('clothes'),
  'rope-silk-50-feet': item('rope-hempen-50-feet'), 'sealing-wax': starter('signet-ring'),
  'spikes-iron-10': item('climbers-kit'), tinderbox: action('produce-flame'), vial: item('antitoxin'),
}

function picture(kind: CreationArtKind, id: string, label: string) {
  const sources = kind === 'background' ? backgrounds : kind === 'skill' ? skills : kind === 'ability' ? abilities : exceptions
  if (Object.hasOwn(sources, id)) return sources[id]
  return itemImageFor({ id: `srd_5_2_1:${id.replace(/^barding:srd-5-2-1:/u, '')}` })
    ?? starterItemPresentationFor({ name: label.replace(/ ×\d+$/u, '') })?.image
}

function Painting({ src }: { src?: string }) {
  const [failed, setFailed] = useState('')
  if (!src || failed === src) return <LanguageSeal id="common" />
  return <img loading="lazy" decoding="async" alt="" src={src} onError={() => setFailed(src)} />
}

export function CreationArt({ kind, id, label }: { kind: CreationArtKind; id: string; label: string }) {
  const parts = kind === 'equipment' ? equipmentParts(id) : [id.replaceAll('_', '-')]
  const key = parts[0]
  return <span className="creation-art" aria-hidden="true">
    {kind === 'language' ? <LanguageSeal id={key} />
      : kind === 'background' && key === 'entertainer' ? <TheatreMask />
      : key === 'sailor' || key === 'vehicles-water' || /^vehicle:(galley|keelboat|longship|sailing-ship|warship)$/u.test(key) ? <Sailboat />
      : kind === 'equipment' && hasTravelArt(key) ? <TravelGoods id={key} />
      : parts.length > 1 ? parts.map((part, index) => <span key={index} className="creation-art-part">
        <Painting src={picture(kind, part, label)} />
      </span>)
      : <Painting src={picture(kind, key, label)} />}
  </span>
}
