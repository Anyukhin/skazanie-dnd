// Локальная опись для атласа. Не подключать к проекции игрока:
// стат-блоки содержат СЛ, тактику и ещё не открытых героев сюжета.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { actorAppearanceFor } from '../../server/actor-appearance.mjs'
import { ACTOR_SIZE_SIDES } from '../../server/actor-footprint.mjs'
import { DND_2014_MONSTER_IMAGES } from '../../server/combat-lab-monsters.mjs'
import { monsterAreaAction } from '../../server/monster-actions.mjs'

const root = new URL('../../', import.meta.url)
const read = (file) => readFile(new URL(file, root), 'utf8')
const json = async (file) => JSON.parse(await read(file))
const mm = 'dnd_5e_2014'
const srd = 'srd_5_2_1'
const chuul = mm + ':monster:chuul'
const names = {
  multiattack: 'Мультиатака', 'nimble-escape': 'Ловкое бегство', 'keep-distance': 'Удержание дистанции',
  'bloodied-frenzy': 'Ярость раненого', aggressive: 'Агрессивность', 'relentless-pursuit': 'Неотступная погоня',
  'pack-tactics': 'Тактика стаи', 'legendary-resistance': 'Легендарное сопротивление', spellcasting: 'Использование заклинаний',
  'innate-spellcasting': 'Врождённая магия', claw: 'Коготь', claws: 'Когти', bite: 'Укус', tail: 'Хвост',
  javelin: 'Метательное копьё', spear: 'Копьё', dagger: 'Кинжал',
}
const descriptions = {
  multiattack: 'Существо выполняет серию приёмов за одно действие. Состав и условия серии зависят от его боевого листа.',
  'pack-tactics': 'Присутствие боеспособного союзника рядом с целью даёт преимущество при атаке.',
  'keep-distance': 'Если есть свободный путь, стрелок старается уйти из ближнего боя и атаковать издалека.',
  'nimble-escape': 'Существо может отойти бонусным действием, сохранив основное действие.',
  aggressive: 'Существо может ускорить сближение с противником за бонусное действие.',
  'bloodied-frenzy': 'Раненое существо меняет тактику боя.',
  'relentless-pursuit': 'Существо преследует противника, когда до него нельзя дотянуться с места.',
  'martial-advantage': 'При поддержке союзника попадание наносит дополнительный урон.',
  'surprise-attack': 'При внезапном нападении существо может нанести дополнительный урон.',
  'undead-nature': 'Особенности существования нежити указаны в боевом листе.',
  'undead-fortitude': 'При падении до нуля хитов нежить может остаться на ногах после успешного спасброска.',
  'web-walker': 'Существо игнорирует помехи движению от паутины.',
  'spider-climb': 'Существо может перемещаться по отвесным поверхностям.',
  charge: 'Разбег перед попаданием усиливает удар.',
  rampage: 'Победа над противником может позволить существу продолжить нападение.',
  'fire-breath': 'Огненное дыхание поражает существ в области. Успешный спасбросок уменьшает урон.',
  'cold-breath': 'Ледяное дыхание поражает существ в области. Успешный спасбросок уменьшает урон.',
  'sleep-breath': 'Усыпляющее дыхание может погрузить существ в области в сон.',
  'breath-weapons': 'Существо выбирает один вид дыхания. У вариантов общая перезарядка.',
  spores: 'Споры воздействуют на существ в области. Эффект определяется спасброском.',
  'stunning-screech': 'Пронзительный крик может ошеломить существ в области.',
  engulf: 'Куб поглощает цель, которая не избежала захвата, и переносит её внутри себя.',
  spellcasting: 'Существо выбирает заклинания из собственного списка с указанными в нём ограничениями.',
  'innate-spellcasting': 'Врождённая магия использует отдельный перечень заклинаний и применений.',
  'legendary-resistance': 'При подходящем провале спасброска существо может потратить применение и превратить провал в успех.',
  'wing-buffet': 'Взмах крыльев наносит урон в области и может сбить с ног.',
  'tail-sweep': 'Существо атакует хвостом за легендарное действие.',
  dagger: 'Кинжалом можно ударить вблизи или метнуть его, если это разрешает профиль.',
  spear: 'Удар или бросок копья. Доступные способы атаки зависят от профиля.',
  javelin: 'Атака метательным копьём. Досягаемость и дальность зависят от варианта.',
  reckless: 'Существо получает преимущество на свои атаки и открывается для ответных ударов.',
  'incorporeal-movement': 'Существо проходит сквозь предметы и других существ.',
  'devils-sight': 'Магическая тьма не мешает тёмному зрению.',
  'magic-weapons': 'Атаки оружием считаются магическими.',
  'false-appearance': 'В неподвижности существо выглядит как часть окружения.',
  'petrifying-gaze': 'Встреча взглядом с существом грозит окаменением.',
  hover: 'Существо способно зависать в воздухе.',
  shapechanger: 'Существо меняет облик. Список форм зависит от его природы.',
  'trampling-charge': 'Атака с разбега может сбить цель с ног и открыть возможность для дополнительного удара.',
  regeneration: 'Существо восстанавливает хиты, пока выполняются условия регенерации.',
  illumination: 'Существо освещает пространство вокруг себя.',
  'magic-resistance': 'Существо получает преимущество на спасброски против магии.',
  'telepathic-bond': 'Существо может поддерживать мысленную связь.',
  'keen-smell': 'Острый нюх даёт преимущество на проверки Восприятия, основанные на обонянии.',
  'horrifying-visage': 'Вид существа может напугать свидетелей.',
  'sunlight-sensitivity': 'Прямой солнечный свет мешает атаковать и замечать детали.',
  'web-sense': 'Прикосновение к паутине помогает определить положение других существ на ней.',
  'keen-hearing-smell': 'Слух и нюх дают преимущество на соответствующие проверки Восприятия.',
  etherealness: 'Существо способно переходить между Материальным и Эфирным планами.',
}
// Несколько полей свода содержат заметки составителя. Оригиналы по-прежнему
// доступны в statBlock, для книги кратко передаём свойства самого существа.
const lore = {
  goblin: 'Небольшой гоблиноид, который полагается на численное превосходство и внезапность.',
  hobgoblin: 'Воин-гоблиноид. Бьёт особенно сильно, когда его союзник сражается рядом с целью.',
  commoner: 'Мирный житель без военной подготовки. В драке может защититься дубинкой.',
  'crawling-claw': 'Оживлённая рука выполняет простые приказы создателя и не поддаётся изгнанию нежити.',
  homunculus: 'Созданное магией существо. На одном плане со своим создателем может передавать ему ощущения и мысли.',
  lemure: 'Низший дьявол, который видит в волшебной тьме и может вернуться к жизни в Девяти Преисподних.',
  'awakened-shrub': 'Пока куст не шевелится, он неотличим от обычного растения. Особенно уязвим для огня.',
  'giant-fire-beetle': 'Живой источник света. Даже после смерти жук продолжает светиться несколько дней.',
  hyena: 'Стайная хищница, которая старается окружить добычу вместе с сородичами.',
  jackal: 'Охотится стаей и выслеживает добычу с помощью острого слуха и тонкого нюха.',
  spider: 'Легко ползает по потолку и чувствует каждое движение на своей паутине.',
  scorpion: 'Крошечный хищник с ядовитым жалом. Стойкость жертвы к яду определяет спасбросок Телосложения.',
  'brown-bear': 'Лесной хищник с тонким нюхом. В ближнем бою кусает и бьёт когтями.',
}
const featureText = {
  'dragon-scarred-resolve': 'Арес невосприимчив к испугу.',
  'old-wound': 'Старая травма правой руки важна для истории Ареса. На его боевые показатели она не влияет.',
  'commanders-order': 'Ивара может приказать союзнику сменить позицию. В бою такое перемещение пока не разыгрывается.',
  'formation-fighter': 'Командный нажим Ивары усиливает удар при поддержке союзника.',
  'archivists-eye': 'Орен особенно силён в Истории, Магии и Расследовании.',
  'prepared-ward': 'Орен знает «Щит» и «Контрзаклинание». Автоматические защитные реакции пока недоступны.',
  'ash-tracker': 'Мира отлично владеет Выживанием. Автоматического преследования по карте мира пока нет.',
  'mobile-skirmisher': 'Мира держится подальше от цели и пользуется ловким отходом.',
  'prepared-arcanist': 'Число применений заклинаний Ломара ограничено в течение дня. Защитные реакции пока недоступны.',
  'barrier-breaker': 'Ломар стремится разорвать связь Элдрина с лесом. В бою это действие недоступно.',
  'rooted-body': 'Элдрин укоренён на месте и не может передвигаться.',
  'memory-of-roots': 'Элдрин хранит воспоминания леса, но знает далеко не всё о прошлом.',
  'midnight-invulnerability': 'Пока перед Каэланом не поставили его голову, он неуязвим. После её возвращения сохраняет сопротивление всему урону, кроме силового.',
  'young-red-dragon': 'Саргат невосприимчив к огню и обжигает противников огненным дыханием. В бою полёт пока недоступен.',
  'ash-mask': 'Превращение в человека остаётся сюжетной особенностью.',
  'ash-network-awareness': 'Слухи о героях пока не меняют осведомлённость Саргата автоматически.',
}
const types = {
  aberration: 'Аберрация', beast: 'Зверь', celestial: 'Небожитель', construct: 'Конструкт', dragon: 'Дракон',
  elemental: 'Элементаль', fey: 'Фея', fiend: 'Исчадие', giant: 'Великан', humanoid: 'Гуманоид',
  monstrosity: 'Монстр', ooze: 'Слизь', plant: 'Растение', undead: 'Нежить',
}
const aliases = {
  claws: 'claw', talons: 'claw', stinger: 'sting', 'marshal-crossbow': 'heavy-crossbow', 'rotting-touch': 'corrupting-touch',
  'sargat-bite': 'bite', 'sargat-claw': 'claw', 'sargat-tail': 'tail', 'road-longbow': 'longbow',
  'road-shortsword': 'shortsword', 'archive-dagger': 'dagger', 'marshal-longsword': 'longsword',
  'royal-greatsword': 'greatsword',
}

