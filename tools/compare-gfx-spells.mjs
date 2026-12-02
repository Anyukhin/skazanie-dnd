#!/usr/bin/env node
// GFX-2: сравнение крупного плана заклинаний с парным effect-off baseline.
//
// Manifest v1 содержит spells[].closeup.before/after.active и baseline по
// четырём фазам, а также spells[].working с теми же active/baseline парами.
// Рабочий кадр может дать projectedRects в пикселях либо projectedMask PNG.
// Отсутствующий baseline или projected area оставляет явный статус
// missing-evidence и никогда не превращается в успешную строку.
//
// Capture tool may instead provide a flat evidence array. Each row has
// renderer, spellId, version (before/after), format (close/board), active and
// effectOff. Close rows add phase. Board rows may add projectedRects,
// projectedMask or areaReference. The spell metadata still supplies family,
// kind and phases. Relative file paths resolve from the manifest directory.

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { decodePng } from './png-codec.mjs'

export const DEFAULT_THRESHOLDS = Object.freeze({
  grayscaleDelta: 12,
  alphaDelta: 8,
  changedRatio: 0.2,
  changedPhases: 2,
  iouMax: 0.7,
  workingBBox: 40,
  areaCoverage: 0.5,
  closeupSize: 512,
  closeupBBoxMin: 0.35,
  closeupBBoxMax: 0.6,
})

export const STATUS = Object.freeze({
  PASS: 'pass',
  FAIL: 'fail',
  MISSING: 'missing-evidence',
  EXCLUDED: 'excluded',
  INFO: 'info',
})

const DEFAULT_PHASES = ['windup', 'flight', 'impact', 'aftermath']
const AREA_KINDS = new Set(['area', 'area-damage', 'burst', 'aura'])

function inputError(message) {
  const error = new Error(message)
  error.code = 'GFX_SPELL_METRIC_INPUT'
  throw error
}

function number(value) {
  const result = Number(value)
  return Number.isFinite(result) ? result : null
}

function luma(data, index) {
  return .2126 * data[index] + .7152 * data[index + 1] + .0722 * data[index + 2]
}

function percent(value) {
  return value == null ? null : Number((value * 100).toFixed(3))
}

function sameSize(left, right, label) {
  if (left.width !== right.width || left.height !== right.height) {
    inputError(label + ': размеры PNG не совпадают')
  }
}

function readImage(file, baseDir) {
  return decodePng(readFileSync(resolve(baseDir, file)))
}

function normalizeThresholds(value = {}) {
  const result = { ...DEFAULT_THRESHOLDS, ...value }
  for (const key of Object.keys(DEFAULT_THRESHOLDS)) {
    const valueNumber = number(result[key])
    if (valueNumber == null || valueNumber < 0) inputError('thresholds.' + key + ' имеет неверное значение')
    result[key] = valueNumber
  }
  if (!Number.isInteger(result.changedPhases)) inputError('thresholds.changedPhases должен быть целым')
  if (result.changedRatio > 1 || result.iouMax > 1 || result.areaCoverage > 1
    || result.closeupBBoxMin > 1 || result.closeupBBoxMax > 1) {
    inputError('отношения thresholds должны быть не больше 1')
  }
  return result
}

function evidenceVersion(row) {
  const value = String(row.version ?? row.when ?? row.stage ?? row.side ?? row.branch ?? '')
  if (['before', 'old', 'base', 'baseline'].includes(value)) return 'before'
  if (['after', 'new', 'candidate', 'current'].includes(value)) return 'after'
  return null
}

