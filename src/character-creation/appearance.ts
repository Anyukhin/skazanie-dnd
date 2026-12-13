import catalog from '../../data/hero-appearance-v1.json'
import type { HeroAppearanceV1 as Look } from '../types'
import type { Ancestry } from '../hero-sculpture'

/** Мастер передаёт ключ варианта, а публичный игрок — локализованное название. */
export function ancestryOf(species: string): Ancestry {
  const id = speciesVisualId(species)
  const name = (variants[id as keyof typeof variants]?.[0] ?? id).toLowerCase()
  if (/half-elf|полуэльф/u.test(name)) return 'half-elf'
  if (/half-orc|полуорк|^orc$|^орк$|hobgoblin|хобгоблин|bugbear|багбир/u.test(name)) return 'half-orc'
  if (/elf|эльф|дроу|eladrin|эладрин|shadar-kai|шадар-кай/u.test(name)) return 'elf'
  if (/gnome|гном|goblin|гоблин|боггарт|boggart|verdan|вердан/u.test(name)) return 'gnome'
  if (/halfling|полурослик/u.test(name)) return 'halfling'
  if (/dwarf|дварф|duergar|дуэргар/u.test(name)) return 'dwarf'
  if (/tiefling|тифлинг/u.test(name)) return 'tiefling'
  if (/dragonborn|драконорожд/u.test(name)) return 'dragonborn'
  return 'human'
}

type Species = keyof typeof catalog.heights
type Portrait = [name: string, face: Look['face'], hair: Look['hair'], beard: Look['beard'],
  skin: Look['skinTone'], hairColor: Look['hairColor'], eyes: Look['eyeColor'], build: Look['build']]

