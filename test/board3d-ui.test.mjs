import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { Fragment, createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { createTacticalMap, setCell } from '../server/tactical-map.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
mkdirSync(join(root, 'tmp'), { recursive: true })
const buildDir = mkdtempSync(join(root, 'tmp', 'board3d-ui-'))
mkdirSync(join(buildDir, 'server'), { recursive: true })
copyFileSync(join(root, 'server', 'circular-area-geometry.mjs'), join(buildDir, 'server', 'circular-area-geometry.mjs'))
copyFileSync(join(root, 'server', 'actor-footprint.mjs'), join(buildDir, 'server', 'actor-footprint.mjs'))
copyFileSync(join(root, 'server', 'equipment-visuals.mjs'), join(buildDir, 'server', 'equipment-visuals.mjs'))
test.after(() => rmSync(buildDir, { recursive: true, force: true }))
const compiler = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
const sourcePath = fileURLToPath(new URL('../src/TacticalBoard3D.tsx', import.meta.url))
const frameSourcePath = fileURLToPath(new URL('../src/astohan-spell-frame.ts', import.meta.url))
const compiled = spawnSync(process.execPath, [
  compiler, '--ignoreConfig', '--target', 'ES2022', '--module', 'ESNext', '--moduleResolution', 'Bundler',
  '--lib', 'ES2022,DOM', '--strict', '--skipLibCheck', '--jsx', 'react-jsx', '--resolveJsonModule',
  '--esModuleInterop', '--noUncheckedSideEffectImports', 'false', '--rootDir', root, '--outDir', buildDir, sourcePath, frameSourcePath,
], { encoding: 'utf8' })
assert.equal(compiled.status, 0, compiled.stderr || compiled.stdout)

function emittedFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? emittedFiles(path) : [path]
  })
}

for (const path of emittedFiles(buildDir).filter((candidate) => candidate.endsWith('.js'))) {
  const source = readFileSync(path, 'utf8')
    .replace(/(from\s+["'])(\.{1,2}\/[^"']+\.json)(["'])/gu, '$1$2$3 with { type: "json" }')
    .replace(/(from\s+["'])(\.{1,2}\/[^"']+)(["'])/gu, (match, prefix, specifier, suffix) => (
      /\.(?:mjs|json)$/u.test(specifier) ? match : `${prefix}${specifier}.mjs${suffix}`
    ))
  const next = path.replace(/\.js$/u, '.mjs')
  writeFileSync(next, source)
  rmSync(path)
}

const {
  default: TacticalBoard3D, targetPreviewCells, moveRoute, queuedStartCell, nameplateShifts,
  poseForCue, shouldApplyHitPose, shouldContinueBoard3DAnimation, shouldCreateSpellEffect3D, spellFloorRenderInput, impactOriginForCue,
  suppressBoardCueVisuals, usesProjectedFigure,
} = await import(pathToFileURL(join(buildDir, 'src', 'TacticalBoard3D.mjs')).href)
const quality = await import(pathToFileURL(join(buildDir, 'src', 'board3d-quality.mjs')).href)
const { spellActorsForAnimationFrame } = await import(pathToFileURL(join(buildDir, 'src', 'astohan-spell-frame.mjs')).href)

test('профиль качества сохраняет событие и не повышает уже ограниченную детализацию', () => {
  const cue = Object.freeze({ id: 'committed-hit', kind: 'strike', actorId: 'hero', targetId: 'enemy', hit: true, amount: 8, durationMs: 800, detail: 'minimal' })
  for (const profile of ['low', 'balanced', 'high']) {
    assert.deepEqual(quality.cueForQuality(cue, profile), cue)
    assert.notEqual(quality.cueForQuality(cue, profile), cue)
  }
  const full = { ...cue, detail: 'full' }
  assert.equal(quality.cueForQuality(full, 'low').detail, 'minimal')
  assert.equal(full.detail, 'full')
  assert.equal(quality.board3DQuality('corrupt-setting'), 'balanced')
})

test('профили качества: обычное считает AO на половинном разрешении, экономное без постобработки и теней', () => {
  const { high, balanced, low } = quality.BOARD3D_QUALITY
  assert.deepEqual([high.ambientOcclusion, balanced.ambientOcclusion, low.ambientOcclusion], [true, true, false])
  assert.deepEqual([high.ambientOcclusionScale, balanced.ambientOcclusionScale], [1, .5])
  assert.deepEqual([high.tiltShift, balanced.tiltShift, low.tiltShift], [true, true, false])
  assert.deepEqual([high.bloom, balanced.bloom, low.bloom], [true, true, false])
  assert.equal(low.shadows, false)
})

