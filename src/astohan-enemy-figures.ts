import * as THREE from 'three'
import type { ActorModelInput, ActorModelManifestEntry } from './actor-models'
import { buildAstohanChimeraFamily } from './astohan-chimera-family'
import { buildAstohanBeast } from './astohan-beasts'
import { buildAstohanUndead } from './astohan-undead'
import { buildAstohanGiant } from './astohan-giants'
import { buildAstohanRaider, decorateRaider } from './astohan-raider-figures'
import { isOutlaw } from './astohan-outlaws'
import { buildBarbedDevil } from './astohan-barbed-devil'
import { buildChuul } from './astohan-chuul'
import { fireElemental, earthElemental, xorn } from './astohan-deep-elementals'
import { hippopotamus, awakenedTree, violetFungus } from './astohan-lakeside-creatures'
import { ogreZombie, scaledRaider } from './astohan-lake-raiders'
import { hollowArmour } from './astohan-hollow-armour'
import { mawDemon, lesserDemon } from './astohan-lesser-demons'
import { mimic, ooze } from './astohan-dungeon-creatures'
import { buildAstohanFauna } from './astohan-fauna'
import { buildAstohanMonstrosity } from './astohan-monstrosities'

// Открытые имена бестиария. Служебный ID врага содержит скрытую информацию
// при маскировке, поэтому выбор работает только по подписи и публичному типу.
const species: Readonly<Record<string, readonly [string, string]>> = {
  'air-elemental': ['Воздушный элементаль', 'elemental'],
  'earth-elemental': ['Земляной элементаль', 'elemental'],
  'fire-elemental': ['Огненный элементаль', 'elemental'],
  xorn: ['Зорн', 'elemental'],
  hippopotamus: ['Гиппопотам', 'beast'],
  'awakened-tree': ['Пробуждённое дерево', 'plant'],
  'violet-fungus': ['Лиловый гриб', 'plant'],
  kobold: ['Кобольд', 'humanoid'],
  'sahuagin-warrior': ['Воин сахуагинов', 'fiend'],
  'ogre-zombie': ['Огр-зомби', 'undead'],
  'animated-armor': ['Оживлённый доспех', 'construct'],
  'helmed-horror': ['Шлемоносный ужас', 'construct'],
  'maw-demon': ['Пастный демон', 'fiend'],
  'lesser-demon': ['Малый демон', 'fiend'],
  dretch: ['Дретч', 'fiend'],
  mimic: ['Мимик', 'monstrosity'],
  'gelatinous-cube': ['Студенистый куб', 'ooze'],
  'black-pudding': ['Чёрная слизь', 'ooze'],
  'ochre-jelly': ['Золотистый студень', 'ooze'],
  'giant-fire-beetle': ['Гигантский огненный жук', 'beast'],
  'giant-centipede': ['Гигантская многоножка', 'beast'],
  'giant-wolf-spider': ['Гигантский паук-волк', 'beast'],
  'giant-scorpion': ['Гигантский скорпион', 'beast'],
  'giant-crocodile': ['Гигантский крокодил', 'beast'],
  'giant-elk': ['Гигантский лось', 'celestial'],
  scorpion: ['Скорпион', 'beast'],
  ankylosaurus: ['Анкилозавр', 'beast'],
  tiger: ['Тигр', 'beast'],
  mammoth: ['Мамонт', 'beast'],
  'lake-serpent': ['Морской змей', 'elemental'],
  'sea-serpent': ['Морской змей', 'beast'],
  'young-white-dragon': ['Молодой белый дракон', 'dragon'],
  'young-brass-dragon': ['Молодой латунный дракон', 'dragon'],
  minotaur: ['Минотавр', 'monstrosity'],
  'minotaur-of-baphomet': ['Минотавр Бафомета', 'monstrosity'],
  homunculus: ['Гомункул', 'construct'],
  lemure: ['Лемур', 'fiend'],
  imp: ['Бес', 'fiend'],
  wererat: ['Веркрыса', 'humanoid'],
  werewolf: ['Вервольф', 'humanoid'],
  succubus: ['Суккуб / Инкуб', 'fiend'],
  'flesh-golem': ['Мясной голем', 'construct'],
  medusa: ['Медуза', 'monstrosity'],
  vrock: ['Врок', 'fiend'],
  drider: ['Драук', 'monstrosity'],
  'goblin-minion': ['Гоблин-налётчик', 'humanoid'],
  'goblin-warrior': ['Гоблин-воин', 'humanoid'],
  'gnoll-warrior': ['Гнолл-воин', 'fiend'],
  'awakened-shrub': ['Пробуждённый куст', 'plant'],
  'bandit': ['Разбойник', 'humanoid'],
  'bandit-captain': ['Капитан разбойников', 'humanoid'],
  'srd-bandit': ['Бандит', 'humanoid'],
  'srd-bandit-captain': ['Атаман бандитов', 'humanoid'],
  'tough-boss': ['Босс громил', 'humanoid'],
  'guard': ['Стражник', 'humanoid'],
  'cultist': ['Культист', 'humanoid'],
  'cult-fanatic': ['Фанатик культа', 'humanoid'],
  'acolyte': ['Прислужник', 'humanoid'],
  'mage': ['Маг', 'humanoid'],
  'commoner': ['Обыватель', 'humanoid'],
  'scout': ['Разведчик', 'humanoid'],
  'spy': ['Шпион', 'humanoid'],
  'warrior-veteran': ['Воитель-ветеран', 'humanoid'],
  'guard-captain': ['Капитан стражи', 'humanoid'],
  'knight': ['Рыцарь', 'humanoid'],
  'gladiator': ['Гладиатор', 'humanoid'],
  'tough': ['Громила', 'humanoid'],
  'pirate': ['Пират', 'humanoid'],
  'priest-acolyte': ['Послушник священника', 'humanoid'],
  'priest': ['Священник', 'humanoid'],
  'banshee': ['Баньши', 'undead'],
  'barbed-devil': ['Шипастый дьявол', 'fiend'],
  'basilisk': ['Василиск', 'monstrosity'],
  'berserker': ['Берсерк', 'humanoid'],
  'brown-bear': ['Бурый медведь', 'beast'],
  'bugbear': ['Багбир', 'humanoid'],
  'chimera': ['Химера', 'monstrosity'],
  'chuul': ['Чууль', 'aberration'],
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
  'giant-spider': { height: .78, nativeStature: 'large' },
  'giant-fire-beetle': { height: .4, nativeStature: 'small' },
  'giant-centipede': { height: .15, nativeStature: 'small' },
  'giant-wolf-spider': { height: .35 },
  'giant-scorpion': { height: 1.06, nativeStature: 'large' },
  'giant-crocodile': { height: .60, nativeStature: 'huge' },
  'giant-elk': { height: 2.75, nativeStature: 'huge' },
  scorpion: { height: .28, nativeStature: 'tiny' },
  mammoth: { height: 2.07, nativeStature: 'huge' },
  ankylosaurus: { height: 1.15, nativeStature: 'huge' },
  tiger: { height: 1.00, nativeStature: 'large' },
  'lake-serpent': { height: 1.73, nativeStature: 'large' },
  'sea-serpent': { height: 2.12, nativeStature: 'huge' },
  'young-white-dragon': { height: 1.57, nativeStature: 'large' },
  'young-brass-dragon': { height: 1.57, nativeStature: 'large' },
  minotaur: { height: 1.88, nativeStature: 'large' },
  'minotaur-of-baphomet': { height: 2.12, nativeStature: 'large' },
  homunculus: { height: .47, nativeStature: 'tiny' },
  lemure: { height: .92 },
  imp: { height: .56, nativeStature: 'tiny' },
  wererat: { height: 1.08 },
  werewolf: { height: 1.43 },
  succubus: { height: 1.42 },
  'flesh-golem': { height: 1.50 },
  medusa: { height: 1.38 },
  vrock: { height: 1.86, nativeStature: 'large' },
  drider: { height: 1.78, nativeStature: 'large' },
  'goblin-minion': { height: .84, nativeStature: 'small' },
  'goblin-warrior': { height: .96, nativeStature: 'small' },
  'gnoll-warrior': { height: 1.42 },
  mimic: { height: .78 },
  'gelatinous-cube': { height: 1.65, nativeStature: 'large' },
  'ochre-jelly': { height: 1.01, nativeStature: 'large' },
  'black-pudding': { height: 1.13, nativeStature: 'large' },
  chuul: { height: 1.67, nativeStature: 'large' },
  xorn: { height: 1.43, nativeStature: 'large' },
  hippopotamus: { height: .94, nativeStature: 'large' },
  'awakened-tree': { height: 3.03, nativeStature: 'huge' },
  'violet-fungus': { height: .89 },
  kobold: { height: .85, nativeStature: 'small' },
  'sahuagin-warrior': { height: 1.19 },
  'ogre-zombie': { height: 1.96, nativeStature: 'large' },
  'maw-demon': { height: .81 },
  'lesser-demon': { height: .92 },
  dretch: { height: .89 },
  'earth-elemental': { height: 1.86, nativeStature: 'large' },
  'fire-elemental': { height: 2.12, nativeStature: 'large' },
  'giant-rat': { height: .73, nativeStature: 'small' },
  'awakened-shrub': { height: .72, nativeStature: 'small' },
  basilisk: { height: .80 },
  'giant-boar': { height: 1.25, nativeStature: 'large' },
  'brown-bear': { height: 1.38, nativeStature: 'large' },
  'dire-wolf': { height: 1.18, nativeStature: 'large' },
  lion: { height: 1.13, nativeStature: 'large' },
  'hell-hound': { height: .62 },
  jackal: { height: .65, nativeStature: 'small' },
  hyena: { height: .74 },
  'hill-giant': { height: 1.45 },
  cyclops: { height: 1.45 },
  'srd-bandit': { height: 1.19 },
  'srd-bandit-captain': { height: 1.33 },
  'tough-boss': { height: 1.39 },
  'bandit-captain': { height: 1.32 },
  berserker: { height: 1.36 },
  knight: { height: 1.34 },
  gladiator: { height: 1.36 },
  'guard-captain': { height: 1.32 },
  acolyte: { height: 1.17 },
  tough: { height: 1.32 },
}
const existing: Readonly<Record<string,string>> = {
  wolf:'wolf', spider:'spider', 'giant-rat':'rat',
  goblin:'goblin-quaternius', skeleton:'skeleton-quaternius',
  'young-red-dragon':'dragon', 'red-dragon-wyrmling':'dragon',
  bandit: HUMAN_RAIDER_MODEL, 'bandit-captain': HUMAN_RAIDER_MODEL, veteran: HUMAN_RAIDER_MODEL, berserker: HUMAN_RAIDER_MODEL,
  'srd-bandit': HUMAN_RAIDER_MODEL, 'srd-bandit-captain': HUMAN_RAIDER_MODEL, 'tough-boss': HUMAN_RAIDER_MODEL,
}