// Порядок в каждой тройке — средний, ниже и выше среднего роста для этого вида.
// Названия принадлежат мастеру. Сервер получает только итоговые черты.
const portraits = {
  human: [
    ['Странник', 'oval', 'swept', 'short', 'sand', 'brown', 'hazel', 'balanced'],
    ['Искра', 'round', 'braid', 'none', 'umber', 'black', 'green', 'slim'],
    ['Дозорный', 'broad', 'short', 'moustache', 'bronze', 'silver', 'blue', 'sturdy'],
  ],
  'human-variant': [
    ['Следопыт', 'angular', 'long', 'none', 'honey', 'chestnut', 'grey', 'slim'],
    ['Капитан', 'broad', 'bald', 'short', 'ebony', 'white', 'brown', 'sturdy'],
    ['Певчий', 'oval', 'swept', 'moustache', 'sand', 'blond', 'blue', 'balanced'],
  ],
  dwarf: [
    ['Горнило', 'broad', 'swept', 'braided', 'honey', 'copper', 'green', 'sturdy'],
    ['Старатель', 'round', 'bald', 'long', 'bronze', 'white', 'blue', 'balanced'],
    ['Кремень', 'angular', 'crest', 'short', 'umber', 'black', 'amber', 'slim'],
  ],
  'dwarf-hill': [
    ['Меднобород', 'broad', 'swept', 'braided', 'sand', 'copper', 'green', 'sturdy'],
    ['Трубач', 'round', 'bald', 'moustache', 'bronze', 'white', 'grey', 'balanced'],
    ['Янтарь', 'oval', 'braid', 'short', 'umber', 'black', 'amber', 'slim'],
  ],
  'dwarf-mountain': [
    ['Седогрив', 'broad', 'long', 'long', 'honey', 'silver', 'blue', 'sturdy'],
    ['Жаровня', 'round', 'crest', 'short', 'umber', 'copper', 'brown', 'balanced'],
    ['Гранит', 'angular', 'bald', 'braided', 'bronze', 'black', 'grey', 'sturdy'],
  ],
  elf: [
    ['Лунный луч', 'oval', 'long', 'none', 'porcelain', 'white', 'blue', 'slim'],
    ['Ручей', 'round', 'braid', 'none', 'bronze', 'brown', 'green', 'balanced'],
    ['Ястреб', 'angular', 'swept', 'none', 'sand', 'black', 'amber', 'sturdy'],
  ],
  'elf-high': [
    ['Заря', 'angular', 'braid', 'none', 'honey', 'blond', 'green', 'slim'],
    ['Оракул', 'oval', 'long', 'none', 'ebony', 'silver', 'violet', 'balanced'],
    ['Лебедь', 'broad', 'swept', 'none', 'porcelain', 'indigo', 'grey', 'slim'],
  ],
  'elf-wood': [
    ['Вяз', 'angular', 'long', 'none', 'bronze', 'brown', 'green', 'slim'],
    ['Белка', 'round', 'short', 'none', 'sand', 'copper', 'hazel', 'balanced'],
    ['Шиповник', 'oval', 'braid', 'none', 'umber', 'black', 'amber', 'sturdy'],
  ],
  'elf-drow': [
    ['Затмение', 'angular', 'long', 'none', 'slate', 'white', 'red', 'slim'],
    ['Мотылёк', 'oval', 'short', 'none', 'ash', 'indigo', 'violet', 'balanced'],
    ['Сумрак', 'broad', 'crest', 'none', 'ebony', 'silver', 'blue', 'sturdy'],
  ],
  halfling: [
    ['Клевер', 'round', 'short', 'none', 'honey', 'chestnut', 'green', 'balanced'],
    ['Синица', 'oval', 'braid', 'none', 'sand', 'blond', 'blue', 'slim'],
    ['Бочонок', 'broad', 'bald', 'moustache', 'bronze', 'brown', 'hazel', 'sturdy'],
  ],
  'halfling-lightfoot': [
    ['Тростинка', 'oval', 'braid', 'none', 'bronze', 'black', 'hazel', 'slim'],
    ['Свистун', 'round', 'swept', 'none', 'porcelain', 'copper', 'blue', 'balanced'],
    ['Грач', 'angular', 'short', 'moustache', 'umber', 'silver', 'grey', 'sturdy'],
  ],
  'halfling-stout': [
    ['Булочник', 'round', 'swept', 'moustache', 'sand', 'blond', 'brown', 'sturdy'],
    ['Маковка', 'oval', 'long', 'none', 'umber', 'chestnut', 'green', 'slim'],
    ['Барсук', 'broad', 'short', 'short', 'honey', 'silver', 'blue', 'balanced'],
  ],
  gnome: [
    ['Механик', 'angular', 'crest', 'moustache', 'honey', 'silver', 'green', 'balanced'],
    ['Капля', 'round', 'braid', 'none', 'umber', 'black', 'blue', 'slim'],
    ['Трубочник', 'broad', 'swept', 'long', 'sand', 'copper', 'amber', 'sturdy'],
  ],
  'gnome-forest': [
    ['Лис', 'angular', 'swept', 'short', 'sand', 'copper', 'green', 'slim'],
    ['Ягода', 'round', 'long', 'none', 'honey', 'brown', 'hazel', 'balanced'],
    ['Корень', 'broad', 'bald', 'braided', 'bronze', 'white', 'grey', 'sturdy'],
  ],
  'gnome-rock': [
    ['Часовщик', 'oval', 'bald', 'moustache', 'honey', 'silver', 'grey', 'balanced'],
    ['Заклёпка', 'round', 'crest', 'none', 'umber', 'chestnut', 'green', 'slim'],
    ['Самородок', 'broad', 'short', 'braided', 'sand', 'blond', 'hazel', 'sturdy'],
  ],
  'half-elf': [
    ['Рассвет', 'oval', 'long', 'none', 'sand', 'blond', 'grey', 'slim'],
    ['Стриж', 'angular', 'swept', 'short', 'umber', 'black', 'green', 'balanced'],
    ['Листопад', 'broad', 'braid', 'none', 'honey', 'copper', 'hazel', 'sturdy'],
  ],
  'half-orc': [
    ['Клык', 'broad', 'crest', 'short', 'olive', 'black', 'amber', 'sturdy'],
    ['Рысь', 'angular', 'braid', 'none', 'umber', 'chestnut', 'green', 'slim'],
    ['Утёс', 'round', 'bald', 'braided', 'ash', 'silver', 'grey', 'balanced'],
  ],
  tiefling: [
    ['Уголёк', 'angular', 'swept', 'short', 'crimson', 'black', 'amber', 'balanced'],
    ['Комета', 'oval', 'long', 'none', 'azure', 'white', 'violet', 'slim'],
    ['Пепел', 'broad', 'crest', 'moustache', 'slate', 'indigo', 'red', 'sturdy'],
  ],
  dragonborn: [
    ['Латунь', 'broad', 'bald', 'none', 'gold', 'brown', 'green', 'sturdy'],
    ['Сапфир', 'angular', 'crest', 'none', 'azure', 'silver', 'amber', 'slim'],
    ['Лава', 'oval', 'braid', 'short', 'crimson', 'black', 'red', 'balanced'],
  ],
  custom: [
    ['Равнина', 'oval', 'short', 'none', 'bronze', 'black', 'blue', 'balanced'],
    ['Туман', 'round', 'long', 'none', 'ash', 'indigo', 'violet', 'slim'],
    ['Буря', 'angular', 'swept', 'long', 'ebony', 'white', 'amber', 'sturdy'],
  ],
} satisfies Record<string, [Portrait, Portrait, Portrait]>

