/**
 * Публичное сопоставление фигурок форм и призывов.
 *
 * Учитываем только открытые поля проекции. Идентификатор участника боя
 * и имя призвавшего героя не влияют на выбор модели.
 */
const FORM_MODEL_KEYS: Readonly<Record<string, string>> = {
  wolf: 'wolf',
  'dire-wolf': 'astohan-figure-dire-wolf',
  'brown-bear': 'astohan-figure-brown-bear',
  lion: 'astohan-figure-lion',
  'giant-boar': 'astohan-figure-giant-boar',
  'giant-spider': 'astohan-figure-giant-spider',
  spider: 'spider',
  rat: 'rat',
  frog: 'frog',
  toad: 'frog',
  snake: 'snake',
  wasp: 'wasp',
  viper: 'snake',
  'гигантский-паук': 'astohan-figure-giant-spider',
  'паук': 'spider',
  'лютый-волк': 'astohan-figure-dire-wolf',
  'бурый-медведь': 'astohan-figure-brown-bear',
  'гигантский-кабан': 'astohan-figure-giant-boar',
  'лев': 'astohan-figure-lion',
  'волк': 'wolf',
  'крыса': 'rat',
  'лягушка': 'frog',
  'жаба': 'frog',
  'змея': 'snake',
  'оса': 'wasp',
}

// У группового призыва сервер дописывает номер и имя хозяина. Удаляем их
// до поиска по имени, чтобы имя героя не влияло на облик духа.
const SUMMONS = [
  ['spiritual-weapon', 'spiritual-weapon', 'Духовное оружие'],
  ['phantasmal-force', 'phantasmal-force', 'Воображаемая сила'],
  ['summon-beast', 'beast', 'Призыв духа зверя'],
  ['flock-of-familiars', 'familiars', 'Стая фамильяров'],
  ['phantom-steed', 'phantom-steed', 'Призрачный скакун'],
  ['summon-undead', 'undead', 'Призыв духа нежити'],
  ['summon-shadowspawn', 'shadowspawn', 'Призыв духа тени'],
  ['summon-fey', 'fey', 'Призыв духа феи'],
  ['conjure-animals', 'animal', 'Дух зверя'],
  ['summon-lesser-demons', 'lesser-demon', 'Малый демон'],
  ['mordenkainen-s-faithful-hound', 'faithful-hound', 'Верный страж'],
  ['arcane-eye', 'arcane-eye', 'Магический глаз'],
  ['find-greater-steed', 'greater-steed', 'Поиск высшего скакуна'],
  ['summon-greater-demon', 'greater-demon', 'Высший демон'],
  ['summon-aberration', 'aberration', 'Призыв духа аберрации'],
  ['summon-construct', 'construct', 'Призыв духа конструкта'],
  ['summon-elemental', 'elemental', 'Призыв духа стихии'],
  ['conjure-woodland-beings', 'woodland', 'Лесной дух'],
  ['conjure-minor-elementals', 'minor-elementals', 'Призыв малых элементалей'],
  ['animate-objects', 'animated-object', 'Оживший предмет'],
  ['summon-draconic-spirit', 'draconic-spirit', 'Призыв духа дракона'],
  ['summon-celestial', 'celestial', 'Призыв духа небожителя'],
  ['fizban-s-platinum-shield', 'platinum-shield', 'Платиновый щит Физбана'],
  ['summon-fiend', 'fiend', 'Призыв духа исчадия'],
  ['conjure-fey', 'fey-queen', 'Призыв феи'],
] as const

export type CampaignSummonSlug = typeof SUMMONS[number][1]
const bySpell = new Map<string, string>()
const byName = new Map<string, string>()
for (const [id, figure, name] of SUMMONS) {
  bySpell.set(id, 'astohan-summon-' + figure)
  byName.set(slug(name), 'astohan-summon-' + figure)
}

function slug(value: unknown): string {
  return String(value ?? '').toLocaleLowerCase('ru-RU')
    .replace(/ё/gu, 'е')
    .replace(/[^a-zа-я0-9]+/gu, '-')
    .replace(/^-|-$/gu, '')
}

export type PublicShapeFigure = { id?: string; name?: string; wild_shape?: boolean }

/** Возвращает ключ уже существующей локальной модели для видимой формы. */
export function publicShapeModelKey(form: PublicShapeFigure | null | undefined): string | undefined {
  if (!form) return undefined
  const id = slug(form.id)
  const name = slug(form.name)
  for (const key of [id, name]) {
    if (Object.hasOwn(FORM_MODEL_KEYS, key)) return FORM_MODEL_KEYS[key]
  }
  return undefined
}

/** Для призыва форма определяется открытым именем/типом существа. */
export function summonModelKey(input: { name?: string; creature_type?: string; archetype?: string; sourceSpellId?: string }): string | undefined {
  const name = input.name?.split('·', 1)[0].trim().replace(/\s+\d+$/u, '')
  const label = slug(name)
  return bySpell.get(slug(input.sourceSpellId)) ?? byName.get(label)
    ?? bySpell.get(label) ?? bySpell.get(slug(input.archetype))
    ?? publicShapeModelKey({ id: input.archetype, name })
}