function genericSummary(id, raw, section) {
  if (descriptions[id]) return descriptions[id]
  if (raw.kind === 'weapon_attack' || ['melee', 'ranged'].includes(raw.kind)) {
    const modes = new Set(raw.modes ?? [raw.kind])
    if (modes.size > 1) return 'Атака по одной цели вблизи или на расстоянии.'
    return modes.has('ranged') ? 'Дальнобойная атака по одной цели.' : 'Ближняя атака по одной цели.'
  }
  if (section === 'legendary_actions') return 'Существо применяет приём вне своего хода, расходуя запас легендарных действий.'
  if (section === 'reactions') return 'Реакция срабатывает при выполнении условий из боевого листа.'
  if (section === 'bonus_actions') return 'Приём расходует бонусное действие.'
  return ''
}

const implementedTraits = new Set(['pack-tactics', 'martial-advantage', 'surprise-attack', 'undead-fortitude', 'aggressive', 'nimble-escape'])
const tactics = new Set(['keep-distance', 'charge', 'bloodied-frenzy', 'relentless-pursuit'])
// Статус относится к конкретному варианту. Само наличие записи или
// source.mechanics_status в справочнике не доказывает исполнение приёма.
function support(monster, raw, section) {
  if (['ruling-only', 'heuristic'].includes(raw.status ?? raw.mechanicsSupport)) return 'reference'
  if (monster.id === chuul && ['multiattack', 'pincer', 'tentacles'].includes(raw.id)) return 'verified'
  if (raw.id === 'scimitar' && [mm, srd].includes(monster.edition)) return 'verified'
  if (raw.id === 'pack-tactics' && (monster.edition === srd || (raw.mechanics?.ally_distance_ft === 5
    && raw.mechanics.ally_must_not_be_incapacitated && raw.mechanics.grants === 'attack_advantage'))) return 'verified'
  if (raw.id === 'multiattack' && raw.attacks === 2 && [srd + ':bandit-captain', srd + ':tough-boss'].includes(monster.id)) return 'verified'
  if (monster.id === 'astohan-sargat' && raw.id === 'sargat-bite') return 'verified'
  if (section === 'spellcasting' || section === 'legendary_actions' || raw.id === 'legendary-resistance') return 'partial'
  if (section === 'features') return 'reference'
  if (raw.id === 'multiattack' || implementedTraits.has(raw.id)) return 'partial'
  if (monster.edition !== mm && tactics.has(raw.id)) return 'partial'
  if (raw.kind === 'weapon_attack' || ['melee', 'ranged'].includes(raw.kind)) return 'partial'
  if (raw.kind === 'save_area' && monsterAreaAction(raw)) return 'partial'
  return 'reference'
}

