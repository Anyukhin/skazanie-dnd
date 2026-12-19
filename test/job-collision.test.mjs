import test from 'node:test'
import assert from 'node:assert/strict'
import { jobBlocked } from '../tools/open-world/job-collision.ts'

test('Палатка, костёр и ящик перекрывают отрезок, но оставляют четыре подхода к цели', () => {
  const site = { x: 1106, z: 321 }
  for (const [kind, stage, offset] of [
    ['bandits', 'active', -1.32],
    ['bandits', 'investigating', 1.04],
    ['cargo', 'investigating', -1.04],
  ]) {
    const jobs = [{ kind, stage, site }]
    const x = site.x + offset, z = site.z + offset
    assert.ok(jobBlocked(jobs, x, z))
    assert.ok(jobBlocked(jobs, site.x, site.z, x + offset, z + offset))
    assert.ok(!jobBlocked(jobs, site.x, site.z, x, z))
    assert.ok(jobBlocked(jobs, x, z, x + .2, z))
    assert.ok(!jobBlocked(jobs, x + .3, z, x + .2, z))
    for (const [u, v] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
      assert.ok(!jobBlocked(jobs, site.x, site.z, site.x + u, site.z + v))
    }
    for (const stage of ['offered', 'return', 'done']) {
      assert.ok(!jobBlocked([{ kind, stage, site }], x, z))
    }
  }
  assert.ok(!jobBlocked([{ kind: 'cargo', stage: 'active', site }], site.x - 1.04, site.z - 1.04))
})