function normalizeEvidence(manifest) {
  if (!Array.isArray(manifest.evidence)) return manifest
  const spells = manifest.spells.map((spell) => ({
    ...spell,
    closeup: {
      before: {
        active: { ...(spell.closeup?.before?.active ?? {}) },
        baseline: { ...(spell.closeup?.before?.baseline ?? {}) },
      },
      after: {
        active: { ...(spell.closeup?.after?.active ?? {}) },
        baseline: { ...(spell.closeup?.after?.baseline ?? {}) },
      },
    },
    working: { ...(spell.working ?? {}) },
  }))
  const byId = new Map(spells.map((spell) => [spell.id, spell]))
  for (const row of manifest.evidence) {
    const spell = byId.get(row?.spellId ?? row?.id)
    if (!spell) continue
    const version = evidenceVersion(row)
    if (!version || !row.active || !(row.effectOff ?? row.baseline)) {
      spell.__evidenceErrors = [...(spell.__evidenceErrors ?? []), 'evidence row lacks version, active or effectOff']
      continue
    }
    const baseline = row.effectOff ?? row.baseline
    if (row.format === 'close' || row.format === 'closeup') {
      const phase = row.phase
      if (!phase) {
        spell.__evidenceErrors = [...(spell.__evidenceErrors ?? []), 'close evidence row lacks phase']
        continue
      }
      spell.closeup[version].active[phase] = row.active
      spell.closeup[version].baseline[phase] = baseline
    } else if (row.format === 'board' || row.format === 'working') {
      spell.working[version] = { active: row.active, baseline }
      const projectedRects = row.projectedRects ?? row.areaRects
      const projectedMask = row.projectedMask ?? row.areaReference
      if (projectedRects) spell.working.projectedRects = projectedRects
      if (projectedMask) spell.working.projectedMask = projectedMask
      if (row.projectedMaskThreshold != null) spell.working.projectedMaskThreshold = row.projectedMaskThreshold
      if (row.area != null) spell.working.area = row.area
    }
  }
  return { ...manifest, spells }
}

function validateManifest(manifest) {
  if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.spells) || !manifest.spells.length) {
    inputError('Manifest должен иметь version=1 и непустой массив spells')
  }
  const ids = new Set()
  for (const [index, spell] of manifest.spells.entries()) {
    if (!spell || typeof spell.id !== 'string' || !spell.id) inputError('spells[' + index + '].id отсутствует')
    if (ids.has(spell.id)) inputError('Повторный spell id: ' + spell.id)
    ids.add(spell.id)
    if (typeof spell.family !== 'string' || !spell.family) inputError(spell.id + ': family отсутствует')
    if (typeof spell.kind !== 'string' || !spell.kind) inputError(spell.id + ': kind отсутствует')
  }
}

function pairMask(active, baseline, thresholds) {
  sameSize(active, baseline, 'active/baseline')
  const result = new Uint8Array(active.width * active.height)
  for (let pixel = 0; pixel < result.length; pixel += 1) {
    const index = pixel * 4
    result[pixel] = Math.abs(luma(active.data, index) - luma(baseline.data, index)) >= thresholds.grayscaleDelta
      || Math.abs(active.data[index + 3] - baseline.data[index + 3]) >= thresholds.alphaDelta ? 1 : 0
  }
  return result
}

function dilate(mask, width, height, radius = 1) {
  const result = new Uint8Array(mask.length)
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    let found = false
    for (let dy = -radius; dy <= radius && !found; dy += 1) for (let dx = -radius; dx <= radius; dx += 1) {
      const xx = x + dx
      const yy = y + dy
      if (xx >= 0 && xx < width && yy >= 0 && yy < height && mask[yy * width + xx]) found = true
    }
    result[y * width + x] = found ? 1 : 0
  }
  return result
}

function unionMasks(left, right) {
  if (left.length !== right.length) inputError('Маски имеют разные размеры')
  const result = new Uint8Array(left.length)
  for (let index = 0; index < result.length; index += 1) result[index] = left[index] || right[index] ? 1 : 0
  return result
}

export function maskBounds(mask, width, height) {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  let pixels = 0
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!mask[y * width + x]) continue
    pixels += 1
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  if (maxX < 0) return null
  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    area: (maxX - minX + 1) * (maxY - minY + 1),
    pixels,
  }
}

