import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { latestRoomVersion, mergeTacticalCommandState } from '../../src/game-session-state.mjs'

// Те же обработчики витрины работают с отложенным ответом в UI-тестах
// и с настоящим Rust HTTP в контракте. Перерисовка читает новые котировки.
const session = readFileSync(new URL('../../src/useGameSession.ts', import.meta.url), 'utf8')
const buildDir = mkdtempSync(join(tmpdir(), 'skazanie-merchant-session-'))
test.after(() => rmSync(buildDir, { recursive: true, force: true }))
const fragment = join(buildDir, 'callbacks.ts')
const recovery = join(buildDir, 'recovery.ts')
copyFileSync(new URL('../../src/merchant-command-recovery.ts', import.meta.url), recovery)
writeFileSync(fragment, session.slice(
  session.indexOf('  const loadMerchant = useCallback'),
  session.indexOf('  const executeMerchantLifecycleCommand = useCallback'),
))
const compiled = spawnSync(process.execPath, [
  fileURLToPath(new URL('../../node_modules/typescript/bin/tsc', import.meta.url)),
  '--ignoreConfig', '--noCheck', '--target', 'ES2022', '--module', 'ESNext', '--outDir', buildDir, fragment, recovery,
], { encoding: 'utf8' })
assert.equal(compiled.status, 0, compiled.stderr || compiled.stdout)
const callbacks = readFileSync(join(buildDir, 'callbacks.js'), 'utf8')
renameSync(join(buildDir, 'recovery.js'), join(buildDir, 'recovery.mjs'))
const merchantRecovery = await import(pathToFileURL(join(buildDir, 'recovery.mjs')).href)

export function memoryStorage() {
  const entries = new Map()
  return {
    entries,
    get length() { return entries.size },
    key: (index) => [...entries.keys()][index] ?? null,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: (key) => entries.delete(key),
  }
}

export function merchantSession({
  accountId = 'account-a',
  campaign = 'OLD',
  window = {
    localStorage: memoryStorage(), sessionStorage: memoryStorage(), crypto: globalThis.crypto,
    navigator: { locks: { request: async (_key, callback) => callback() } },
  },
  transportFetch,
} = {}) {
  let respond
  let started
  const response = new Promise((resolve) => { respond = resolve })
  const sent = new Promise((resolve) => { started = resolve })
  const writes = []
  const context = {
    window, accountId, accountScopeRef: { current: accountId },
    useCallback: (callback) => callback,
    stateRef: { current: { sessionCode: campaign, players: [], messages: [] } },
    merchantEpoch: { current: 0 },
    merchantBusyRef: { current: false },
    merchantView: { merchant: { id: 'shop' }, actor_id: 'hero', expected_state_version: 1 },
    roomVersion: { current: 1 },
    transportFetch: transportFetch ?? (() => { started(); return response }),
    latestRoomVersion, mergeTacticalCommandState, ...merchantRecovery,
    commandId: () => globalThis.crypto.randomUUID(),
    responseCommandError: async (res, result) => Object.assign(new Error(result?.error || 'Отказ'), { status: res.status, code: result?.code }),
    setMerchantView(value) { context.merchantView = value; writes.push(['setMerchantView', value]) },
    applyRemote(value) { context.stateRef.current = value; writes.push(['applyRemote', value]) },
    ...Object.fromEntries(['setMerchantBusy', 'setMerchantError', 'setMerchantNarration']
      .map((name) => [name, (value) => writes.push([name, value])])),
  }
  const factory = new Function(...Object.keys(context), `${callbacks}
    return { loadMerchant, executeMerchantCommand, buyFromMerchant, sellToMerchant, barterWithMerchant,
      appraiseWithMerchant, purchaseMerchantService, bargainWithMerchant }`)
  const render = () => factory(...Object.values(context))
  return { context, render, hook: render(), sent, writes, respond }
}
