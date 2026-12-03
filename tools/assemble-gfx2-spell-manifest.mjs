#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const PHASES = ['windup', 'flight', 'impact', 'aftermath']
const fail = (message) => {
  const error = new Error(message)
  error.code = 'GFX_SPELL_MANIFEST_INPUT'
  throw error
}
const value = (args, index, flag) => {
  const result = args[index + 1]
  if (!result || result.startsWith('--')) fail(flag + ' требует значение')
  return result
}

export function parseArgs(args) {
  const result = { before: [], after: [], renderer: null, output: null, allowPartial: false, replace: false, representatives: null, group: null }
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--before') result.before.push(value(args, index++, arg))
    else if (arg === '--after') result.after.push(value(args, index++, arg))
    else if (arg === '--renderer') result.renderer = value(args, index++, arg)
    else if (arg === '--output') result.output = value(args, index++, arg)
    else if (arg === '--allow-partial') result.allowPartial = true
    else if (arg === '--replace') result.replace = true
    else if (arg === '--representatives') result.representatives = value(args, index++, arg)
    else if (arg === '--group') result.group = value(args, index++, arg)
    else if (arg === '--help' || arg === '-h') return null
    else fail('Неизвестный аргумент: ' + arg)
  }
  if (!result.before.length || !result.after.length) fail('Нужны --before и --after')
  if (!['2d', '3d'].includes(result.renderer)) fail('--renderer должен быть 2d или 3d')
  if (!result.output) fail('Нужен --output')
  if (Boolean(result.representatives) !== Boolean(result.group) || (result.group && !['family', 'channel'].includes(result.group))) {
    fail('--representatives и --group family|channel задаются вместе')
  }
  return result
}

const PATH_FIELDS = new Set(['active', 'baseline', 'effectOff', 'projectedMask', 'areaReference'])

function resolveEvidencePath(path, sourceDir, renderer, version) {
  if (typeof path !== 'string') return path
  const direct = resolve(sourceDir, path)
  if (existsSync(direct)) return direct
  const nested = resolve(sourceDir, renderer + '-' + version, path)
  if (existsSync(nested)) return nested
  fail('Не найден evidence-файл ' + path + ' для ' + renderer + '/' + version)
}

function evidenceFrom(files, version, renderer) {
  return files.flatMap((file) => {
    const absolute = resolve(file)
    const sourceDir = dirname(absolute)
    const source = JSON.parse(readFileSync(absolute, 'utf8'))
    if (!Array.isArray(source.evidence)) fail(absolute + ': нет массива evidence')
    const labels = new Map((source.spells ?? []).filter((entry) => entry?.id && entry.label).map((entry) => [entry.id, entry.label]))
    return source.evidence.map((row) => {
      if (row.renderer && row.renderer !== renderer) return null
      if (row.version && row.version !== version) fail(absolute + ': ожидалась версия ' + version)
      if (!row.active || !(row.effectOff ?? row.baseline)) fail(absolute + ': строка evidence не содержит active/effectOff')
      const next = { ...row, renderer, version, label: row.label ?? labels.get(row.spellId), effectOff: row.effectOff ?? row.baseline }
      for (const field of PATH_FIELDS) if (field in next) next[field] = resolveEvidencePath(next[field], sourceDir, renderer, version)
      return next
    }).filter(Boolean)
  })
}

export function assemble(options) {
  const rows = [
    ...evidenceFrom(options.before, 'before', options.renderer),
    ...evidenceFrom(options.after, 'after', options.renderer),
  ]
  const spells = new Map()
  const evidence = new Map()
  for (const row of rows) {
    if (!row.spellId) fail('Строка evidence без spellId')
    const phase = row.format === 'board' || row.format === 'working' ? 'working' : row.phase
    const key = [row.version, row.spellId, row.format, phase].join(':')
    if (evidence.has(key) && !options.replace) fail('Повторная строка evidence: ' + key)
    evidence.set(key, row)
    const current = spells.get(row.spellId)
    const spell = current ?? {
      id: row.spellId,
      label: row.label ?? row.spellId,
      family: row.family ?? 'unknown',
      kind: row.kind ?? 'unknown',
      phases: [...PHASES],
      ...(row.spellId === 'fireball' ? { exclusion: 'native-fireball' } : {}),
    }
    if (spell.family !== (row.family ?? spell.family) || spell.kind !== (row.kind ?? spell.kind)) {
      fail(row.spellId + ': family/kind расходятся между capture')
    }
    spells.set(row.spellId, spell)
  }
  let selected = [...spells.values()]
  if (options.representatives) {
    const selection = JSON.parse(readFileSync(resolve(options.representatives), 'utf8'))
    const groups = options.group === 'channel' ? selection.channelForms : selection.families
    const expected = options.group === 'channel' ? 7 : 33
    if (!groups || Object.keys(groups).length !== expected) fail('Ожидалось представителей в списке: ' + expected)
    selected = Object.entries(groups).map(([group, id]) => {
      const spell = spells.get(id)
      if (!spell) fail('Нет кадров представителя ' + group + ' (' + id + ')')
      if (options.group === 'channel' && spell.kind !== 'channel') fail(id + ': стенд не показал канал')
      if (options.group === 'family' && spell.family !== group) fail(id + ': семейство стенда расходится с описью')
      return { ...spell, family: group }
    })
  } else if (!options.allowPartial && spells.size !== 40) {
    fail('Ожидалось 40 заклинаний, получено ' + spells.size + '. Для smoke используйте --allow-partial.')
  }
  if (!options.allowPartial) for (const spell of selected) {
    for (const version of ['before', 'after']) for (const phase of PHASES) {
      if (!evidence.has([version, spell.id, 'close', phase].join(':'))) fail(spell.id + ': отсутствует ' + version + ' close ' + phase)
    }
  }
  const selectedIds = new Set(selected.map(({ id }) => id))
  return {
    version: 1, renderer: options.renderer, spells: selected,
    evidence: [...evidence.values()].filter(({ spellId }) => selectedIds.has(spellId)),
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2))
    if (!options) {
      console.log('node tools/assemble-gfx2-spell-manifest.mjs --before evidence.json --after evidence.json --renderer 2d|3d --output manifest.json [--allow-partial] [--replace] [--representatives input.json --group family|channel]')
      process.exit(0)
    }
    const manifest = assemble(options)
    writeFileSync(resolve(options.output), JSON.stringify(manifest, null, 2) + '\n')
    console.log('Собрано заклинаний: ' + manifest.spells.length + ', строк evidence: ' + manifest.evidence.length)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 2
  }
}