function changedInBounds(before, after, mask, width, height, thresholds) {
  const box = maskBounds(mask, width, height)
  if (!box) return { changedPixels: 0, denominator: 0, ratio: null, bounds: null }
  let changed = 0
  for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
    const index = (y * width + x) * 4
    if (Math.abs(luma(before.data, index) - luma(after.data, index)) >= thresholds.grayscaleDelta
      || Math.abs(before.data[index + 3] - after.data[index + 3]) >= thresholds.alphaDelta) changed += 1
  }
  return { changedPixels: changed, denominator: box.area, ratio: changed / box.area, bounds: box }
}

function canonicalMask(mask, width, height, size = 256, padding = 16) {
  const box = maskBounds(mask, width, height)
  if (!box) return null
  const result = new Uint8Array(size * size)
  const inner = size - padding * 2
  const scale = Math.min(inner / box.width, inner / box.height)
  const offsetX = (size - box.width * scale) / 2
  const offsetY = (size - box.height * scale) / 2
  for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
    if (!mask[y * width + x]) continue
    const targetX = Math.min(size - 1, Math.max(0, Math.floor(offsetX + (x - box.x + .5) * scale)))
    const targetY = Math.min(size - 1, Math.max(0, Math.floor(offsetY + (y - box.y + .5) * scale)))
    result[targetY * size + targetX] = 1
  }
  return result
}

export function maskIoU(left, right) {
  if (!left || !right || left.length !== right.length) return null
  let intersection = 0
  let union = 0
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] || right[index]) union += 1
    if (left[index] && right[index]) intersection += 1
  }
  return union ? intersection / union : null
}

function rectMask(image, rects) {
  if (!Array.isArray(rects) || !rects.length) return null
  const result = new Uint8Array(image.width * image.height)
  for (const rect of rects) {
    const x = number(rect?.x)
    const y = number(rect?.y)
    const width = number(rect?.width)
    const height = number(rect?.height)
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
      inputError('projectedRects содержит неверный прямоугольник')
    }
    const left = Math.max(0, Math.floor(x))
    const top = Math.max(0, Math.floor(y))
    const right = Math.min(image.width, Math.ceil(x + width))
    const bottom = Math.min(image.height, Math.ceil(y + height))
    for (let yy = top; yy < bottom; yy += 1) for (let xx = left; xx < right; xx += 1) result[yy * image.width + xx] = 1
  }
  return result
}

function opaqueMask(image, threshold = 128) {
  const result = new Uint8Array(image.width * image.height)
  for (let pixel = 0; pixel < result.length; pixel += 1) {
    const index = pixel * 4
    result[pixel] = image.data[index + 3] >= threshold && luma(image.data, index) >= threshold ? 1 : 0
  }
  return result
}

function coverage(effect, projected) {
  if (!effect || !projected || effect.length !== projected.length) return null
  let present = 0
  let covered = 0
  for (let index = 0; index < effect.length; index += 1) if (projected[index]) {
    present += 1
    if (effect[index]) covered += 1
  }
  return present ? covered / present : null
}

function statusAtLeast(value, threshold) {
  return value == null ? STATUS.MISSING : value >= threshold ? STATUS.PASS : STATUS.FAIL
}

function statusAtMost(value, threshold) {
  return value == null ? STATUS.MISSING : value <= threshold ? STATUS.PASS : STATUS.FAIL
}

function loadPair(activePath, baselinePath, baseDir, thresholds, loadImage) {
  if (!activePath || !baselinePath) return { status: STATUS.MISSING }
  try {
    const active = loadImage(activePath, baseDir)
    const baseline = loadImage(baselinePath, baseDir)
    sameSize(active, baseline, activePath)
    return {
      status: STATUS.INFO,
      active,
      baseline,
      width: active.width,
      height: active.height,
      mask: dilate(pairMask(active, baseline, thresholds), active.width, active.height),
    }
  } catch (error) {
    return { status: STATUS.MISSING, error: error.message }
  }
}