const nameKey = (v: string) => v.toLowerCase().trim().replace(/ё/gu,'е').replace(/[-_–‑]/gu,' ').replace(/\s+(?:№\s*|#)?\d+$/u,'').replace(/\s+/gu,' ')
const byPublicName = new Map(Object.entries(species).flatMap(([slug,[name]]) =>
  [[nameKey(name),slug], [nameKey(slug),slug]] as [string,string][]))
for (const [label, slug] of [
  ['Живой доспех', 'animated-armor'], ['Animated Armour', 'animated-armor'],
  ['Сахуагин', 'sahuagin-warrior'], ['Sahuagin', 'sahuagin-warrior'],
  ['Суккуб', 'succubus'], ['Инкуб', 'succubus'], ['Incubus', 'succubus'],
  ['Cultist Fanatic', 'cult-fanatic'],
]) byPublicName.set(nameKey(label), slug)
export function campaignEnemySlug(input: Pick<ActorModelInput,'kind'|'archetype'|'label'>): string | null {
  if (input.kind !== 'enemy' && input.kind !== 'summon') return null
  const label = nameKey(input.label)
  const type = nameKey(input.archetype ?? '')
  // Встречи двух редакций показывают одно имя морского змея, но разные открытые типы.
  const slug = (label === 'морской змей' || label === 'sea serpent') && type === 'elemental'
    ? 'lake-serpent' : byPublicName.get(label)
  if (!slug) return null
  if (type && type !== species[slug][1] && type !== nameKey(slug)) return null
  return slug
}

const prefix = 'astohan-figure-'
export function authoredEnemyEntry(input: ActorModelInput, models: readonly ActorModelManifestEntry[]): ActorModelManifestEntry | null {
  const slug = input.modelKey?.startsWith(prefix) ? input.modelKey.slice(prefix.length) : campaignEnemySlug(input)
  if (!slug || !Object.hasOwn(species,slug)) return null
  const baseKey = isOutlaw(slug) ? HUMAN_RAIDER_MODEL : existing[slug]
  if (baseKey) {
    const entry = models.find(m=>m.key===baseKey)
    if (!entry) return null
    if (baseKey === 'dragon') return {
      ...entry, key: 'astohan-red-dragon', url: CAMPAIGN_DRAGON_URL, height: slug === 'red-dragon-wyrmling' ? 1.5 : entry.height,
      rights: { ...entry.rights, notes: 'Исходная сетка. Происхождение и лицензия — cethiel/dragon-15190f872082e85af253/NOTICE.json.' },
    }
    if (baseKey === HUMAN_RAIDER_MODEL) return {
      ...entry, ...HEIGHT_OVERRIDES[slug], key: existing[slug] ?? prefix + slug,
      profile: slug === 'mage' ? 'mage' : slug === 'scout' || slug === 'spy' ? 'rogue' : entry.profile,
      name_ru: species[slug][0], equipmentUrl: undefined,
    }
    return HEIGHT_OVERRIDES[slug] ? { ...entry, ...HEIGHT_OVERRIDES[slug] } : entry
  }
  const type = species[slug][1]
  const profile = type === 'undead' ? 'skeleton' : type === 'giant' || type === 'humanoid' ? 'warrior' : 'beast'
  return {key:prefix+slug, name_ru:species[slug][0], profile, height:1.25, ...HEIGHT_OVERRIDES[slug], url:null, outfit:'builtin', rights:{source:'Сказание',license:'original'}}
}

export function buildCampaignEnemy(key: string): THREE.Group | null {
  if (!key.startsWith(prefix)) return null
  const slug = key.slice(prefix.length)
  if (slug === 'chuul') return buildChuul()
  if (slug === 'earth-elemental') return earthElemental()
  if (slug === 'fire-elemental') return fireElemental()
  if (slug === 'xorn') return xorn()
  if (slug === 'hippopotamus') return hippopotamus()
  if (slug === 'awakened-tree') return awakenedTree()
  if (slug === 'violet-fungus') return violetFungus()
  if (slug === 'kobold' || slug === 'sahuagin-warrior') return scaledRaider(slug === 'sahuagin-warrior')
  if (slug === 'ogre-zombie') return ogreZombie()
  if (slug === 'animated-armor' || slug === 'helmed-horror') return hollowArmour(slug === 'helmed-horror')
  if (slug === 'maw-demon') return mawDemon()
  if (slug === 'lesser-demon' || slug === 'dretch') return lesserDemon(slug === 'dretch')
  if (slug === 'mimic') return mimic()
  if (slug === 'gelatinous-cube' || slug === 'ochre-jelly' || slug === 'black-pudding') return ooze(slug)
  return buildAstohanFauna(slug) ?? buildAstohanMonstrosity(slug)
    ?? buildAstohanBeast(slug) ?? buildAstohanChimeraFamily(slug) ?? buildAstohanUndead(slug) ?? buildAstohanGiant(slug)
    ?? buildAstohanRaider(slug) ?? (slug === 'barbed-devil' ? buildBarbedDevil() : null)
}

export function dressCampaignEnemy(root: THREE.Group, input: ActorModelInput) {
  if (input.modelKey && !input.modelKey.startsWith(prefix)) return
  const slug = input.modelKey?.slice(prefix.length) ?? campaignEnemySlug(input)
  if (slug && isOutlaw(slug)) decorateRaider(root,slug)
}
