import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const source = await readFile(new URL('../src/DungeonMap.tsx', import.meta.url), 'utf8')

test('панель Волшебной стрелы показывает число дротиков, а не число уникальных целей', () => {
  assert.match(source, /\{projectileTargetIds\.length\}\/\{projectileCount\} \{assigningBeams \? 'лучей' : 'дротиков'\}/u)
  assert.match(source, /projectileKind \? \[\.\.\.new Set\(projectileTargetIds\)\]/u)
  assert.match(source, /removeProjectileTarget\(index\)/u)
})

test('кнопка и Enter за один шаг отправляют полный набор дротиков', () => {
  assert.match(source, /projectileTargetIds\.length === projectileCount/u)
  assert.match(source, /className="missile-assignment-confirm(?:\s[^"]*)?" disabled=\{!projectileCanCast\} onClick=\{castAssignedProjectiles\}/u)
  assert.match(source, /if \(projectileKind\) \{\s+void castAssignedProjectiles\(\)\s+return/u)
  assert.match(source, /await issueSpell\(\{ targetIds: spellTargetIds, \.\.\.assignments,/u)
  assert.match(source, /spellCommandInFlight\.current\) return false/u)
  assert.match(source, /const outcome = await submitAimedCommand\(spellCommandInFlight,[\s\S]+?\(\) => !projectileScope \|\| currentProjectileScope\.current === projectileScope\)\s+if \(outcome\?\.ok\) \{[\s\S]+?setProjectileTargetIds\(\[\]\)[\s\S]+?setCombatMode\('weapon'\)/u)
})

test('обе 3D-доски подтверждают один список назначений, отмена и смена заклинания очищают его', async () => {
  assert.match(source, /assigningBeams \? \{ beamTargetIds: projectileTargetIds \} : \{ missileTargetIds: projectileTargetIds \}/u)
  assert.match(source, /const clearPrepared = [\s\S]*?setProjectileTargetIds\(\[\]\)[\s\S]*?setCombatMode\('weapon'\)/u)
  assert.match(source, /JSON.stringify\(\[projectileTurnScope, selectedSpell\?\.id\]\)/u)
  assert.match(source, /setProjectileTargetIds\(current => current.length \? \[\] : current\) \}, \[projectileSelectionScope, selectedSpellCastLevel, projectileCount\]/u)
  assert.match(source, /onConfirmAiming=\{multiTargetSpell && \(projectileKind \? projectileCanCast .*\? confirmSpellTargetSelection/u)
  assert.match(source, /if \(multiTargetSpell && worldCanConfirm\) confirmSpellTargetSelection\(\)/u)
  const session = await readFile(new URL('../src/useGameSession.ts', import.meta.url), 'utf8')
  assert.match(session, /spell_id: spellId, \.\.\.spellTargetFields\(target\)/u)
})

test('обычная атака показывает одну карточку для наведённой и выбранной цели', () => {
  assert.match(source, /inspectedTarget\?\.id === pendingCommand\.targetId/u)
  assert.match(source, /pendingTarget && !inspectedPreparedAttack/u)
  assert.match(source, /inspectedPreparedAttack && <p className="attack-confirmation"/u)
})
