import assert from 'node:assert/strict'
import test from 'node:test'
import { Group, PerspectiveCamera, Vector3 } from 'three'

import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [preview] } = await compileClientModules(['src/astohan-equipment-preview-camera.ts'])

test('смена loadout обновляет плоскости камеры и сохраняет orbit', () => {
  const camera = new PerspectiveCamera(28, 1.2, 0.1, 20)
  camera.position.set(1.4, 1.1, 2.8)
  const target = new Vector3(.2, .72, -.1)
  const beforePosition = camera.position.clone()
  const beforeTarget = target.clone()
  const calls = { saveState: 0, update: 0 }
  const controls = {
    target,
    saveState: () => { calls.saveState += 1 },
    update: () => { calls.update += 1 },
  }

  preview.fitPreviewCamera(
    camera,
    controls,
    new Vector3(0, .7, 0),
    new Vector3(1.1, 1.9, .8),
    1.4,
    { preserveView: true },
  )

  assert.deepEqual(camera.position.toArray(), beforePosition.toArray(), 'положение камеры сохраняется')
  assert.deepEqual(target.toArray(), beforeTarget.toArray(), 'цель OrbitControls сохраняется')
  assert.equal(calls.saveState, 0, 'setAppearance не записывает новый reset-state')
  assert.equal(calls.update, 0, 'setAppearance не двигает OrbitControls')
  assert.equal(camera.near, .05)
  assert.ok(camera.far >= 20)
})

test('первичная подгонка сохраняет прежний reset-путь', () => {
  const camera = new PerspectiveCamera(28, 1, 0.1, 20)
  const target = new Vector3()
  const controls = {
    target,
    saveState: () => { controls.saved = true },
    update: () => { controls.updated = true },
    saved: false,
    updated: false,
  }
  preview.fitPreviewCamera(camera, controls, new Vector3(0, .7, 0), new Vector3(.8, 1.5, .8), 1.4)
  assert.equal(controls.saved, true)
  assert.equal(controls.updated, true)
  assert.notDeepEqual(camera.position.toArray(), [0, 0, 0])
  assert.deepEqual(target.toArray(), [0, .7, 0])
})

test('смена выбранной фигуры сохраняет renderer и controls, меняя только узел модели', () => {
  const actor = new Group()
  const previousRenderer = { id: 'renderer' }
  const previousControls = { id: 'controls' }
  let disposed = 0
  const oldModel = new Group()
  oldModel.dispose = () => { disposed += 1 }
  const nextModel = new Group()
  const runtime = { actor, model: oldModel, renderer: previousRenderer, controls: previousControls }
  actor.add(oldModel)

  preview.replacePreviewModel(runtime, nextModel)

  assert.equal(runtime.renderer, previousRenderer, 'WebGLRenderer не пересоздаётся')
  assert.equal(runtime.controls, previousControls, 'OrbitControls не пересоздаются')
  assert.equal(runtime.model, nextModel)
  assert.equal(disposed, 1, 'старая фигура освобождается')
  assert.equal(actor.children.includes(oldModel), false)
  assert.equal(actor.children.includes(nextModel), true)
})

test('быстрая смена фигуры A→B→A оставляет один узел и освобождает обе старые модели', () => {
  const actor = new Group()
  const renderer = { id: 'renderer' }
  const controls = { id: 'controls' }
  const disposed = []
  const make = (id) => {
    const model = new Group()
    model.userData.identity = id
    model.dispose = () => disposed.push(id)
    return model
  }
  const runtime = { actor, model: make('A-0'), renderer, controls }
  actor.add(runtime.model)

  preview.replacePreviewModel(runtime, make('B'))
  preview.replacePreviewModel(runtime, make('A-1'))

  assert.deepEqual(disposed, ['A-0', 'B'])
  assert.equal(actor.children.length, 1)
  assert.equal(actor.children[0].userData.identity, 'A-1')
  assert.equal(runtime.renderer, renderer)
  assert.equal(runtime.controls, controls)
})