function closeupMetrics(spell, baseDir, thresholds, loadImage) {
  const phases = Array.isArray(spell.phases) && spell.phases.length ? spell.phases : DEFAULT_PHASES
  const pairs = { before: {}, after: {} }
  for (const version of ['before', 'after']) for (const phase of phases) {
    const source = spell.closeup?.[version]
    pairs[version][phase] = loadPair(source?.active?.[phase], source?.baseline?.[phase], baseDir, thresholds, loadImage)
  }
  const rows = phases.map((phase) => {
    const before = pairs.before[phase]
    const after = pairs.after[phase]
    if (before.status !== STATUS.INFO || after.status !== STATUS.INFO) {
      return { phase, status: STATUS.MISSING, ratio: null, framingStatus: STATUS.MISSING, frameFraction: null, effectAreaPct: null }
    }
    if (before.width !== after.width || before.height !== after.height) {
      return { phase, status: STATUS.MISSING, ratio: null, framingStatus: STATUS.MISSING, frameFraction: null, effectAreaPct: null, error: 'before/after dimensions differ' }
    }
    const union = unionMasks(before.mask, after.mask)
    const result = changedInBounds(before.active, after.active, union, before.width, before.height, thresholds)
    const afterBounds = maskBounds(after.mask, after.width, after.height)
    const frameFraction = afterBounds
      ? Math.max(afterBounds.width, afterBounds.height) / Math.max(after.width, after.height)
      : null
    return {
      phase,
      status: result.ratio == null ? STATUS.INFO : STATUS.INFO,
      ratio: result.ratio,
      ratioPct: percent(result.ratio),
      changedPixels: result.changedPixels,
      denominator: result.denominator,
      bounds: result.bounds,
      frameFraction,
      frameFractionPct: percent(frameFraction),
      framingStatus: frameFraction == null
        ? STATUS.INFO
        : after.width === thresholds.closeupSize && after.height === thresholds.closeupSize
          && frameFraction >= thresholds.closeupBBoxMin && frameFraction <= thresholds.closeupBBoxMax
          ? STATUS.PASS : STATUS.FAIL,
      effectAreaPct: afterBounds
        ? percent(afterBounds.pixels / (after.width * after.height))
        : null,
    }
  })
  const changedPhases = rows.filter((row) => row.ratio != null && row.ratio >= thresholds.changedRatio).length
  const missingFrame = rows.some((row) => row.framingStatus === STATUS.MISSING)
  const frameFailures = rows.some((row) => row.framingStatus === STATUS.FAIL)
  const framedRows = rows.filter((row) => row.framingStatus === STATUS.PASS)
  const frameFraction = framedRows.length ? Math.max(...framedRows.map((row) => row.frameFraction)) : null
  const framingStatus = spell.exclusion ? STATUS.EXCLUDED
    : missingFrame ? STATUS.MISSING
      : frameFailures ? STATUS.FAIL
        : framedRows.length ? STATUS.PASS : STATUS.INFO
  const changedStatus = spell.exclusion ? STATUS.EXCLUDED
    : rows.some((row) => row.status === STATUS.MISSING) ? STATUS.MISSING
      : statusAtLeast(changedPhases, thresholds.changedPhases)
  return {
    phases: rows,
    changedPhases,
    requiredPhases: thresholds.changedPhases,
    changedStatus,
    framingStatus,
    frameFraction,
    frameFractions: rows.map((row) => ({ phase: row.phase, fraction: row.frameFraction, status: row.framingStatus, effectAreaPct: row.effectAreaPct })),
    status: spell.exclusion ? STATUS.EXCLUDED
      : framingStatus === STATUS.FAIL ? STATUS.FAIL
      : framingStatus === STATUS.MISSING ? STATUS.MISSING : changedStatus,
    exclusion: spell.exclusion ?? null,
    masks: pairs,
  }
}

