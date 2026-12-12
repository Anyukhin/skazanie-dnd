import catalog from '../../data/hero-appearance-v1.json'
import type { HeroAppearanceV1 as Look } from '../types'
import type { Ancestry } from '../hero-sculpture'

/** Мастер передаёт ключ варианта, а публичный игрок — локализованное название. */
export function ancestryOf(species: string): Ancestry {
  const name = species.toLowerCase()
  if (/half-elf|полуэльф/u.test(name)) return 'half-elf'
  if (/half-orc|полуорк/u.test(name)) return 'half-orc'
  if (/elf|эльф|дроу/u.test(name)) return 'elf'
  if (/gnome|гном/u.test(name)) return 'gnome'
  if (/halfling|полурослик/u.test(name)) return 'halfling'
  if (/dwarf|дварф/u.test(name)) return 'dwarf'
  if (/tiefling|тифлинг/u.test(name)) return 'tiefling'
  if (/dragonborn|драконорожд/u.test(name)) return 'dragonborn'
  return 'human'
}

type Species = keyof typeof catalog.heights
type Portrait = [name: string, face: Look['face'], hair: Look['hair'], beard: Look['beard'],
  skin: Look['skinTone'], hairColor: Look['hairColor'], eyes: Look['eyeColor'], build: Look['build']]

// Порядок в каждой тройке — средний, ниже и выше среднего роста для этого вида.
// Названия принадлежат мастеру. Сервер получает только итоговые черты.
const portraits: Record<Species, [Portrait, Portrait, Portrait]> = {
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
}

export function appearanceChoices(speciesId: string) {
  if (!Object.hasOwn(portraits, speciesId)) return
  const species = speciesId as Species
  const range = catalog.heights[species]
  const heights = [range.default, Math.round((range.min + range.default) / 2), Math.round((range.max + range.default) / 2)]
  const presets = portraits[species].map(([name, face, hair, beard, skinTone, hairColor, eyeColor, build], i) => ({
    name, look: { version: 1 as const, heightCm: heights[i], face, hair, beard, skinTone, hairColor, eyeColor, build },
  }))
  return { range, presets }
}

export type AppearanceChoices = NonNullable<ReturnType<typeof appearanceChoices>>

// Хранилище вкладки может содержать устаревшие поля. Не переносим их в импорт.
export function validAppearance(value: unknown, { range }: Pick<AppearanceChoices, 'range'> = { range: catalog.heights.custom }): value is Look {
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
