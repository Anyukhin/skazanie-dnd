import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

// Находки плейтеста «Вечер вдвоём» 2026-12-05 (docs/known-limitations.md).
const map = readFileSync(new URL('../src/DungeonMap.tsx', import.meta.url), 'utf8')
const inventory = readFileSync(new URL('../src/InventoryViews.tsx', import.meta.url), 'utf8')

function body(source, start, end) {
  const from = source.indexOf(start)
  assert.ok(from >= 0, `не найдено начало: ${start}`)
  const to = source.indexOf(end, from + start.length)
  assert.ok(to > from, `не найден конец: ${end}`)
  return source.slice(from, to)
}

test('второй щелчок по той же цели подтверждает заклинание и приём, как удар', () => {
  // Плашка цели пишет «Щёлкните по цели ещё раз…» и для заклинания, а
  // второй щелчок молча ничего не делал.
  assert.match(map, /const attackConfirmation = 'Щёлкните по цели ещё раз/u)
  const cast = body(map, 'const castAtTarget = (targetId: string) => {', 'const castAtCell')
  assert.match(cast, /pendingCommand\?\.kind === 'spell-target' && pendingCommand\.targetId === targetId\) void confirmPreparedCommand\(\)/u)
  assert.ok(cast.indexOf('confirmPreparedCommand') < cast.indexOf("setPendingCommand({ kind: 'spell-target'"), 'подтверждение проверяется до повторного наведения')
  const action = body(map, 'const useActionAtTarget = (targetId: string) => {', 'const selectCombatAction')
  assert.match(action, /pendingCommand\?\.kind === 'action-target' && pendingCommand\.targetId === targetId\) void confirmPreparedCommand\(\)/u)
  // Подтверждение умеет исполнять оба вида подготовленной команды.
  const confirm = body(map, 'const confirmPreparedCommand = async', 'return outcome')
  assert.match(confirm, /pendingCommand\.kind === 'spell-target' && selectedSpell/u)
  assert.match(confirm, /pendingCommand\.kind === 'action-target' && selectedCombatAction/u)
})

test('окно разговора называет открытую проверку причиной блокировки и ведёт к ней', () => {
  assert.match(map, /const dossierProposalPending = Boolean\(state\.pendingCheck \|\| state\.pendingAction\)/u)
  assert.match(map, /dossierProposalPending \? 'Сначала ответьте на проверку ведущего' : 'Собеседник сейчас недоступен'/u)
  const notice = body(map, '{dossierProposalPending && !combatActive && <p className="npc-dialog-pending-check"', '</p>}')
  assert.match(notice, /onClick=\{\(\) => setNpcDossier\(null\)\}>К проверке</u)
})

test('незученный заговор в развитии героя предлагает «Изучить», а не «Изучен»', () => {
  assert.match(inventory, /\{spell\.level === 0 \? \(known \? 'Изучен' : 'Изучить'\) : spellRules\.mode === 'spellbook'/u)
  assert.doesNotMatch(inventory, /\{spell\.level === 0 \? 'Изучен' : 'Выбрать'\}/u)
})

test('линия «от себя» идёт к врагу под любым углом и наводится по нему', async () => {
  // Вечер вдвоём 2026-12-05: «Молния», наведённая по врагу наискосок, ушла по
  // ближайшей диагонали мимо него. Теперь линия свободная, как в BG3 и по
  // правилам 5e: щелчок задаёт направление, клетка врага в линии.
  const { compileClientModules } = await import('./kit/client-ts.mjs')
  const { modules: [geometry] } = await compileClientModules(['src/area-geometry.ts'])
  assert.equal(geometry.onEightWayRay, undefined, 'заплатка восьми лучей убрана')
  const origin = { x: 61, y: 30 }
  for (let x = 41; x <= 81; x += 1) {
    for (let y = 10; y <= 50; y += 1) {
      if (x === origin.x && y === origin.y) continue
      const point = { x, y }
      const cells = geometry.areaCells({ shape: 'line', origin, target: point, originMode: 'self', sizeFeet: 100, cellFeet: 5, bounds: { minX: 0, minY: 0, maxX: 99, maxY: 99 } })
      assert.ok(cells.some((cell) => cell.x === x && cell.y === y), `клетка ${x},${y} в линии к ней`)
    }
  }
  const evening = geometry.areaCells({ shape: 'line', origin, target: { x: 58, y: 35 }, originMode: 'self', sizeFeet: 100, cellFeet: 5 })
  assert.ok(evening.some((cell) => cell.x === 58 && cell.y === 35), 'случай вечера: (61,30) → (58,35)')
  assert.doesNotMatch(map, /selfLineMissesEnemy|onEightWayRay|SELF_LINE_OFF_RAY_REASON/u)
})
