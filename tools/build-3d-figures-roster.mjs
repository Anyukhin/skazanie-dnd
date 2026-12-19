#!/usr/bin/env node

/**
 * Генерирует опись фигурок для этапа GFX-1.
 *
 *   node tools/build-3d-figures-roster.mjs
 *   node tools/build-3d-figures-roster.mjs --check
 *   node tools/build-3d-figures-roster.mjs --json
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { classicMonstersForTheme } from '../server/encounter-assembler.mjs'
import { compileClientModules } from '../test/kit/client-ts.mjs'

const { modules: [actorModels, enemyFigures, glbFigures] } = await compileClientModules([
  'src/actor-models.ts', 'src/astohan-enemy-figures.ts', 'src/astohan-glb-figures.ts',
], { prefix: 'figures-roster-' })

export const ROSTER_VERSION = 1
export const FIGURE_POSES = Object.freeze(['idle', 'walk', 'attack', 'hit', 'death', 'cast'])

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ROSTER_DOC = join(ROOT, 'docs', '3d-figures-roster.md')
const DND_SIZE_FEET = Object.freeze({ tiny: 1.5, small: 3.5, medium: 5.75, large: 11, huge: 22, gargantuan: 40 })
const FOOTPRINT_SIDE = Object.freeze({ tiny: 1, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4 })
const HUMANOID_PROFILES = new Set(['warrior', 'mage', 'rogue'])
const ROUTE_LABELS = Object.freeze({ glb: 'GLB', human: 'модель человека', primitives: 'сборка из примитивов', none: 'нет отдельной фигуры' })
const POSE_LABELS = Object.freeze({ idle: 'стойка', walk: 'ходьба', attack: 'атака', hit: 'попадание', death: 'смерть', cast: 'заклинание' })

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
const text = (value) => String(value ?? '').trim()

function parseRustEncounterThemes(root) {
  const source = readFileSync(join(root, 'rust', 'crates', 'sk-encounters', 'src', 'encounter_assembler.rs'), 'utf8').replace(/\r\n/gu, '\n')
  const start = source.indexOf('const THEME_ROSTERS')
  const end = source.indexOf('fn theme_roster', start)
  if (start < 0 || end < 0) throw new Error('Ростеры тем Rust не найдены')
  const result = {}
  const block = source.slice(start, end)
  const themePattern = /\(\s*"([a-z][a-z0-9_-]*)"\s*,\s*&\[([\s\S]*?)\]\s*,?\s*\)/gu
  for (const match of block.matchAll(themePattern)) result[match[1]] = [...match[2].matchAll(/"srd_5_2_1:([^"]+)"/gu)].map((item) => item[1])
  const statBlocks = readJson(join(root, 'rust', 'crates', 'sk-encounters', 'src', 'srd_5_2_1_monsters.json'))
  result.generic = Object.keys(statBlocks).map((id) => id.replace(/^srd_5_2_1:/u, ''))
  const sizes = {}
  const sizeStart = source.indexOf('const SRD_5_2_1_MONSTER_SIZES')
  const sizeEnd = source.indexOf('];', sizeStart)
  for (const match of source.slice(sizeStart, sizeEnd).matchAll(/\("srd_5_2_1:([^"]+)",\s*"([^"]+)"\)/gu)) sizes[match[1]] = match[2]
  return { themes: result, sizes }
}

function parseAuthoredEncounters(path) {
  const source = readJson(path)
  const records = []
  for (const scenario of source.scenarios ?? []) {
    for (const location of scenario.locations ?? []) {
      if (!location.encounter) continue
      records.push({
        scenarioId: scenario.id, locationId: location.location_id, title: location.title ?? location.location_id,
        theme: location.encounter.theme, difficulty: location.encounter.difficulty,
      })
    }
    const ambush = scenario.attention?.finale?.ready_ambush
    const finale = scenario.beats?.find(beat => beat.kind === 'finale' && beat.boss?.location_id)
    if (ambush && finale) records.push({
      scenarioId: scenario.id, locationId: finale.boss.location_id, title: `${finale.title}, условная засада`,
      theme: ambush.theme, difficulty: ambush.difficulty,
    })
  }
  return records
}

function parseWorldNamedEncounters(path) {
  const source = readJson(path)
  const records = []
  const walk = (value, locationId = null) => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) return value.forEach((child) => walk(child, locationId))
    const nextLocationId = typeof value.id === 'string' && value.id.startsWith('astohan-') && value.kind ? value.id : locationId
    if (value.mechanics?.encounter_difficulty) records.push({
      npcId: value.id ?? null, locationId: nextLocationId, title: value.name ?? value.name_ru ?? value.id ?? 'Безымянное существо',
      difficulty: value.mechanics.encounter_difficulty,
    })
    for (const child of Object.values(value)) walk(child, nextLocationId)
  }
  walk(source)
  return records
}

function canonicalStatBlock(value) {
  return text(value).replace(/^srd_5_2_1:/u, '')
}

function modelFileFromUrl(root, url) {
  if (!url || !url.startsWith('/assets/')) return null
  return join(root, 'public', url.slice(1))
}

function readGlbJson(path) {
  if (!path || !existsSync(path)) return { status: 'missing', animations: [], nodes: [], path }
  try {
    const buffer = readFileSync(path)
    if (buffer.length < 20 || buffer.toString('ascii', 0, 4) !== 'glTF') return { status: 'invalid', animations: [], nodes: [], path }
    let offset = 12
    let document = null
    while (offset + 8 <= buffer.length) {
      const length = buffer.readUInt32LE(offset)
      const type = buffer.readUInt32LE(offset + 4)
      const chunk = buffer.subarray(offset + 8, offset + 8 + length)
      if (type === 0x4e4f534a) document = JSON.parse(chunk.toString('utf8').replace(/\0+$/gu, '').trim())
      offset += 8 + length
    }
    return { status: document ? 'ok' : 'invalid', animations: document?.animations ?? [], nodes: document?.nodes ?? [], path }
  } catch {
    return { status: 'invalid', animations: [], nodes: [], path }
  }
}

function hasLimbMovement(animation, nodes) {
  const limb = /(?:arm|hand|elbow|leg|foot|toe|head|neck|wing|tail|finger|claw|jaw|shoulder|forearm|thigh|calf|knee|ankle)/iu
  const bodyOnly = /(?:^|[-_])(?:root|armature|hips?|pelvis|spine|torso|body)(?:$|[-_])/iu
  return (animation.channels ?? []).some((channel) => {
    const name = text(nodes[channel.target?.node]?.name)
    return channel.target?.path !== 'weights' && limb.test(name) && !bodyOnly.test(name)
  })
}

function glbPoseSummary(entry, root) {
  const parsed = readGlbJson(modelFileFromUrl(root, entry?.url))
  const byPose = new Map()
  for (const animation of parsed.animations) {
    const info = actorModels.actorClipInfo(animation.name)
    const pose = info?.pose
    if (!pose || !FIGURE_POSES.includes(pose)) continue
    const current = byPose.get(pose) ?? { clips: [], limbMovement: false }
    current.clips.push(animation.name)
    current.limbMovement ||= hasLimbMovement(animation, parsed.nodes)
    byPose.set(pose, current)
  }
  if (byPose.has('idle') && !byPose.has('hit')) {
    const joints = new Set(glbFigures.astohanGlbHitJoints(entry.key))
    if (parsed.nodes.some(node => joints.has(node.name))) {
      byPose.set('hit', { clips: ['Astohan_Hit'], limbMovement: true })
    }
  }
  return {
    status: parsed.status,
    clips: parsed.animations.map((animation) => animation.name),
    poses: Object.fromEntries(FIGURE_POSES.map((pose) => {
      const current = byPose.get(pose)
      return [pose, { available: Boolean(current), limbMovement: current?.limbMovement ?? false, clips: current?.clips ?? [] }]
    })),
  }
}

function sizeMetrics(size, profile, baseHeight, humanHeight, nativeStature) {
  if (!size || !DND_SIZE_FEET[size] || !Number.isFinite(baseHeight)) return null
  const stature = size === 'tiny' || size === 'small' ? size : undefined
  const figureHeightCells = actorModels.figureHeightFor(baseHeight, profile, FOOTPRINT_SIDE[size], stature, nativeStature)
  const figureFeet = figureHeightCells * DND_SIZE_FEET.medium / humanHeight
  return {
    category: size, categoryFeet: DND_SIZE_FEET[size],
    figureHeightCells: Number(figureHeightCells.toFixed(3)), figureFeet: Number(figureFeet.toFixed(2)),
    ratio: Number((figureFeet / DND_SIZE_FEET[size]).toFixed(3)),
  }
}

function normaliseMonsterSlug(monster) {
  return text(monster.id).split(':').pop()
}

function proceduralPoses(input, manifest) {
  const model = actorModels.createProceduralActorModel(input, manifest)
  try {
    const parts = []
    model.traverse(part => {
      if (part !== model && /(?:arm|hand|leg|foot|head|neck|wing|tail|jaw)/iu.test(part.name)) parts.push(part)
    })
    const readParts = () => JSON.stringify(parts.map(part => [part.position.toArray(), part.quaternion.toArray(), part.scale.toArray()]))
    return Object.fromEntries(FIGURE_POSES.map(pose => {
      model.setPose(pose, 0)
      const start = readParts()
      const limbMovement = [.2, .42, .7, .95].some(progress => {
        model.setPose(pose, progress)
        return readParts() !== start
      })
      return [pose, { available: true, limbMovement, clips: [] }]
    }))
  } finally {
    model.dispose()
  }
}

function modelRoute(input, creatureSlug, manifest, root, glbCache) {
  const entry = actorModels.resolveModelProfile(input, manifest)
  const dedicated = Boolean(enemyFigures.authoredEnemyEntry(input, manifest.models) || entry.key === creatureSlug)
  const kind = entry.url && HUMANOID_PROFILES.has(entry.profile) ? 'human'
    : !dedicated ? 'none' : entry.url ? 'glb' : 'primitives'
  if (entry.url && !glbCache.has(entry.url)) glbCache.set(entry.url, glbPoseSummary(entry, root))
  const glb = entry.url ? glbCache.get(entry.url) : null
  return {
    kind, label: ROUTE_LABELS[kind], dedicated, modelKey: entry.key,
    profile: entry.profile, baseHeightCells: entry.height ?? 1.25, nativeStature: entry.nativeStature,
    glbStatus: glb?.status ?? null, poses: glb?.poses ?? proceduralPoses(input, manifest),
  }
}

function themeRefsFor(slugValue, themes) {
  return Object.entries(themes).filter(([, entries]) => entries.some((entry) => canonicalStatBlock(entry) === slugValue)).map(([theme]) => theme)
}

function authoredRefsFor(themes, authoredEncounters, slugValue) {
  return authoredEncounters.filter((record) => themes[record.theme]?.some((entry) => canonicalStatBlock(entry) === slugValue))
    .map((record) => ({ locationId: record.locationId, title: record.title, theme: record.theme, difficulty: record.difficulty }))
}

function rowFor({ id, kind, slugValue, label, size, creatureType, statBlockId, visual, themes, authored, humanHeight }) {
  return {
    id, kind, slug: slugValue, label, size: size ?? null, creatureType: creatureType ?? null,
    ...(statBlockId ? { statBlockId } : {}), visual,
    sizeMetrics: sizeMetrics(size, visual.profile, visual.baseHeightCells, humanHeight, visual.nativeStature),
    encounterThemes: themes, authoredEncounters: authored,
  }
}

function nonGenericThemes(row) { return row.encounterThemes.filter(theme => theme !== 'generic').length }

function compareEncounterFrequency(a, b) {
  return b.authoredEncounters.length - a.authoredEncounters.length
    || nonGenericThemes(b) - nonGenericThemes(a)
    || a.slug.localeCompare(b.slug, 'en')
}

export function buildRoster() {
  const root = ROOT
  const manifest = actorModels.validateModelManifest(readJson(join(root, 'public', 'assets', 'models', 'manifest.json')))
  const glbCache = new Map()
  const encounterData = parseRustEncounterThemes(root)
  const themes = encounterData.themes
  const classicThemes = Object.fromEntries(Object.keys(themes).map(theme => [theme, classicMonstersForTheme(theme).map(normaliseMonsterSlug)]))
  const authoredEncounters = parseAuthoredEncounters(join(root, 'data', 'campaign-scenarios-v1.json'))
  const namedEncounters = parseWorldNamedEncounters(join(root, 'data', 'campaign-worlds-v1.json'))
  const monsters = readJson(join(root, 'data', 'compendia', 'dnd_5e_2014', 'monsters.json')).monsters ?? []
  const monsterBySlug = new Map(monsters.map(monster => [normaliseMonsterSlug(monster), monster]))
  const humanValues = manifest.models.filter((entry) => entry.auto !== false && HUMANOID_PROFILES.has(entry.profile) && Number(entry.height) > 0).map((entry) => Number(entry.height))
  const humanHeight = humanValues.reduce((sum, value) => sum + value, 0) / Math.max(1, humanValues.length)
  const creatureRow = ({ kind, slugValue, label, size, creatureType, statBlockId, table }) => {
    const id = `${kind}:${slugValue}`
    const visual = modelRoute({ id, kind: 'enemy', label, archetype: creatureType }, slugValue, manifest, root, glbCache)
    return rowFor({
      id, kind, slugValue, label, size, creatureType, statBlockId, visual, humanHeight,
      themes: themeRefsFor(slugValue, table), authored: authoredRefsFor(table, authoredEncounters, slugValue),
    })
  }
  // Общий реестр моделей включает и существ, которых нет в темах сценария 2014.
  const species = new Set(authoredEncounters.flatMap(({ theme }) => classicThemes[theme]))
  const astohan = [...species].map(slugValue => {
    const monster = monsterBySlug.get(slugValue)
    const entry = enemyFigures.campaignEnemySpecies[slugValue]
    if (!monster || !entry) throw new Error(`Нет стат-блока или модели для вида Асстохана ${slugValue}`)
    const [label, creatureType] = entry
    return creatureRow({
      kind: 'astohan', slugValue, label, creatureType, size: monster.size, table: classicThemes,
    })
  }).sort(compareEncounterFrequency)
  const compendium = monsters.map(monster => creatureRow({
    kind: 'compendium', slugValue: normaliseMonsterSlug(monster), label: monster.name_ru,
    creatureType: monster.creature_type, size: monster.size, statBlockId: monster.id, table: classicThemes,
  })).sort(compareEncounterFrequency)
  return {
    version: ROSTER_VERSION, poses: [...FIGURE_POSES], humanHeightCells: Number(humanHeight.toFixed(3)),
    sizes: DND_SIZE_FEET, encounterThemes: themes, classicThemes, encounterSizes: encounterData.sizes,
    authoredEncounters, namedEncounters, astohan, compendium,
  }
}

function poseGlyphs(row) {
  return FIGURE_POSES.map((pose) => {
    const state = row.visual.poses[pose]
    if (!state?.available) return '—'
    return state.limbMovement ? '✓' : '·'
  }).join('')
}

function encounterText(row) {
  const themes = row.encounterThemes.length ? row.encounterThemes.join(', ') : '—'
  const authored = row.authoredEncounters.length ? row.authoredEncounters.map((entry) => entry.locationId + ' (' + entry.difficulty + ')').join(', ') : '—'
  return themes + ' / ' + authored
}

function sizeText(row) {
  const metrics = row.sizeMetrics
  return metrics ? `${metrics.figureHeightCells} кл, ${metrics.figureFeet} фт / ${metrics.categoryFeet} фт (×${metrics.ratio})` : '—'
}

function markdownRow(row) {
  const visual = row.visual
  return `| ${row.slug} | ${row.label} | ${row.size ?? '—'} | ${visual.label} | ${visual.modelKey ?? '—'} | ${poseGlyphs(row)} | ${sizeText(row)} | ${row.authoredEncounters.length} / ${nonGenericThemes(row)} | ${encounterText(row)} |`
}

export function renderRosterMarkdown(roster) {
  const themeRows = Object.entries(roster.encounterThemes).filter(([, entries]) => entries.length)
    .map(([theme, entries]) => '| ' + theme + ' | ' + entries.length + ' | ' + entries.join(', ') + ' |').join('\n')
  const authoredRows = roster.authoredEncounters.map((entry) => '| ' + entry.locationId + ' | ' + entry.title + ' | ' + entry.theme + ' | ' + entry.difficulty + ' |').join('\n')
  const namedRows = roster.namedEncounters.length
    ? roster.namedEncounters.map((entry) => '| ' + (entry.npcId ?? '—') + ' | ' + (entry.locationId ?? '—') + ' | ' + entry.title + ' | ' + entry.difficulty + ' |').join('\n')
    : '| — | — | — | — |'
  const rows = (title, source) => '## ' + title + '\n\n| Вид | Название | Размер | Чем рисуется | Ключ модели | Позы | Рост против категории | Сцен / тем | Темы / авторские сцены |\n| --- | --- | --- | --- | --- | --- | --- | ---: | --- |\n' + source.map(markdownRow).join('\n') + '\n'
  const poseNames = FIGURE_POSES.map((pose) => pose + ' — ' + POSE_LABELS[pose]).join(', ')
  return '# Опись 3D-фигурок\n\n'
    + 'Опись версии ' + roster.version + ' строится командой node tools/build-3d-figures-roster.mjs. Источники перечитываются при каждом запуске, поэтому таблица не является ручной копией каталога.\n\n'
    + `В описи ${roster.astohan.length} видов Асстохана и ${roster.compendium.length} стат-блоков D&D 5e 2014. Средний рост автоподбираемой гуманоидной модели составляет ${roster.humanHeightCells} клетки. Рост на доске рассчитан по площади стат-блока и профилю модели, перевод в футы использует тот же ориентир, что и аудит масштаба.\n\n`
    + 'Порядок работ идёт сверху вниз. Сначала перечислены виды Асстохана, затем стат-блоки компендия. В каждой таблице выше стоят виды из большего числа сцен, при равенстве — из большего числа тематических наборов. Общий запасной набор в счёт темы не входит. Числа показывают включение в набор кандидатов, а фактический подбор учитывает сложность встречи и отряд.\n\n'
    + '## Контракт для съёмочного инструмента\n\n'
    + 'Импортируйте buildFigureCaptureManifest() из tools/build-3d-figures-roster.mjs. Он возвращает стабильный объект с полями version, poses и figures. У каждой записи есть id, label, kind, slug, figure, modelKey, route, size, poses, poseIds, missingPoses и query. Параметр slug/figure — простой slug для «Асстохана» и stat:<полный id стат-блока> для компендия. Все шесть поз ' + poseNames + ' попадают в query, даже если клип отсутствует.\n\n'
    + 'Порядок поз — `idle`, `walk`, `attack`, `hit`, `death`, `cast`. `✓` отмечает клип с дорожкой сустава или изменение положения части процедурной фигуры при выборке такта, `·` отмечает позу без такого движения, `—` — отсутствие клипа. В последнем случае на листах видна запасная поза рендерера.\n\n'
    + '## Темы таблицы встреч\n\n| Тема | Стат-блоков | Идентификаторы таблицы |\n| --- | ---: | --- |\n' + themeRows + '\n\n'
    + '## Авторские столкновения сценария\n\nВсего встреч с тематическим набором — ' + roster.authoredEncounters.length + '.\n\n| Локация | Название | Тема | Сложность |\n| --- | --- | --- | --- |\n' + authoredRows + '\n\n'
    + 'Механики сюжетных NPC из campaign-worlds-v1.json сохранены для сверки.\n\n| NPC | Локация | Подпись | Сложность |\n| --- | --- | --- | --- |\n' + namedRows + '\n\n'
    + rows('Виды «Асстохана»', roster.astohan) + '\n' + rows('Стат-блоки D&D 5e 2014', roster.compendium)
    + '\nКлюч модели вычисляет `resolveModelProfile`, шкалу высоты — `figureHeightFor`. Если у модели GLB нет готового клипа попадания, опись учитывает движение, которое загрузчик строит по известным суставам. Модель человека включает гуманоидный GLB с накладками или общий гуманоидный профиль. Для строки «нет отдельной фигуры» ключ указывает на запасную модель. Состав тематических наборов 2014 вычисляется через `classicMonstersForTheme` с теми же правилами отбора, что и в Rust. Таблица наборов SRD 5.2.1 выше взята из `THEME_ROSTERS` и `srd_5_2_1_monsters.json`. Шесть авторских столкновений используют `location.encounter`, финальная засада — `attention.finale.ready_ambush`.\n'
}

export function buildFigureCaptureManifest(roster = buildRoster()) {
  const figures = [...roster.astohan, ...roster.compendium].map((row) => {
    const figure = row.kind === 'astohan' ? row.slug : 'stat:' + row.statBlockId
    const poseIds = [...FIGURE_POSES]
    const missingPoses = FIGURE_POSES.filter((pose) => !row.visual.poses[pose]?.available)
    const query = Object.fromEntries(poseIds.map((pose) => [pose, { figure, pose, figureId: row.id }]))
    return { id: row.id, label: row.label, kind: row.kind, slug: figure, sourceSlug: row.slug, figure, modelKey: row.visual.modelKey, route: row.visual.kind, size: row.size, poses: poseIds, poseIds, missingPoses, query }
  })
  return { version: roster.version, poses: [...roster.poses], figures }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const roster = buildRoster()
  if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(buildFigureCaptureManifest(roster), null, 2) + '\n')
  else if (process.argv.includes('--check')) {
    const actual = existsSync(ROSTER_DOC) ? readFileSync(ROSTER_DOC, 'utf8').replace(/\r\n/gu, '\n') : ''
    if (actual !== renderRosterMarkdown(roster)) {
      console.error('Опись устарела: ' + relative(ROOT, ROSTER_DOC))
      process.exitCode = 1
    }
  } else {
    writeFileSync(ROSTER_DOC, renderRosterMarkdown(roster))
    console.log('Записана ' + relative(ROOT, ROSTER_DOC) + ': ' + roster.astohan.length + ' видов, ' + roster.compendium.length + ' стат-блоков')
  }
}
