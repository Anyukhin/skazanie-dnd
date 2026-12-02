import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { tmpdir } from 'node:os'
import { encodePng } from '../tools/png-codec.mjs'
import { analyzeManifest, renderMarkdown, STATUS } from '../tools/compare-gfx-spells.mjs'
import { assemble } from '../tools/assemble-gfx2-spell-manifest.mjs'

function image(width, height, painter) {
  const data = new Uint8Array(width * height * 4)
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    data[pixel * 4] = 20
    data[pixel * 4 + 1] = 20
    data[pixel * 4 + 2] = 20
    data[pixel * 4 + 3] = 255
  }
  painter?.(data, width, height)
  return encodePng({ width, height, data })
}

function paintCell(data, width, x, y, red = 230, green = 230, blue = 230) {
  if (x < 0 || y < 0 || x >= width) return
  const index = (y * width + x) * 4
  data[index] = red
  data[index + 1] = green
  data[index + 2] = blue
}

function square(data, width, height, size = 220) {
  const left = Math.floor((width - size) / 2)
  const top = Math.floor((height - size) / 2)
  for (let y = top; y < top + size; y += 1) for (let x = left; x < left + size; x += 1) paintCell(data, width, x, y)
}

function cross(data, width, height, size = 220) {
  const centerX = Math.floor(width / 2)
  const centerY = Math.floor(height / 2)
  const half = Math.floor(size / 2)
  for (let offset = -half; offset <= half; offset += 1) {
    for (let thickness = -5; thickness <= 5; thickness += 1) {
      paintCell(data, width, centerX + offset, centerY + thickness)
      paintCell(data, width, centerX + thickness, centerY + offset)
    }
  }
}

function diagonal(data, width, height, size = 220) {
  const centerX = Math.floor(width / 2)
  const centerY = Math.floor(height / 2)
  for (let offset = -Math.floor(size / 2); offset <= Math.floor(size / 2); offset += 1) {
    for (let thickness = -4; thickness <= 4; thickness += 1) {
      paintCell(data, width, centerX + offset, centerY + offset + thickness)
      paintCell(data, width, centerX + offset, centerY - offset + thickness)
    }
  }
}

function ring(data, width, height, size = 260) {
  const centerX = Math.floor(width / 2)
  const centerY = Math.floor(height / 2)
  const radius = size / 2
  for (let y = -radius; y <= radius; y += 1) for (let x = -radius; x <= radius; x += 1) {
    if (Math.abs(Math.hypot(x, y) - radius * .72) <= 5) paintCell(data, width, centerX + x, centerY + y)
  }
}

function writeFrame(dir, name, width, height, shape) {
  const path = join(dir, name)
  writeFileSync(path, image(width, height, shape))
  return name
}

function spellFrames(dir, id, beforeShape, afterShape) {
  const phases = ['windup', 'flight', 'impact', 'aftermath']
  const closeup = { before: { active: {}, baseline: {} }, after: { active: {}, baseline: {} } }
  for (const phase of phases) {
    const after = phase === 'impact' || phase === 'aftermath' ? afterShape : beforeShape
    closeup.before.active[phase] = writeFrame(dir, id + '-before-' + phase + '.png', 512, 512, beforeShape)
    closeup.before.baseline[phase] = writeFrame(dir, id + '-before-' + phase + '-off.png', 512, 512)
    closeup.after.active[phase] = writeFrame(dir, id + '-after-' + phase + '.png', 512, 512, after)
    closeup.after.baseline[phase] = writeFrame(dir, id + '-after-' + phase + '-off.png', 512, 512)
  }
  return closeup
}

function workingFrames(dir, id, shape) {
  const beforeActive = writeFrame(dir, id + '-working-before.png', 80, 80, shape)
  const beforeBaseline = writeFrame(dir, id + '-working-before-off.png', 80, 80)
  const afterActive = writeFrame(dir, id + '-working-after.png', 80, 80, shape)
  const afterBaseline = writeFrame(dir, id + '-working-after-off.png', 80, 80)
  return {
    before: { active: beforeActive, baseline: beforeBaseline },
    after: { active: afterActive, baseline: afterBaseline },
  }
}