function workingMetrics(spell, baseDir, thresholds, loadImage) {
  if (spell.exclusion) return { status: STATUS.EXCLUDED, bbox: null, areaCoverage: null, areaStatus: STATUS.EXCLUDED }
  const source = spell.working
  if (!source?.before?.active || !source.before.baseline || !source.after?.active || !source.after.baseline) {
    return { status: STATUS.MISSING, bbox: null, areaCoverage: null, missing: ['working active/baseline pair'] }
  }
  try {
    const before = loadPair(source.before.active, source.before.baseline, baseDir, thresholds, loadImage)
    const after = loadPair(source.after.active, source.after.baseline, baseDir, thresholds, loadImage)
    if (before.status !== STATUS.INFO || after.status !== STATUS.INFO) return { status: STATUS.MISSING, bbox: null, areaCoverage: null }
    sameSize(before.active, after.active, spell.id + ':working')
    const union = unionMasks(before.mask, after.mask)
    const box = maskBounds(union, after.width, after.height)
    const bboxStatus = box && box.width >= thresholds.workingBBox && box.height >= thresholds.workingBBox ? STATUS.PASS : box ? STATUS.FAIL : STATUS.MISSING
    let areaCoverage = null
    let areaStatus = STATUS.INFO
    if (source.projectedRects) areaCoverage = coverage(after.mask, rectMask(after.active, source.projectedRects))
    else if (source.projectedMask) {
      const projected = loadImage(source.projectedMask, baseDir)
      sameSize(after.active, projected, spell.id + ':projectedMask')
      areaCoverage = coverage(after.mask, opaqueMask(projected, source.projectedMaskThreshold ?? 128))
    } else if (AREA_KINDS.has(spell.kind) || source.area === true) areaStatus = STATUS.MISSING
    if (areaCoverage != null) areaStatus = statusAtLeast(areaCoverage, thresholds.areaCoverage)
    return {
      status: bboxStatus === STATUS.FAIL || areaStatus === STATUS.FAIL ? STATUS.FAIL
        : bboxStatus === STATUS.MISSING || areaStatus === STATUS.MISSING ? STATUS.MISSING : STATUS.PASS,
      bbox: box,
      bboxStatus,
      areaCoverage,
      areaCoveragePct: percent(areaCoverage),
      areaStatus,
      width: after.width,
      height: after.height,
    }
  } catch (error) {
    return { status: STATUS.MISSING, bbox: null, areaCoverage: null, missing: [error.message] }
  }
}

function pairFamilyMetrics(spells, results, thresholds) {
  const pairs = []
  for (let left = 0; left < spells.length; left += 1) for (let right = left + 1; right < spells.length; right += 1) {
    const a = spells[left]
    const b = spells[right]
    if (a.family !== b.family || a.kind !== b.kind) continue
    const phaseRows = {}
    for (const phase of ['impact', 'aftermath']) {
      const leftPair = results[left].closeup.masks.after[phase]
      const rightPair = results[right].closeup.masks.after[phase]
      if (!leftPair || !rightPair || leftPair.status !== STATUS.INFO || rightPair.status !== STATUS.INFO) {
        phaseRows[phase] = { status: STATUS.MISSING, iou: null }
        continue
      }
      const value = maskIoU(
        canonicalMask(leftPair.mask, leftPair.width, leftPair.height),
        canonicalMask(rightPair.mask, rightPair.width, rightPair.height),
      )
      phaseRows[phase] = { status: statusAtMost(value, thresholds.iouMax), iou: value }
    }
    pairs.push({
      left: a.id,
      right: b.id,
      family: a.family,
      kind: a.kind,
      phases: phaseRows,
      status: Object.values(phaseRows).some((row) => row.status === STATUS.FAIL) ? STATUS.FAIL
        : Object.values(phaseRows).some((row) => row.status === STATUS.MISSING) ? STATUS.MISSING : STATUS.PASS,
    })
  }
  return pairs
}