test('профили качества: объёмный пол и трава ковром — выбор владельца, «Экономное» без них', () => {
  const { high, balanced, low } = quality.BOARD3D_QUALITY
  assert.deepEqual([high.floorRelief, balanced.floorRelief, low.floorRelief], ['strong', 'strong', null])
  assert.deepEqual([high.grassStyle, balanced.grassStyle, low.grassStyle], ['carpet', 'carpet', 'tufts'])
  const source = readFileSync(new URL('../src/TacticalBoard3D.tsx', import.meta.url), 'utf8')
  assert.ok(source.includes('floorRelief: profile.floorRelief, grassStyle: profile.grassStyle'), 'доска берёт пол и траву из профиля')
  assert.ok(source.includes('${profile.floorRelief}:${profile.grassStyle}'), 'смена профиля пересобирает пол')
})

function mapForUi(width = 20, height = 20) {
  const map = createTacticalMap({ width, height, locationId: 'board3d-ui', seed: 'board3d-ui' })
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    setCell(map, x, y, { passable: true, revealed: true, material: 'stone' })
  }
  setCell(map, width - 1, height - 1, { passable: true, revealed: false })
  return map
}

function cell(x, y, patch = {}) {
  return { x, y, className: '', interactive: false, ...patch }
}

function renderBoard(cells, animationActors = []) {
  return renderToStaticMarkup(h(TacticalBoard3D, {
    map: mapForUi(), campaignId: 'board3d-ui', columns: 20, rows: 20, irregular: false,
    ariaLabel: 'Поле боя 3D', themeKey: 'map-theme-interior', artUrl: null,
    cells, overlayCells: [], effectRenderers: [], battleLog: [], visualBatch: null,
    animationActors, animationsEnabled: false, conditions: {}, onUnavailable: () => {}, onRetry: () => {},
  }))
}

test('3D-прицел выбирает только временные клетки области', () => {
  const cells = targetPreviewCells([
    { x: 1, y: 2, className: 'blast-area spell-preview-cell' },
    { x: 2, y: 2, className: 'blast-area' },
    { x: 3, y: 2, className: 'spell-preview-cell' },
  ])
  assert.deepEqual(cells.map(({ x, y }) => `${x},${y}`), ['1,2'])
})

test('3D-подписи расходятся, сохраняя приоритет цели и оставаясь в кадре', () => {
  const neighbour = { left: 35, right: 90, top: 11, bottom: 28, priority: 0 }
  const selected = { left: 20, right: 80, top: 8, bottom: 25, priority: 2 }
  const separate = { left: 100, right: 160, top: 8, bottom: 25, priority: 1 }
  assert.deepEqual(nameplateShifts([neighbour, selected, separate], 80), [17, 0, 0])

  const nearBottom = { ...selected, top: 60, bottom: 77 }
  assert.deepEqual(nameplateShifts([{ ...neighbour, top: 61, bottom: 78 }, nearBottom], 80), [-21, 0])
})