function supportNote(status, raw, section) {
  if (status === 'reference') return section === 'features'
    ? 'Особенность описывает сюжет или свойства листа. Отдельная команда для неё не проверена.'
    : 'В справочнике сохранено описание. Самостоятельное исполнение этого приёма сервером не подтверждено.'
  if (raw.id === 'pack-tactics') return 'Проверены атака и прогноз при союзнике в пределах 5 футов от цели. Недееспособный союзник преимущества не даёт.'
  if (raw.id === 'scimitar') return 'Проверены дальность, бонус атаки и формула урона каждого из восьми профилей.'
  if (raw.id === 'multiattack') {
    if (status !== 'verified') return 'Сервер выбирает доступные оружейные последовательности. Особые замены ударов требуют отдельных правил.'
    return raw.attacks === 2 ? 'В ближнем и дальнем бою проверены две атаки за одно действие.' : 'После двух ударов клешнями сервер может выбрать одну захваченную цель для щупалец.'
  }
  if (status === 'verified' && raw.id === 'pincer') return 'Проверены попадание, ограничение размера, две занятые клешни и освобождение действием.'
  if (status === 'verified' && raw.id === 'tentacles') return 'Проверены собственный захват, иммунитеты, отравление, паралич и повторный спасбросок.'
  if (raw.id === 'sargat-bite') return 'Проверены промах, обычный и критический урон, огненная добавка и сопротивление огню.'
  if (section === 'spellcasting' || ['spellcasting', 'innate-spellcasting'].includes(raw.id)) return 'Доступны только поддержанные движком заклинания. Список на листе может быть шире.'
  if (section === 'legendary_actions') return 'Планировщик выбирает доступную атаку или спасбросок после чужого хода и учитывает стоимость.'
  if (raw.id === 'legendary-resistance') return 'Сервер учитывает лимит и выбирает отдельные провалы спасбросков против заклинаний.'
  if (raw.id === 'nimble-escape') return 'Планировщик использует отход бонусным действием. Скрытность автоматически не выбирается.'
  if (raw.kind === 'save_area') return 'Сервер проверяет область, спасброски и урон. Дополнительные последствия требуют отдельной проверки.'
  if (['melee', 'ranged', 'weapon_attack'].includes(raw.kind)) return 'Рассчитываются дальность, бросок атаки и базовый урон. Дополнительные условия удара могут действовать частично.'
  return descriptions[raw.id] || 'В бою используется часть параметров боевого листа.'
}

