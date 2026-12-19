import assert from 'node:assert/strict'
import { patrol, patrolStep } from '../../tools/open-world/resident-patrol.ts'
import { expectStatus, sendCommand } from './http.mjs'

// Координаты каталога уже в атласе. Выбираем место подхода по тем же
// часам, что прогулка, а путь героя проверяет обычная команда сервера.
export async function approachPatrol(client, code, actor, resident, key) {
  if (resident.route.length < 2) return
  const { x, z } = expectStatus(await client.get('/api/rooms/' + code)).state.mechanics.positions[actor].world
  const response = await client.request('/api/health', { method: 'HEAD' })
  expectStatus(response)
  const now = Number(response.headers.get('x-server-time-ms'))
  assert.ok(Number.isSafeInteger(now) && now > 0)
  const model = { route: resident.route.map(({ x, z }, i) => [x, z, resident.pause_ms[i] / 1000, 0]) }
  const building = { id: resident.building_id, x: 0, z: 0, yaw: 0 }
  patrolStep(model, patrol(building, model, Number(resident.id.split('-').at(-1))), now)
  if (Math.hypot(model.x - x, model.z - z) < 0.5) return
  expectStatus(await sendCommand(client, code, 'approach-' + key, {
    command_type: 'MoveActor', actor_id: actor,
    world_walk: { version: 1, path: [{ x: model.x, z: model.z }] },
  }))
}
