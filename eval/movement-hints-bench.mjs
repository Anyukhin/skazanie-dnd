/** Запуск из корня: node eval/movement-hints-bench.mjs */
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { compileClientModules } from '../test/kit/client-ts.mjs'

const { modules: [ui] } = await compileClientModules(['src/tactical-ui.ts'])
const { boardPositionKey, buildMovementPaths, movementCellReason, occupiedBoardPositions } = ui
const warmup = 3, samples = 9, passes = 15

function scenario(size, count) {
  const hero = { id: 'hero', x: 0, y: 0, hp: 10 }
  const players = [hero, { id: 'ally', x: 1, y: 1, hp: 10 }]
  const enemies = Array.from({ length: count }, (_, i) => ({ id: 'e' + i, x: 3 + i, y: 3, alive: true }))
  const actors = new Map([...players, ...enemies].map((actor) => [boardPositionKey(actor.x, actor.y), actor]))
  const cells = Array.from({ length: size * size }, (_, i) => {
    const x = i % size, y = Math.floor(i / size)
    const wall = i % 17 === 2 && !actors.has(boardPositionKey(x, y))
    return { x, y, revealed: true, type: wall ? 'wall' : 'floor' }
  })
  const state = { players, enemies, scene: { cells } }
  const paths = buildMovementPaths(state, hero)
  assert.ok(paths.size > 0)

  // Прежний цикл повторно строил ключ и искал маршрут внутри проверки доступности.
  const repeated = () => cells.map((cell) => {
    const actor = actors.get(boardPositionKey(cell.x, cell.y))
    const key = cell.x + ',' + cell.y
    const route = paths.get(key)
    const occupied = cell.type !== 'wall' && occupiedBoardPositions(state, hero.id).has(boardPositionKey(cell.x, cell.y))
    const checkedRoute = occupied || cell.type === 'wall' ? undefined : paths.get(boardPositionKey(cell.x, cell.y))
    return [actor, key, route, movementCellReason(cell, occupied, 30, checkedRoute)]
  })
  const shared = () => {
    const occupied = occupiedBoardPositions(state, hero.id)
    return cells.map((cell) => {
      const key = boardPositionKey(cell.x, cell.y)
      const actor = actors.get(key)
      const route = paths.get(key)
      return [actor, key, route, movementCellReason(cell, occupied.has(key), 30, route)]
    })
  }
  assert.deepEqual(shared(), repeated())
  return [repeated, shared]
}

function measure(run) {
  let checksum = 0
  const start = performance.now()
  for (let i = 0; i < passes; i++) {
    for (const [actor, key, route, reason] of run()) {
      checksum += (actor?.id.length ?? 0) + key.length + (route?.costFeet ?? 0) + (reason?.length ?? 0)
    }
  }
  const duration = (performance.now() - start) / passes
  assert.ok(Number.isFinite(checksum) && checksum > 0 && Number.isFinite(duration) && duration > 0)
  return duration
}

function summary(times) {
  times.sort((a, b) => a - b)
  const median = times[Math.floor(times.length / 2)]
  return { median, text: `${median.toFixed(3)} [${times[0].toFixed(3)}–${times.at(-1).toFixed(3)}]` }
}

console.log(`Node ${process.version}. Подсказки перемещения при готовых маршрутах, без рендера и поиска путей.`)
console.log(`Прогрев ×${warmup}, затем ${samples} чередующихся серий по ${passes} проходов. Медиана [мин–макс], мс за проход.`)
for (const [size, enemies] of [[12, 2], [24, 8], [48, 12], [80, 18]]) {
  const variants = scenario(size, enemies)
  const times = [[], []]
  for (let i = 0; i < warmup + samples; i++) {
    for (const index of i % 2 ? [1, 0] : [0, 1]) {
      const elapsed = measure(variants[index])
      if (i >= warmup) times[index].push(elapsed)
    }
  }
  const [before, after] = times.map(summary)
  const ratio = before.median / after.median
  assert.ok(Number.isFinite(ratio))
  console.log(`${size}×${size}, героев 2, врагов ${enemies}. Расчёт для каждой клетки ${before.text}, общий расчёт ${after.text}, ×${ratio.toFixed(2)}`)
}