function familyRepresentatives(spells, results, thresholds) {
  const representatives = new Map()
  for (const spell of spells) if (!representatives.has(spell.family)) representatives.set(spell.family, spell)
  const rows = []
  for (const spell of representatives.values()) {
    const candidates = [...representatives.values()].filter((candidate) => candidate.id !== spell.id && candidate.kind === spell.kind)
    const pool = candidates.length ? candidates : [...representatives.values()].filter((candidate) => candidate.id !== spell.id)
    let nearest = null
    for (const candidate of pool) {
      const left = results.find((result) => result.spellId === spell.id)?.closeup.masks.after
      const right = results.find((result) => result.spellId === candidate.id)?.closeup.masks.after
      const values = ['impact', 'aftermath'].map((phase) => {
        const a = left?.[phase]
        const b = right?.[phase]
        return a?.status === STATUS.INFO && b?.status === STATUS.INFO
          ? maskIoU(canonicalMask(a.mask, a.width, a.height), canonicalMask(b.mask, b.width, b.height)) : null
      })
      if (values.some((value) => value == null)) continue
      const score = Math.max(...values)
      if (!nearest || score > nearest.maxIoU) nearest = {
        spellId: candidate.id,
        family: candidate.family,
        impactIoU: values[0],
        aftermathIoU: values[1],
        maxIoU: score,
      }
    }
    rows.push({
      family: spell.family,
      spellId: spell.id,
      kind: spell.kind,
      nearest: nearest ? { ...nearest, status: statusAtMost(nearest.maxIoU, thresholds.iouMax) }
        : { spellId: null, status: STATUS.MISSING },
    })
  }
  return rows
}

export function analyzeManifest(manifest, options = {}) {
  manifest = normalizeEvidence(manifest)
  validateManifest(manifest)
  const thresholds = normalizeThresholds(manifest.thresholds)
  const baseDir = options.baseDir ?? process.cwd()
  const loadImage = options.loadImage ?? readImage
  const results = manifest.spells.map((spell) => {
    const closeup = closeupMetrics(spell, baseDir, thresholds, loadImage)
    const working = workingMetrics(spell, baseDir, thresholds, loadImage)
    if (spell.__evidenceErrors?.length) {
      closeup.status = STATUS.MISSING
      closeup.evidenceErrors = spell.__evidenceErrors
    }
    return {
      spellId: spell.id,
      label: spell.label ?? spell.id,
      family: spell.family,
      kind: spell.kind,
      closeup,
      working,
    }
  })
  const familyPairs = pairFamilyMetrics(manifest.spells, results, thresholds)
  const familyReps = familyRepresentatives(manifest.spells, results, thresholds)
  const reportSpells = results.map((result) => ({
    ...result,
    closeup: { ...result.closeup, masks: undefined },
  }))
  const statuses = [
    ...results.flatMap((result) => [result.closeup.status, result.working.status]),
    ...familyPairs.map((pair) => pair.status),
    ...familyReps.map((row) => row.nearest.status),
  ]
  const missing = statuses.filter((status) => status === STATUS.MISSING).length
  const failures = statuses.filter((status) => status === STATUS.FAIL).length
  return {
    version: 1,
    thresholds,
    spells: reportSpells,
    familyPairs,
    familyRepresentatives: familyReps,
    summary: {
      spells: results.length,
      closeupPass: results.filter((result) => result.closeup.status === STATUS.PASS).length,
      closeupExcluded: results.filter((result) => result.closeup.status === STATUS.EXCLUDED).length,
      workingPass: results.filter((result) => result.working.status === STATUS.PASS).length,
      familyPairs: familyPairs.length,
      familyRepresentatives: familyReps.length,
      missingEvidence: missing,
      failures,
      ok: missing === 0 && failures === 0,
    },
  }
}

export function compareManifestFile(manifestPath, options = {}) {
  const absolute = resolve(manifestPath)
  const manifest = JSON.parse(readFileSync(absolute, 'utf8'))
  return analyzeManifest(manifest, { ...options, baseDir: options.baseDir ?? dirname(absolute) })
}