function abilityEntries(monster) {
  const block = monster.statBlock
  const entries = []
  function add(raw, section) {
    const id = raw.id === 'claw' && raw.name === 'Клешня' ? 'pincer'
      : aliases[raw.id] ?? raw.id.replace(/-(?:melee|ranged)$/u, '')
    const name = raw.name_ru ?? raw.name ?? names[id]
    const entryId = section + ':' + raw.id
    if (!name || !id || entries.some((item) => item.entryId === entryId)) throw new Error(monster.id + ' / ' + entryId)
    const summary = (featureText[raw.id] || raw.summary_ru || raw.effect_ru || raw.description || genericSummary(id, raw, section))
      .replace('с CR не выше собственного', 'с показателем опасности не выше собственного')
    const parameters = Object.fromEntries(Object.entries(raw).filter(([key]) =>
      !['id', 'name', 'name_ru', 'summary_ru', 'effect_ru', 'description', 'mechanics_status', 'status'].includes(key)))
    const status = support(monster, raw, section)
    const evidence = []
    if (status === 'verified') {
      evidence.push(raw.id === 'sargat-bite' ? 'rust/crates/sk-rules/tests/sargat_bite.rs' : 'rust/crates/sk-turns/tests/semantics.rs')
      if (monster.id === chuul) evidence.push('test/chuul-combat-api.test.mjs')
    }
    entries.push({ id, entryId, section, name, summary, status, parameters, raw, evidence, supportNote: supportNote(status, raw, section) })
  }
  for (const section of ['traits', 'actions', 'bonus_actions', 'reactions', 'legendary_actions', 'lair_actions', 'features']) {
    for (const raw of block[section] ?? []) add(raw, section)
  }
  for (const raw of [...(block.action_profiles ?? []), ...(block.special_actions ?? [])]) add(raw, 'actions')
  for (const raw of block.legendary?.actions ?? []) add(raw, 'legendary_actions')
  if (block.legendary?.resistance) add({ id: 'legendary-resistance', uses: block.legendary.resistance }, 'traits')
  if (block.spellcasting) {
    const trait = entries.find((item) => ['spellcasting', 'innate-spellcasting'].includes(item.id))
    if (trait) {
      trait.parameters.spellcasting = block.spellcasting
      trait.status = 'partial'
      trait.supportNote = supportNote(trait.status, trait.raw, trait.section)
    } else add({ id: 'spellcasting', ...block.spellcasting }, 'spellcasting')
  }
  return entries
}

function actorInput(monster, role) {
  const { id, name, size, statBlock } = monster
  const kind = role ? 'neutral' : 'enemy'
  return {
    id, kind, label: name, archetype: role ?? statBlock.creature_type,
    color: role ? '#9d8f72' : '#c86c5d',
    appearance: actorAppearanceFor(kind, { name, role, creature_type: statBlock.creature_type, size }),
  }
}