// Дополнительные виды используют готовые формы лица и палитру редактора.
// Название набора и основной тон подбираются отдельно для каждого народа.
type Base = keyof typeof portraits
const variants: Record<Exclude<Species, Base>, [Base, string, Look['skinTone']?]> = {
  'goblin': ['gnome', 'Гоблин', 'olive'],
  'goblin-volo': ['gnome', 'Гоблин (Воло)', 'olive'],
  'aarakocra': ['human', 'Ааракокра', 'bronze'],
  'aasimar': ['human', 'Аасимар', 'gold'],
  'air-genasi': ['human', 'Дженази воздуха', 'azure'],
  'bugbear': ['half-orc', 'Багбир', 'umber'],
  'centaur': ['human', 'Кентавр'],
  'changeling': ['human', 'Подменыш', 'ash'],
  'deep-gnome': ['gnome', 'Глубинный гном', 'slate'],
  'duergar': ['dwarf', 'Дуэргар', 'slate'],
  'earth-genasi': ['human', 'Дженази земли', 'umber'],
  'eladrin': ['elf', 'Эладрин'],
  'fairy': ['elf', 'Фея'],
  'firbolg': ['human', 'Фирболг', 'ash'],
  'fire-genasi': ['human', 'Дженази огня', 'crimson'],
  'githyanki': ['elf', 'Гитьянки', 'olive'],
  'githzerai': ['elf', 'Гитцерай', 'gold'],
  'goliath': ['half-orc', 'Голиаф', 'ash'],
  'harengon': ['human', 'Зайцегон', 'ash'],
  'hobgoblin': ['half-orc', 'Хобгоблин', 'crimson'],
  'kenku': ['human', 'Кенку', 'ebony'],
  'kobold': ['dragonborn', 'Кобольд', 'bronze'],
  'lizardfolk': ['dragonborn', 'Людоящер', 'olive'],
  'minotaur': ['half-orc', 'Минотавр', 'umber'],
  'orc': ['half-orc', 'Орк', 'olive'],
  'satyr': ['tiefling', 'Сатир', 'honey'],
  'sea-elf': ['elf', 'Морской эльф', 'azure'],
  'shadar-kai': ['elf-drow', 'Шадар-кай'],
  'shifter': ['human', 'Шифтер'],
  'tabaxi': ['human', 'Табакси', 'gold'],
  'tortle': ['human', 'Тортл', 'olive'],
  'triton': ['human', 'Тритон', 'azure'],
  'water-genasi': ['human', 'Дженази воды', 'azure'],
  'yuan-ti': ['human', 'Юань-ти', 'olive'],
  'kender': ['halfling', 'Кендер'],
  'astral-elf': ['elf-high', 'Астральный эльф'],
  'autognome': ['gnome', 'Автогном', 'bronze'],
  'giff': ['human', 'Гифф', 'slate'],
  'hadozee': ['human', 'Хадози', 'umber'],
  'plasmoid': ['human', 'Плазмоид', 'azure'],
  'thri-kreen': ['human', 'Три-крин', 'olive'],
  'owlin': ['human', 'Совлин', 'ash'],
  'dhampir': ['human', 'Дампир', 'ash'],
  'hexblood': ['human', 'Ведьмокровный', 'olive'],
  'reborn': ['human', 'Возрождённый', 'ash'],
  'leonin': ['human', 'Леонин', 'gold'],
  'kalashtar': ['human', 'Калаштар'],
  'warforged': ['human', 'Кованый', 'bronze'],
  'verdan': ['gnome', 'Вердан', 'olive'],
  'loxodon': ['human', 'Локсодон', 'ash'],
  'simic-hybrid': ['human', 'Гибрид Симиков', 'azure'],
  'vedalken': ['human', 'Ведалкен', 'azure'],
  'feral-tiefling': ['tiefling', 'Дикий тифлинг'],
  'locathah': ['human', 'Локата', 'azure'],
  'grung': ['human', 'Грунг', 'olive'],
  'chromatic-dragonborn': ['dragonborn', 'Цветной драконорождённый'],
  'metallic-dragonborn': ['dragonborn', 'Металлический драконорождённый'],
  'gem-dragonborn': ['dragonborn', 'Самоцветный драконорождённый'],
  'human-2024': ['human', 'Человек'],
  'dragonborn-2024': ['dragonborn', 'Драконорождённый'],
  'dwarf-2024': ['dwarf', 'Дварф'],
  'elf-high-2024': ['elf-high', 'Высший эльф'],
  'elf-wood-2024': ['elf-wood', 'Лесной эльф'],
  'elf-drow-2024': ['elf-drow', 'Дроу'],
  'gnome-2024': ['gnome', 'Гном'],
  'halfling-2024': ['halfling', 'Полурослик'],
  'tiefling-2024': ['tiefling', 'Тифлинг'],
  'khoravar': ['half-elf', 'Хоравар'],
  'shifter-2024': ['human', 'Шифтер 2024'],
  'warforged-2024': ['human', 'Кованый 2024', 'bronze'],
  'lupin': ['human', 'Люпин', 'ash'],
  'boggart': ['gnome', 'Боггарт', 'olive'],
  'faerie': ['elf', 'Фейри'],
  'flamekin': ['human', 'Пламенник', 'crimson'],
  'kithkin': ['halfling', 'Киткин'],
  'lorwyn-changeling': ['human', 'Подменыш Лорвина', 'azure'],
  'lorwyn-elf': ['elf', 'Эльф Лорвина и Шэдоумура'],
  'rimekin': ['human', 'Инейник', 'azure'],
  'bariaur': ['human', 'Бариавр'],
  'duskling': ['human', 'Сумеречник', 'slate'],
}

