import * as THREE from 'three'
import type { ActorModelInput, ActorModelManifestEntry } from './actor-models'
import { buildAstohanChimeraFamily } from './astohan-chimera-family'
import { buildAstohanBeast } from './astohan-beasts'
import { buildAstohanUndead } from './astohan-undead'
import { buildAstohanGiant } from './astohan-giants'
import { buildAstohanRaider, decorateRaider } from './astohan-raider-figures'
import { buildBarbedDevil } from './astohan-barbed-devil'

// Открытые имена бестиария. Служебный ID врага содержит скрытую информацию
// при маскировке, поэтому выбор работает только по подписи и публичному типу.
const species: Readonly<Record<string, readonly [string, string]>> = {
  'air-elemental': ['Воздушный элементаль', 'elemental'],
  'awakened-shrub': ['Пробуждённый куст', 'plant'],
  'bandit': ['Разбойник', 'humanoid'],
  'bandit-captain': ['Капитан разбойников', 'humanoid'],
  'banshee': ['Баньши', 'undead'],
  'barbed-devil': ['Шипастый дьявол', 'fiend'],
  'basilisk': ['Василиск', 'monstrosity'],
  'berserker': ['Берсерк', 'humanoid'],
  'brown-bear': ['Бурый медведь', 'beast'],
  'bugbear': ['Багбир', 'humanoid'],
  'chimera': ['Химера', 'monstrosity'],
  'couatl': ['Коатль', 'celestial'],
  'crawling-claw': ['Ползающая рука', 'undead'],
  'cyclops': ['Циклоп', 'giant'],
  'dire-wolf': ['Лютый волк', 'beast'],
  'displacer-beast': ['Ускользающий зверь', 'monstrosity'],
  'ettin': ['Эттин', 'giant'],
  'flameskull': ['Пылающий череп', 'undead'],
  'ghast': ['Вурдалак', 'undead'],
  'ghost': ['Привидение', 'undead'],
  'ghoul': ['Упырь', 'undead'],
  'giant-boar': ['Гигантский кабан', 'beast'],
  'giant-rat': ['Гигантская крыса', 'beast'],
  'giant-spider': ['Гигантский паук', 'beast'],
  'gnoll': ['Гнолл', 'humanoid'],
  'goblin': ['Гоблин', 'humanoid'],
  'gorgon': ['Горгона', 'monstrosity'],
  'harpy': ['Гарпия', 'monstrosity'],
  'hell-hound': ['Адская гончая', 'fiend'],
  'hill-giant': ['Холмовой великан', 'giant'],
  'hobgoblin': ['Хобгоблин', 'humanoid'],
  'hyena': ['Гиена', 'beast'],
  'jackal': ['Шакал', 'beast'],
  'lion': ['Лев', 'beast'],
  'manticore': ['Мантикора', 'monstrosity'],
  'minotaur-skeleton': ['Скелет минотавра', 'undead'],
  'mummy': ['Мумия', 'undead'],
  'ogre': ['Огр', 'giant'],
  'orc': ['Орк', 'humanoid'],
  'owlbear': ['Совомед', 'monstrosity'],
  'red-dragon-wyrmling': ['Вирмлинг красного дракона', 'dragon'],
  'skeleton': ['Скелет', 'undead'],
  'specter': ['Спектр', 'undead'],
  'spider': ['Паук', 'beast'],
  'troll': ['Тролль', 'giant'],
  'vampire-spawn': ['Порождение вампира', 'undead'],
  'veteran': ['Ветеран', 'humanoid'],
  'water-elemental': ['Водяной элементаль', 'elemental'],
  'wight': ['Умертвие', 'undead'],
  'wolf': ['Волк', 'beast'],
  'wyvern': ['Виверна', 'dragon'],
  'young-red-dragon': ['Молодой красный дракон', 'dragon'],
  'zombie': ['Зомби', 'undead'],
}

export { species as campaignEnemySpecies }