test('SSR не создаёт DOM-обёртки для пустых клеток и сохраняет полезные слои', () => {
  const emptyCells = Array.from({ length: 400 }, (_, index) => {
    const x = index % 20, y = Math.floor(index / 20)
    const children = index % 3 === 0
      ? null
      : index % 3 === 1
        ? false
        : h(Fragment, null, h(Fragment, null, null, false, ''))
    return cell(x, y, { interactive: true, ariaLabel: `Пустая клетка ${x},${y}`, children })
  })
  const actor = cell(1, 1, {
    className: 'occupied-by-hero',
    children: h('button', { type: 'button', className: 'map-token hero-token', 'aria-label': 'Искра' }, 'Искра'),
  })
  const footprint = cell(2, 1, {
    children: h(Fragment, null, h(Fragment, null, h('span', { className: 'cell-footprint', 'aria-hidden': 'true' }))),
  })
  const feedback = cell(3, 1, {
    children: h(Fragment, null, h('span', { className: 'map-feedback hit' }, 'Попадание')),
  })
  const loot = cell(4, 1, {
    children: h('span', { className: 'loot-cell-mark kind-cache' }, h('button', {
      type: 'button', className: 'loot-pin', 'aria-label': 'Сундук: 1 предмет', title: 'Сундук: 1 предмет',
    }, h('i', null, '1'))),
    hotspot: h(Fragment, null,
      h('span', { role: 'button', tabIndex: 0, className: 'scene-object-hotspot', 'aria-label': 'Сундук' }),
      h('div', { className: 'scene-object-menu', role: 'group', 'aria-label': 'Действия: Сундук' },
        h('button', { type: 'button', className: 'scene-object-menu-action' }, 'Открыть')),
    ),
  })
  const hidden = cell(19, 19, {
    children: h('button', { type: 'button', className: 'map-token hero-token', 'aria-label': 'Скрытый герой' }, 'Скрытый герой'),
  })
  const markup = renderBoard([...emptyCells, actor, footprint, feedback, loot, hidden])

  assert.equal((markup.match(/class="board3d-cell\b/gu) ?? []).length, 4)
  assert.equal((markup.match(/data-board3d-cell=/gu) ?? []).length, 4)
  assert.match(markup, /Искра/u)
  assert.match(markup, /aria-label="Искра"/u)
  assert.match(markup, /cell-footprint/u)
  assert.match(markup, /Попадание/u)
  assert.match(markup, /scene-object-menu/u)
  assert.match(markup, /scene-object-hotspot/u)
  assert.match(markup, /aria-label="Сундук"/u)
  assert.match(markup, /loot-pin/u)
  assert.match(markup, /aria-label="Сундук: 1 предмет"/u)
  assert.doesNotMatch(markup, /Скрытый герой/u)
})

test('в партии выбор фигурки исключает героев, в том числе при старом локальном выборе', () => {
  const hero = { id: 'hero', kind: 'hero', label: 'Рыцарь', x: 1, y: 1 }
  assert.doesNotMatch(renderBoard([], [hero]), /Модель фигурки/u)
  const markup = renderBoard([], [hero, { id: 'enemy', kind: 'enemy', label: 'Страж', x: 2, y: 1 }])
  const menu = markup.match(/<select aria-label="Участник для выбора фигурки"[^]*?<\/select>/u)?.[0]
  assert.match(menu, /Страж/u)
  assert.doesNotMatch(menu, /Рыцарь/u)
})

test('SSR скрывает FPS по умолчанию и уважает сохранённую настройку', () => {
  const previousStorage = globalThis.localStorage
  try {
    delete globalThis.localStorage
    const off = renderBoard([], [{ id: 'enemy', kind: 'enemy', label: 'Страж', x: 1, y: 1 }])
    assert.match(off, />Показать частоту кадров<\/button>/u)
    assert.match(off, /<details class="board3d-view"><summary class="game-action is-compact">Вид<\/summary>[^]*?<details class="board3d-models">[^]*?Модель фигурки[^]*?<\/details>[^]*?Перезагрузить 3D-карту[^]*?<\/details>/u)
    assert.doesNotMatch(off, /2D|запасной режим/u)
    assert.doesNotMatch(off, /Повернуть камеру|Приблизить карту|Отдалить карту|>Вся карта</u)
    assert.match(off, /aria-label="Показывать FPS"/u)
    assert.match(off, /aria-pressed="false"/u)
    assert.doesNotMatch(off, /Частота кадров/u)

    globalThis.localStorage = {
      getItem: (key) => key === 'skazanie-3d-fps' ? 'true' : null,
      setItem: () => {},
    }
    const on = renderBoard([])
    assert.match(on, /aria-label="Показывать FPS"/u)
    assert.match(on, /aria-pressed="true"/u)
    assert.match(on, /aria-label="Частота кадров"/u)
    assert.match(on, /aria-live="off"/u)
    assert.match(on, /— FPS/u)
  } finally {
    if (previousStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previousStorage
  }
})

test('SSR показывает переключатель фона 3D с безопасным вариантом по умолчанию', () => {
  const previousStorage = globalThis.localStorage
  try {
    globalThis.localStorage = {
      getItem: (key) => key === 'skazanie-3d-backdrop' ? 'неизвестный-режим' : null,
      setItem: () => {},
    }
    const markup = renderBoard([])
    assert.match(markup, /aria-label="Фон 3D"/u)
    assert.match(markup, /value="landscape"/u)
    assert.match(markup, />Пейзаж</u)
    assert.match(markup, />Атлас</u)
    assert.match(markup, />Классический</u)
  } finally {
    if (previousStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previousStorage
  }
})

test('маршрут шага не дублирует конечную клетку и начинается со старта', () => {
  // Сервер кладёт конечную клетку последней в path, стартовую — нет.
  assert.deepEqual(moveRoute({ from: { x: 1, y: 1 }, to: { x: 3, y: 1 }, path: [{ x: 2, y: 1 }, { x: 3, y: 1 }] }),
    [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }])
  // Старые записи без пути: прямой отрезок без пустого хвоста.
  assert.deepEqual(moveRoute({ from: { x: 1, y: 1 }, to: { x: 2, y: 1 }, path: [{ x: 2, y: 1 }] }),
    [{ x: 1, y: 1 }, { x: 2, y: 1 }])
  // Путь, начатый со стартовой клетки, и путь без конечной не ломают маршрут.
  assert.deepEqual(moveRoute({ from: { x: 0, y: 0 }, to: { x: 0, y: 2 }, path: [{ x: 0, y: 0 }, { x: 0, y: 1 }] }),
    [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 2 }])
})

test('фигурка с ходом в очереди ждёт на старте, а не в конечной клетке снимка', () => {
  const strike = { id: 's', kind: 'strike', actorId: 'goblin-1', targetId: 'hero', hit: true, amount: 3, durationMs: 400 }
  const move = { id: 'm', kind: 'move', actorId: 'goblin-2', from: { x: 4, y: 4 }, to: { x: 6, y: 4 }, path: [{ x: 5, y: 4 }, { x: 6, y: 4 }], durationMs: 300 }
  const later = { id: 'm2', kind: 'move', actorId: 'goblin-2', from: { x: 6, y: 4 }, to: { x: 7, y: 4 }, path: [{ x: 7, y: 4 }], durationMs: 300 }
  const blink = { id: 't', kind: 'channel', channelType: 'teleport', actorId: 'mage', from: { x: 1, y: 1 }, position: { x: 8, y: 8 }, spellId: 'misty-step', school: 'conjuration', durationMs: 500 }
  assert.deepEqual(queuedStartCell('goblin-2', [strike, move, later]), { x: 4, y: 4 })
  assert.deepEqual(queuedStartCell('mage', [undefined, blink]), { x: 1, y: 1 })
  assert.equal(queuedStartCell('goblin-1', [strike, move]), null)
  assert.equal(queuedStartCell('hero', []), null)
})

test('предпросмотр хода в 3D: итог у цели и метка атаки, без номеров на клетках', () => {
  const markup = renderToStaticMarkup(h(TacticalBoard3D, {
    map: mapForUi(), campaignId: 'board3d-ui', columns: 20, rows: 20, irregular: false,
    ariaLabel: 'Поле боя 3D', themeKey: 'map-theme-interior', artUrl: null,
    cells: [], overlayCells: [], effectRenderers: [], battleLog: [], visualBatch: null,
    animationActors: [], animationsEnabled: false, conditions: {}, onUnavailable: () => {},
    movePreview: {
      start: { x: 2, y: 2 },
      path: [{ x: 3, y: 2 }, { x: 4, y: 2, difficult: true }],
      reach: ['3,2', '4,2'],
      risk: { x: 2.5, y: 2 },
      label: { main: '15 фт', sub: 'останется 15 фт', note: 'трудная местность +5 фт', risk: 'атака по возможности' },
    },
  }))
  assert.match(markup, /class="move-preview-label"/u)
  assert.match(markup, /15 фт/u)
  assert.match(markup, /трудная местность \+5 фт/u)
  assert.match(markup, /class="move-risk-mark"/u)
  assert.doesNotMatch(markup, /route-step-badge/u)
})

test('промах читается уклонением: цель шагает вбок от линии удара и возвращается, перехват щитом — нет', () => {
  const source = readFileSync(sourcePath, 'utf8')
  const dodge = source.slice(source.indexOf('Промах читается уклонением'), source.indexOf('Промах читается уклонением') + 1800)
  assert.match(dodge, /cue\.kind === 'strike' && result === 'miss'/u)
  assert.match(dodge, /applyReaction\(targetView, combatDodgeReaction\(sourceCenter, targetCenter, progress, contact, side\)\)/u)
  assert.match(dodge, /!reduced/u, 'уменьшенное движение уклонения не показывает')
})

test('Страж веры в демонстрации появляется и без проекции, в партии не перекрывает уже поставленного', () => {
  const cast = { kind: 'burst', spellId: 'guardian-of-faith', center: { x: 7, y: 3 } }
  const projection = { kind: 'area', spellId: cast.spellId, center: { ...cast.center } }
  assert.equal(usesProjectedFigure(cast, undefined), false)
  assert.equal(usesProjectedFigure(cast, [projection]), true)
  assert.equal(usesProjectedFigure(cast, [{ ...projection, center: { x: 8, y: 3 } }]), false)
  assert.equal(usesProjectedFigure(cast, [{ ...projection, spellId: 'daylight' }]), false)
})

test('уменьшенное движение сохраняет 3D-эффект, а состояние применяется своей cue', () => {
  assert.equal(shouldCreateSpellEffect3D(true, true, false), false, 'прочие действия без движения не получают анимацию')
  assert.equal(shouldCreateSpellEffect3D(true, true, false, true), true, 'для заклинания остаётся статичный объём')
  assert.equal(shouldCreateSpellEffect3D(true, true, true, true), false, 'постоянная фигура не дублируется и без движения')
  assert.equal(shouldCreateSpellEffect3D(false, true, false, true), false, 'выключенная очередь не рисует и заклинание')
  assert.equal(shouldCreateSpellEffect3D(false, true, false), false, 'выключенная очередь не создаёт эффект')
  assert.equal(spellFloorRenderInput({ id: 'reduced', kind: 'channel', actorId: 'caster', targetId: 'target', spellId: 'jump', school: 'transmutation', channelType: 'cast', durationMs: 500 }, .4, [], true, false).signature, true)
  assert.equal(spellFloorRenderInput({ id: 'native', kind: 'channel', actorId: 'caster', targetId: 'target', spellId: 'jump', school: 'transmutation', channelType: 'cast', durationMs: 500 }, .4, [], false, true).signature, false)
  assert.equal(shouldCreateSpellEffect3D(true, false, true), false, 'проецируемая фигура не дублирует эффект')
  assert.equal(poseForCue({ kind: 'condition', targetId: 'goblin', condition: 'prone' }), 'prone')
  assert.equal(poseForCue({ kind: 'condition', targetId: 'goblin', condition: 'surrendered' }), 'surrendered')
  assert.equal(poseForCue({ kind: 'condition', targetId: 'goblin', condition: 'fled' }), 'fled')
  assert.equal(shouldApplyHitPose('idle'), true)
  assert.equal(shouldApplyHitPose('prone'), false)
  assert.equal(shouldApplyHitPose('unconscious'), false)
  assert.equal(impactOriginForCue({ kind: 'impact', targetId: 'target', sourceActorId: 'caster', amount: 4, tone: 'damage' }, mapForUi(), { id: 'caster', x: 2, y: 2, label: 'Caster', kind: 'hero' }, true), undefined)
  assert.deepEqual(impactOriginForCue({ kind: 'impact', targetId: 'target', sourceActorId: 'caster', from: { x: 2, y: 2 }, amount: 4, tone: 'damage' }, mapForUi(), undefined, false), { x: 2.5, y: 2.5 })
})

test('простой 3D-стол засыпает и просыпается только для реальной работы', () => {
  const idle = { fpsEnabled: false, active: false, pending: 0, cameraGoal: false, shakeUntil: 0, now: 10, labBenchmark: false }
  assert.equal(shouldContinueBoard3DAnimation(idle), false)
  assert.equal(shouldContinueBoard3DAnimation({ ...idle, active: true }), true)
  assert.equal(shouldContinueBoard3DAnimation({ ...idle, pending: 1 }), true)
  assert.equal(shouldContinueBoard3DAnimation({ ...idle, fpsEnabled: true }), true)
})

test('2D-метка использует центр нарисованной фигуры и пропадает в промежутке телепорта', () => {
  const mover = { id: 'mover', x: 7, y: 2 }
  const observer = { id: 'observer', x: 1, y: 3 }
  const center = { x: 2.75, y: 2.5 }
  assert.deepEqual(
    spellActorsForAnimationFrame([mover, observer], ['mover'], new Map([['mover', center]])),
    [{ ...mover, displayCenter: center }, observer],
  )
  assert.deepEqual(spellActorsForAnimationFrame([mover, observer], ['mover'], new Map()), [observer])
  assert.deepEqual(spellActorsForAnimationFrame([mover, observer], [], new Map()), [mover, observer])
})

test('выключение посреди такта очищает визуальный слой один раз и не подавляет следующий такт', () => {
  const current = {}
  const restore = []
  const clear = () => restore.push('cleared')
  assert.equal(suppressBoardCueVisuals(current, true, clear), false)
  assert.equal(suppressBoardCueVisuals(current, false, clear), true)
  assert.equal(suppressBoardCueVisuals(current, false, clear), true)
  assert.equal(suppressBoardCueVisuals(current, true, clear), true)
  assert.deepEqual(restore, ['cleared'])
  assert.equal(suppressBoardCueVisuals({}, true, clear), false)
})