test('мерка использует grayscale baseline, пороги, область и семейные пары', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gfx-spell-metric-'))
  try {
    const spells = [
      {
        id: 'square-burst',
        label: 'Квадрат',
        family: 'control',
        kind: 'burst',
        closeup: spellFrames(dir, 'square-burst', square, cross),
        working: {
          ...workingFrames(dir, 'square-burst', square),
          projectedRects: [{ x: 10, y: 10, width: 60, height: 60 }],
        },
      },
      {
        id: 'diagonal-projectile',
        label: 'Диагональ',
        family: 'control',
        kind: 'burst',
        closeup: spellFrames(dir, 'diagonal-projectile', square, diagonal),
        working: {
          ...workingFrames(dir, 'diagonal-projectile', square),
          projectedRects: [{ x: 10, y: 10, width: 60, height: 60 }],
        },
      },
      {
        id: 'ring-area',
        label: 'Кольцо',
        family: 'light',
        kind: 'burst',
        closeup: spellFrames(dir, 'ring-area', square, ring),
        working: {
          ...workingFrames(dir, 'ring-area', square),
          projectedRects: [{ x: 10, y: 10, width: 60, height: 60 }],
        },
      },
    ]
    const report = analyzeManifest({
      version: 1,
      thresholds: { grayscaleDelta: 12, alphaDelta: 8, changedRatio: .2, changedPhases: 2, iouMax: .7, workingBBox: 40, areaCoverage: .5 },
      spells,
    }, { baseDir: dir })
    assert.equal(report.summary.ok, true)
    assert.equal(report.spells[0].closeup.status, STATUS.PASS)
    assert.equal(report.spells[0].working.bbox.width >= 40, true)
    assert.equal(report.spells[0].working.areaStatus, STATUS.PASS)
    assert.equal(report.familyPairs.length, 1)
    assert.equal(report.familyPairs[0].status, STATUS.PASS)
    assert.equal(report.familyRepresentatives.length, 2)
    assert.match(renderMarkdown(report), /Квадрат/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('отсутствующий baseline или area mask остаётся missing-evidence', () => {
  const report = analyzeManifest({
    version: 1,
    spells: [{
      id: 'missing',
      family: 'control',
      kind: 'burst',
      phases: ['impact'],
      closeup: { before: { active: {}, baseline: {} }, after: { active: {}, baseline: {} } },
      working: {},
    }],
  })
  assert.equal(report.summary.ok, false)
  assert.ok(report.summary.missingEvidence > 0)
  assert.equal(report.spells[0].closeup.status, STATUS.MISSING)
  assert.equal(report.spells[0].working.status, STATUS.MISSING)
  assert.match(renderMarkdown(report), /нет данных/u)
})

test('плоский evidence manifest принимает active/effectOff строки стенда', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gfx-spell-evidence-'))
  try {
    const close = spellFrames(dir, 'evidence', square, cross)
    const working = workingFrames(dir, 'evidence', square)
    const evidence = [
      { version: 'before', format: 'close', spellId: 'evidence', phase: 'impact', active: close.before.active.impact, effectOff: close.before.baseline.impact },
      { version: 'after', format: 'close', spellId: 'evidence', phase: 'impact', active: close.after.active.impact, effectOff: close.after.baseline.impact },
      { version: 'before', format: 'board', spellId: 'evidence', active: working.before.active, effectOff: working.before.baseline, projectedRects: [{ x: 10, y: 10, width: 60, height: 60 }] },
      { version: 'after', format: 'board', spellId: 'evidence', active: working.after.active, effectOff: working.after.baseline, projectedRects: [{ x: 10, y: 10, width: 60, height: 60 }] },
    ]
    const report = analyzeManifest({
      version: 1,
      thresholds: { changedPhases: 1 },
      spells: [{ id: 'evidence', family: 'control', kind: 'burst', phases: ['impact'] }],
      evidence,
    }, { baseDir: dir })
    assert.equal(report.spells[0].closeup.status, STATUS.PASS)
    assert.equal(report.spells[0].working.status, STATUS.PASS)
    assert.equal(report.spells[0].closeup.framingStatus, STATUS.PASS)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('отчёт по крупным PNG сериализуется без внутренних Uint8Array масок', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gfx-spell-serialize-'))
  try {
    const close = spellFrames(dir, 'serialize', square, cross)
    const report = analyzeManifest({
      version: 1,
      spells: [{
        id: 'serialize',
        family: 'control',
        kind: 'burst',
        phases: ['windup', 'flight', 'impact', 'aftermath'],
        closeup: close,
        working: {},
      }],
    }, { baseDir: dir })
    const json = JSON.stringify(report)
    assert.ok(json.length < 100_000)
    assert.equal(report.spells[0].closeup.masks, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('габарит снимка после изменений измеряется по новой маске, в стороне от прежнего рисунка', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gfx-spell-framing-'))
  try {
    const earlier = (data, width, height) => square(data, width, height, 480)
    const close = spellFrames(dir, 'framing', earlier, cross)
    for (const phase of ['windup', 'flight']) close.after.active[phase] = close.after.baseline[phase]
    const report = analyzeManifest({
      version: 1,
      spells: [{ id: 'framing', family: 'control', kind: 'channel', closeup: close }],
    }, { baseDir: dir })
    assert.equal(report.spells[0].closeup.framingStatus, STATUS.PASS)
    const framed = report.spells[0].closeup.frameFractions.filter((row) => row.fraction != null)
    assert.equal(framed.length, 2)
    assert.ok(framed.every((row) => row.fraction > .42 && row.fraction < .46))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('сборщик разрешает имена PNG относительно каталогов до и после', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gfx-spell-assemble-paths-'))
  try {
    const beforeDir = join(dir, '2d-before')
    const afterDir = join(dir, '2d-after')
    mkdirSync(beforeDir)
    mkdirSync(afterDir)
    for (const [folder, version] of [[beforeDir, 'before'], [afterDir, 'after']]) {
      const active = writeFrame(folder, 'impact-active.png', 8, 8, version === 'after' ? cross : square)
      const effectOff = writeFrame(folder, 'impact-off.png', 8, 8)
      writeFileSync(join(folder, 'evidence.json'), JSON.stringify({
        spells: [{ id: 'path-check', label: 'Проверка' }],
        evidence: ['2d', '3d'].map((renderer) => ({
          renderer, spellId: 'path-check', family: 'control', kind: 'burst',
          format: 'close', phase: 'impact', active, effectOff,
        })),
      }))
    }
    const manifest = assemble({
      renderer: '2d',
      before: [join(beforeDir, 'evidence.json')],
      after: [join(afterDir, 'evidence.json')],
      allowPartial: true,
    })
    assert.equal(manifest.evidence.length, 2)
    assert.equal(manifest.spells[0].label, 'Проверка')
    assert.deepEqual(manifest.evidence.map((row) => row.active), [
      resolve(beforeDir, 'impact-active.png'), resolve(afterDir, 'impact-active.png'),
    ])
    assert.ok(manifest.evidence.every((row) => existsSync(row.active) && existsSync(row.effectOff)))
    const newerDir = join(dir, 'new-after')
    mkdirSync(newerDir)
    const active = writeFrame(newerDir, 'new-active.png', 8, 8, ring)
    const effectOff = writeFrame(newerDir, 'new-off.png', 8, 8)
    const newer = join(newerDir, 'evidence.json')
    writeFileSync(newer, JSON.stringify({
      evidence: [{ ...manifest.evidence[1], active, effectOff }],
    }))
    const replay = {
      renderer: '2d', before: [join(beforeDir, 'evidence.json')],
      after: [join(afterDir, 'evidence.json'), newer], allowPartial: true,
    }
    assert.throws(() => assemble(replay), /Повторная строка/u)
    assert.equal(assemble({ ...replay, replace: true }).evidence[1].active, resolve(newerDir, active))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('представители семи способов показа сравниваются по типу канала', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gfx-spell-channel-groups-'))
  try {
    const roles = ['touch', 'blessing', 'curse', 'summon', 'travel', 'divination', 'focus']
    const active = writeFrame(dir, 'active.png', 8, 8, square)
    const effectOff = writeFrame(dir, 'off.png', 8, 8)
    const phases = ['windup', 'flight', 'impact', 'aftermath']
    const rows = roles.flatMap((type) => phases.map((phase) => ({
      renderer: '2d', spellId: 'spell-' + type, family: 'healing', kind: 'channel',
      format: 'close', phase, active, effectOff,
    })))
    const before = join(dir, 'before.json'), after = join(dir, 'after.json')
    const selection = join(dir, 'selection.json')
    writeFileSync(before, JSON.stringify({ evidence: rows }))
    writeFileSync(after, JSON.stringify({ evidence: rows }))
    const channelForms = Object.fromEntries(roles.map((role) => [role, 'spell-' + role]))
    writeFileSync(selection, JSON.stringify({ channelForms }))
    const options = {
      renderer: '2d', before: [before], after: [after], allowPartial: true,
      representatives: selection, group: 'channel',
    }
    assert.deepEqual(assemble({ ...options, allowPartial: false }).spells.map(({ family }) => family), roles)
    writeFileSync(after, JSON.stringify({ evidence: rows.filter(({ spellId }) => spellId !== 'spell-focus') }))
    assert.ok(assemble(options).evidence.every(
      ({ spellId, version }) => spellId !== 'spell-focus' || version === 'before',
    ))
    assert.throws(() => assemble({ ...options, allowPartial: false }), /отсутствует/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
