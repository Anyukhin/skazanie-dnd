import type { Group } from 'three'
import type { CampaignSummonSlug } from './astohan-actor-figures'
import { lesserDemon } from './astohan-lesser-demons'
import { familiars, forestStag, guardian, steed } from './astohan-spirit-animals'
import { aberration, construct, elementalPair, tidalSpirit, woodlandSprite } from './astohan-spirit-elements'
import { arcaneEye, divineBlade, livingBook, mirage, platinumShield } from './astohan-spirit-relics'
import { celestial, faerie, spectre } from './astohan-spirit-court'
import { demon, draconicSpirit } from './astohan-spirit-monsters'

export type { CampaignSummonSlug }
const PREFIX = 'astohan-summon-'

const figures: Record<CampaignSummonSlug, () => Group> = {
  'spiritual-weapon': divineBlade,
  'phantasmal-force': mirage,
  beast: () => guardian(false),
  familiars,
  'phantom-steed': () => steed(false),
  undead: () => spectre(false),
  shadowspawn: () => spectre(true),
  fey: () => faerie(false),
  animal: forestStag,
  'lesser-demon': () => lesserDemon(false),
  'faithful-hound': () => guardian(true),
  'arcane-eye': arcaneEye,
  'greater-steed': () => steed(true),
  'greater-demon': () => demon(false),
  aberration,
  construct,
  elemental: tidalSpirit,
  woodland: woodlandSprite,
  'minor-elementals': elementalPair,
  'animated-object': livingBook,
  'draconic-spirit': draconicSpirit,
  celestial,
  'platinum-shield': platinumShield,
  fiend: () => demon(true),
  'fey-queen': () => faerie(true),
}

export function isCampaignSummonKey(key: string | undefined): key is string {
  return Boolean(key?.startsWith(PREFIX) && Object.hasOwn(figures, key.slice(PREFIX.length)))
}

export function buildCampaignSummon(key: string): Group | null {
  if (!isCampaignSummonKey(key)) return null
  const root = figures[key.slice(PREFIX.length) as CampaignSummonSlug]()
  root.name = key
  root.traverse(node => { node.userData.board3dPickable = false })
  return root
}