// Публичная проекция может содержать одно название без ключа вида.
const localized = new Map(Object.entries(variants).map(([id, [, label]]) => [label.toLowerCase(), id]))
export function speciesVisualId(species: string): string {
  const name = species.trim().toLowerCase()
  return (localized.get(name) ?? name).replace(/-2024$/, '').replace(/^goblin-volo$/, 'goblin')
}

// Порядок троек в атласе hero-presets.webp, слева направо по три вида в строке.
export const beastHeads: readonly string[] = [
  'minotaur', 'aarakocra', 'kenku', 'owlin', 'leonin', 'tabaxi', 'lupin', 'harengon', 'bugbear', 'hadozee',
  'kobold', 'lizardfolk', 'tortle', 'locathah', 'grung', 'giff', 'loxodon', 'autognome', 'warforged', 'thri-kreen', 'plasmoid',
]
export function hasSpeciesHead(species: string) {
  return beastHeads.includes(speciesVisualId(species))
}

export function speciesLayer(species: string) {
  const id = speciesVisualId(species)
  if (Object.hasOwn(variants, id) && !['feral-tiefling', 'khoravar'].includes(id)) return id
}

export function appearanceChoices(speciesId: string) {
  if (!Object.hasOwn(catalog.heights, speciesId)) return
  const species = speciesId as Species
  const [base, title, tint] = variants[species as keyof typeof variants] ?? [species as Base]
  const range = catalog.heights[species]
  const heights = [range.default, Math.round((range.min + range.default) / 2), Math.round((range.max + range.default) / 2)]
  const animal = hasSpeciesHead(speciesId)
  const presets = portraits[base].map(([name, face, hair, beard, skinTone, hairColor, eyeColor, build], i) => ({
    name: title ? `${title} · ${name}` : name,
    look: { version: 1 as const, heightCm: heights[i], face, hair: animal ? 'bald' as const : hair, beard: animal ? 'none' as const : beard, skinTone: tint ?? skinTone, hairColor, eyeColor, build },
  }))
  return { range, presets }
}

export type AppearanceChoices = NonNullable<ReturnType<typeof appearanceChoices>>

// Хранилище вкладки может содержать устаревшие поля. Не переносим их в импорт.
const allRanges = Object.values(catalog.heights)
const fullRange = { min: Math.min(...allRanges.map((range) => range.min)), max: Math.max(...allRanges.map((range) => range.max)) }
export function validAppearance(value: unknown, { range }: { range: Pick<AppearanceChoices['range'], 'min' | 'max'> } = { range: fullRange }): value is Look {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const look = value as Look
  return look.version === 1 && Number.isInteger(look.heightCm) && look.heightCm >= range.min && look.heightCm <= range.max
    && Object.keys(look).length === 9
    && Object.entries(catalog.options).every(([key, ids]) => ids.includes(look[key as keyof typeof catalog.options]))
    && Object.entries(catalog.colors).every(([key, colors]) => {
      const color = look[key as keyof typeof catalog.colors]
      return typeof color === 'string' && Object.hasOwn(colors, color)
    })
}

export function randomAppearance({ range }: AppearanceChoices, random = Math.random): Look {
  const pick = <T extends string>(keys: string[]) => keys[Math.floor(random() * keys.length)] as T
  return {
    version: 1, heightCm: range.min + Math.floor(random() * (range.max - range.min + 1)),
    face: pick(catalog.options.face), build: pick(catalog.options.build),
    hair: pick(catalog.options.hair), beard: pick(catalog.options.beard),
    hairColor: pick(Object.keys(catalog.colors.hairColor)), eyeColor: pick(Object.keys(catalog.colors.eyeColor)),
    skinTone: pick(Object.keys(catalog.colors.skinTone)),
  }
}