const HUMAN_RAIDER_MODEL = 'traveler'
const CAMPAIGN_DRAGON_URL = '/assets/models/cethiel/dragon-15190f872082e85af253/dragon.glb'
const HEIGHT_OVERRIDES: Readonly<Record<string, Pick<ActorModelManifestEntry, 'height' | 'nativeStature'>>> = {
  'crawling-claw': { height: .30, nativeStature: 'tiny' },
  flameskull: { height: .48, nativeStature: 'tiny' },
  spider: { nativeStature: 'tiny' },
  'giant-spider': { height: .78 },
  'giant-rat': { height: .73, nativeStature: 'small' },
  'awakened-shrub': { height: .72, nativeStature: 'small' },
  basilisk: { height: .80 },
  'giant-boar': { height: 1 },
  jackal: { height: .70, nativeStature: 'small' },
  hyena: { height: .85 },
  'hill-giant': { height: 1.45 },
  cyclops: { height: 1.45 },
}
const existing: Readonly<Record<string,string>> = {
  wolf:'wolf', spider:'spider', 'giant-spider':'spider', 'giant-rat':'rat',
  goblin:'goblin-quaternius', skeleton:'skeleton-quaternius',
  'young-red-dragon':'dragon', 'red-dragon-wyrmling':'dragon',
  bandit: HUMAN_RAIDER_MODEL, 'bandit-captain': HUMAN_RAIDER_MODEL, veteran: HUMAN_RAIDER_MODEL, berserker: HUMAN_RAIDER_MODEL,
}

const nameKey = (v: string) => v.toLowerCase().trim().replace(/ё/gu,'е').replace(/[-_]/gu,' ').replace(/\s+\d+$/u,'')
const byPublicName = new Map(Object.entries(species).flatMap(([slug,[name]]) =>
  [[nameKey(name),slug], [nameKey(slug),slug]] as [string,string][]))
for (const [label, slug] of [
  ['Бандит', 'bandit'], ['Гоблин-воин', 'goblin'], ['Гнолл-воин', 'gnoll'],
  ['Атаман бандитов', 'bandit-captain'], ['Воитель-ветеран', 'veteran'],
]) byPublicName.set(nameKey(label), slug)
export function campaignEnemySlug(input: Pick<ActorModelInput,'kind'|'archetype'|'label'>): string | null {
  if (input.kind !== 'enemy' && input.kind !== 'summon') return null
  const slug = byPublicName.get(nameKey(input.label))
  if (!slug) return null
  const type = nameKey(input.archetype ?? '')
  const srdGnoll = slug === 'gnoll' && type === 'fiend' && nameKey(input.label) === 'гнолл воин'
  if (type && type !== species[slug][1] && type !== nameKey(slug) && !srdGnoll) return null
  return slug
}

const prefix = 'astohan-figure-'
export function authoredEnemyEntry(input: ActorModelInput, models: readonly ActorModelManifestEntry[]): ActorModelManifestEntry | null {
  const slug = input.modelKey?.startsWith(prefix) ? input.modelKey.slice(prefix.length) : campaignEnemySlug(input)
  if (!slug || !Object.hasOwn(species,slug)) return null
  const baseKey = existing[slug]
  if (baseKey) {
    const entry = models.find(m=>m.key===baseKey)
    if (!entry) return null
    if (baseKey === 'dragon') return {
      ...entry, key: 'astohan-red-dragon', url: CAMPAIGN_DRAGON_URL, height: slug === 'red-dragon-wyrmling' ? 1.5 : entry.height,
      rights: { ...entry.rights, notes: 'Исходная сетка. Происхождение и лицензия — cethiel/dragon-15190f872082e85af253/NOTICE.json.' },
    }
    if (baseKey === HUMAN_RAIDER_MODEL) return { ...entry, equipmentUrl: undefined }
    return HEIGHT_OVERRIDES[slug] ? { ...entry, ...HEIGHT_OVERRIDES[slug] } : entry
  }
  const type = species[slug][1]
  const profile = type === 'undead' ? 'skeleton' : type === 'giant' || type === 'humanoid' ? 'warrior' : 'beast'
  return {key:prefix+slug, name_ru:species[slug][0], profile, height:1.25, ...HEIGHT_OVERRIDES[slug], url:null, outfit:'builtin', rights:{source:'Сказание',license:'original'}}
}

export function buildCampaignEnemy(key: string): THREE.Group | null {
  if (!key.startsWith(prefix)) return null
  const slug = key.slice(prefix.length)
  return buildAstohanBeast(slug) ?? buildAstohanChimeraFamily(slug) ?? buildAstohanUndead(slug) ?? buildAstohanGiant(slug)
    ?? buildAstohanRaider(slug) ?? (slug === 'barbed-devil' ? buildBarbedDevil() : null)
}

export function dressCampaignEnemy(root: THREE.Group, input: ActorModelInput) {
  if (input.modelKey) return
  const slug = campaignEnemySlug(input)
  if (slug && existing[slug] === HUMAN_RAIDER_MODEL) decorateRaider(root,slug)
}
