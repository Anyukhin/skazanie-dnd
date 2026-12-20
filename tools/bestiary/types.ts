import type { ActorModelInput } from '../../src/actor-models'

export interface Card {
  id: string
  number: number
  name: string
  group: string
  role: string
  spoiler: boolean
  actor: ActorModelInput
  side: number
  portrait?: string
  locations: string[]
  locationsByStatId?: Record<string, string[]>
  traits: {name: string; summary: string}[]
  statIds: string[]
  formId?: string
  sourceSpellId?: string
}

export type Edition = 'dnd_5e_2014' | 'srd_5_2_1' | 'authored'
export type Ability = {
  id: string
  entryId: string
  name: string
  section: string
  summary: string
  status: 'verified' | 'partial' | 'reference'
  parameters: Record<string, unknown>
  supportNote?: string
  raw: Record<string, unknown>
  evidence: string[]
}
export interface Monster {
  id: string
  name: string
  edition: Edition
  image: string
  description: string
  hp: number
  ac: number
  xp: number
  cr: string
  side: number
  creatureType: string
  size: string
  spoiler: boolean
  statBlock: Record<string, unknown>
  abilities: Ability[]
}
export interface Skill {
  id: string
  name: string
  summary: string
  variants: {monsterId: string; entryId: string}[]
}
export interface Book {
  cards: Card[]
  monsters: Monster[]
  abilities: Skill[]
}

export const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const esc = (value: unknown) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export const number = (card: Card) => '№ ' + String(card.number).padStart(2, '0')
export const edition = { dnd_5e_2014: 'D&D 2014', srd_5_2_1: 'SRD 5.2.1', authored: 'Сказание' }
