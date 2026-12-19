import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Quaternion, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [renderer] } = await compileClientModules(['src/dice-renderer.ts'])

test('каждая грань игровой модели после остановки смотрит к игроку и сохраняет верх цифры', async () => {
  for (const name of ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd00', 'd0']) {
    const data = await readFile(new URL('../public/assets/models/dice/' + name + '.glb', import.meta.url))
    const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(data).buffer, '')
    const faces = renderer.faceRotations(scene, name)
    const count = Number(name.slice(1)) || 10
    assert.equal(faces.size, count, name)
    for (let i = 0; i < count; i++) {
      const n = name === 'd00' ? i * 10 : name === 'd0' ? i : i + 1
      const marker = scene.getObjectByName('Face_' + n)
      const facing = marker.getWorldQuaternion(new Quaternion()).premultiply(faces.get(n))
      assert.ok(new Vector3(0, 0, 1).applyQuaternion(facing).z > .75, name + ' ' + n)
      assert.ok(new Vector3(0, 1, 0).applyQuaternion(facing).y > .9, name + ' ' + n)
    }
  }
})

test('на процентных костях 00 + 0 означает сотню, у каждого другого результата своя пара', () => {
  for (let value = 1; value <= 100; value++) {
    const [tens, units] = renderer.percentileFaces(value)
    assert.equal(tens % 10, 0)
    assert.ok(units >= 0 && units < 10)
    assert.equal(tens + units, value % 100)
  }
})