function monsterCard(id, edition, block, size, image, npc) {
  const name = npc?.name ?? block.name_ru ?? block.name
  const side = ACTOR_SIZE_SIDES[size]
  if (!name || !side || !image) throw new Error('Неполный профиль ' + id)
  const attacks = (block.action_profiles ?? []).map((action) => action.name).join(', ')
  const description = npc?.role ?? (edition === mm ? lore[id.split(':').at(-1)] : undefined)
    ?? block.lore?.summary_ru ?? [types[block.creature_type], attacks && 'Приёмы — ' + attacks].filter(Boolean).join('. ') + '.'
  const monster = {
    id, edition, name, description, image, size, side, sourceUrl: block.source_url ?? null,
    hp: block.hit_points?.average ?? block.hp, ac: block.armor_class?.value ?? block.armor,
    xp: block.xp, cr: block.challenge_rating, creatureType: block.creature_type,
    spoiler: npc?.visibility === 'gm_only', statBlock: block,
  }
  monster.actorInput = actorInput(monster, npc?.role)
  monster.abilities = abilityEntries(monster)
  return monster
}

// Лист SRD и таблица размеров в Rust хранятся раздельно.
function sizesFromRust(source) {
  const table = source.split('const SRD_5_2_1_MONSTER_SIZES')[1]?.split('];')[0] ?? ''
  return new Map([...table.matchAll(/\("(srd_5_2_1:[^"]+)",\s*"([^"]+)"\)/gu)].map(([, id, size]) => [id, size]))
}

function glossary(monsters) {
  const groups = new Map()
  for (const monster of monsters) {
    for (const item of monster.abilities) {
      const group = groups.get(item.id) ?? { id: item.id, name: names[item.id] ?? item.name, variants: [] }
      group.variants.push({ monsterId: monster.id, entryId: item.entryId })
      groups.set(item.id, group)
    }
  }
  const byId = new Map(monsters.map((monster) => [monster.id, monster]))
  for (const group of groups.values()) {
    const variants = group.variants.map(({ monsterId, entryId }) => byId.get(monsterId).abilities.find((a) => a.entryId === entryId))
    const summaries = new Set(variants.map((v) => v.summary))
    const generic = new Set(variants.map((v) => genericSummary(v.id, v.raw, v.section)))
    const [first] = variants
    group.summary = descriptions[group.id]
      || (summaries.size === 1 && !/\d/u.test(first.summary) && first.summary)
      || (generic.size === 1 && [...generic][0])
      || (variants.length === 1 ? first.summary : 'Условия и последствия приёма зависят от существа.')
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'))
}

export async function buildCatalog() {
  const [book, profiles, source, worlds, portraits] = await Promise.all([
    json('data/compendia/dnd_5e_2014/monsters.json'),
    json('rust/crates/sk-encounters/src/srd_5_2_1_monsters.json'),
    read('rust/crates/sk-encounters/src/encounter_assembler.rs'),
    json('data/campaign-worlds-v1.json'),
    read('rust/crates/sk-chargen/src/npc_portraits.rs'),
  ])
  const sizes = sizesFromRust(source)
  const images = new Map([...portraits.matchAll(/\("([^"]+)",\s*"(\/assets\/npcs\/[^"]+)"\)/gu)].map(([, id, image]) => [id, image]))
  const named = worlds.templates.flatMap((template) => template.opening.npcs).filter((npc) => npc.id && npc.mechanics?.action_profiles?.length)
  const monsters = [
    ...book.monsters.map((block) => monsterCard(block.id, mm, block, block.size, DND_2014_MONSTER_IMAGES[block.id])),
    ...Object.entries(profiles).map(([id, block]) => monsterCard(id, srd, { id, ...block, size: sizes.get(id) }, sizes.get(id), block.image)),
    ...named.map((npc) => monsterCard(npc.id, 'authored', npc.mechanics, npc.mechanics.size, images.get(npc.id), npc)),
  ]
  if (new Set(monsters.map((monster) => monster.id)).size !== monsters.length) throw new Error('Повтор идентификатора существа')
  return { version: 1, monsters, abilities: glossary(monsters) }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const output = new URL('tmp/bestiary/', root)
  const catalog = await buildCatalog()
  await mkdir(output, { recursive: true })
  const file = new URL('catalog.json', output)
  await writeFile(file, JSON.stringify(catalog) + '\n')
  console.log(fileURLToPath(file), catalog.monsters.length, 'существ,', catalog.abilities.length, 'видов умений')
}