export function renderMarkdown(report) {
  const lines = [
    '# GFX-2. Мерка эффектов заклинаний',
    '',
    'Статус: **' + (report.summary.ok ? 'пройдено' : 'есть сбои или отсутствуют данные') + '**.',
    '',
    'Порог grayscale ' + report.thresholds.grayscaleDelta
      + ', изменение ' + percent(report.thresholds.changedRatio) + '% минимум в '
      + report.thresholds.changedPhases + ' фазах, IoU не выше ' + report.thresholds.iouMax
      + ', рабочий габарит ' + report.thresholds.workingBBox + 'px.',
    '',
    '| Заклинание | Семейство | Изменение | Крупный план по фазам | Рабочий кадр | Площадь |',
    '| --- | --- | --- | --- | --- | --- |',
  ]
  for (const spell of report.spells) lines.push(
    '| ' + spell.label + ' | ' + spell.family + ' | ' + spell.closeup.status + ' ('
      + spell.closeup.changedPhases + '/' + spell.closeup.requiredPhases + ') | '
      + (spell.closeup.frameFractions?.map((row) => row.phase + ': '
        + (row.fraction == null ? 'пусто' : percent(row.fraction) + '%')).join(', ') ?? 'нет данных') + ' | '
      + spell.working.status + (spell.working.bbox ? ' ' + spell.working.bbox.width + '×' + spell.working.bbox.height : '')
      + ' | ' + (spell.working.areaCoveragePct == null ? 'нет данных' : spell.working.areaCoveragePct + '%') + ' |',
  )
  lines.push('', '## Пары внутри семейства', '', '| Левая | Правая | Семейство | Удар IoU | Остаток IoU | Статус |', '| --- | --- | --- | ---: | ---: | --- |')
  for (const pair of report.familyPairs) lines.push(
    '| ' + pair.left + ' | ' + pair.right + ' | ' + pair.family + ' | '
      + (pair.phases.impact.iou == null ? 'нет данных' : pair.phases.impact.iou.toFixed(3)) + ' | '
      + (pair.phases.aftermath.iou == null ? 'нет данных' : pair.phases.aftermath.iou.toFixed(3)) + ' | ' + pair.status + ' |',
  )
  lines.push('', '## Представители семейств', '', '| Семейство | Представитель | Ближайший сосед | max IoU | Статус |', '| --- | --- | --- | ---: | --- |')
  for (const row of report.familyRepresentatives) lines.push(
    '| ' + row.family + ' | ' + row.spellId + ' | ' + (row.nearest.spellId ?? 'нет данных') + ' | '
      + (row.nearest.maxIoU == null ? 'нет данных' : row.nearest.maxIoU.toFixed(3)) + ' | ' + row.nearest.status + ' |',
  )
  lines.push('')
  return lines.join('\n') + '\n'
}

function parseArgs(argv) {
  const args = { manifest: null, json: null, markdown: null }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--manifest') args.manifest = argv[++index]
    else if (arg === '--json') args.json = argv[++index]
    else if (arg === '--markdown') args.markdown = argv[++index]
    else if (arg === '--help' || arg === '-h') {
      console.log('Использование: node tools/compare-gfx-spells.mjs --manifest FILE [--json FILE] [--markdown FILE]')
      return null
    } else inputError('Неизвестный аргумент: ' + arg)
  }
  if (!args.manifest) inputError('Нужен --manifest FILE')
  return args
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2))
    if (!args) process.exit(0)
    const report = compareManifestFile(args.manifest)
    const output = JSON.stringify(report, null, 2) + '\n'
    if (args.json) writeFileSync(resolve(args.json), output)
    else process.stdout.write(output)
    if (args.markdown) writeFileSync(resolve(args.markdown), renderMarkdown(report))
    if (!report.summary.ok) process.exitCode = 1
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 2
  }
}
