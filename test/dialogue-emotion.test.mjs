import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Group, Mesh } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ createExpression, inferTone }, { kingSpeech }] } = await compileClientModules([
  'src/dialogue-emotion.ts', 'src/astohan-performance.ts',
])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url)))

test('отношение собеседника имеет приоритет, реплика героя не подменяет реакцию', () => {
  assert.equal(inferTone('Добро пожаловать!', '', 'hostile'), 'angry')
  assert.equal(inferTone('Спасибо.', '', 'guarded'), 'wary')
  assert.equal(inferTone('Кто тебя послал?', '', 'friendly'), 'warm')
  assert.equal(inferTone('Продолжай.', '', 'trusted'), 'warm')
  assert.equal(inferTone('Спасибо.', '', 'sad'), 'sad')
  assert.equal(inferTone('Молчу.', 'Отдавай кошелёк!'), 'wary')
  assert.equal(inferTone('Вот она.', 'Где эта злая собака?'), 'neutral')
})

test('настроение следует словам говорящего, а не цитате, знаку или части слова', () => {
  assert.equal(inferTone('Мне очень жаль. Я не успел.'), 'sad')
  assert.equal(inferTone('Довольно! Убирайся отсюда!'), 'angry')
  assert.equal(inferTone('Я тебе не доверяю.'), 'wary')
  assert.equal(inferTone('Рада тебя видеть!'), 'warm')
  for (const text of ['Я не зол.', 'Он сказал: «Убирайся!»', 'Не убирайся пока.', 'По приказу стражи!', 'Здесь продают золото.', 'Не рад я этой вести.', 'А где Марта?', '']) {
    assert.equal(inferTone(text), 'neutral', text)
  }
})

test('позы и морфы смешиваются поверх микшера, без накопления и без мигания при ограниченном движении', () => {
  const root = new Group(), head = new Group(), face = new Mesh()
  head.name = 'head'
  face.morphTargetDictionary = { mouthSmileLeft: 0, browDownRight: 1, jawOpen: 2, eyeBlinkLeft: 3 }
  face.morphTargetInfluences = [.06, 0, 0, 0]
  root.add(head, face)
  const mood = createExpression(root)
  const original = head.quaternion.clone()
  mood.update(.1, 'warm', true)
  const smile = face.morphTargetInfluences[0]
  assert.ok(smile > .06 && smile < .68)
  assert.ok(face.morphTargetInfluences[2] > 0)
  mood.update(.01, 'angry')
  assert.ok(face.morphTargetInfluences[0] < smile && face.morphTargetInfluences[0] > .06)
  mood.update(.1, 'angry', true, true)
  const posed = head.quaternion.clone()
  assert.ok(posed.angleTo(original) > .02)
  for (let i=0;i<100;i++) mood.update(.1, 'angry', true, true)
  assert.deepEqual(head.quaternion.toArray(), posed.toArray())
  assert.equal(face.morphTargetInfluences[2], 0)
  assert.equal(face.morphTargetInfluences[3], 0)
  assert.ok(face.morphTargetInfluences[1] > .5)
  mood.dispose()
  assert.deepEqual(head.quaternion.toArray(), original.toArray())
  assert.deepEqual(face.morphTargetInfluences, [.06, 0, 0, 0])
})

test('мужские и женские лица Quaternius меняют брови, глаза и рот только в копии портрета', async t => {
  const self = globalThis.self, bitmap = globalThis.createImageBitmap
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({width: 4, height: 4, close() {}})
  t.after(() => {
    if (self === undefined) delete globalThis.self
    else globalThis.self = self
    if (bitmap === undefined) delete globalThis.createImageBitmap
    else globalThis.createImageBitmap = bitmap
  })
  for (const key of ['hero-male','hero-female','mage-male','mage-female','ranger-male','ranger-female']) {
    const {url} = manifest.models.find(m => m.key === key)
    const bytes = readFileSync(new URL('../public'+url, import.meta.url))
    const {scene} = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
    scene.modelKey = key
    scene.source = 'glb'
    const meshes = ['Head_Face','Head_Eyebrows','Head_Eyes'].map(name => scene.getObjectByName(name))
    const source = meshes.map(mesh => mesh.geometry)
    const before = source.map(g => g.attributes.position.array.slice())
    const mood = createExpression(scene)
    const speech = kingSpeech(scene)
    if (key === 'hero-male') assert.equal(typeof speech,'function')
    speech?.(.17,1)
    const talking = meshes[0].geometry.attributes.position.array.slice()
    mood.update(.1,'warm',0,true)
    for (const [i,mesh] of meshes.entries()) {
      assert.notEqual(mesh.geometry,source[i])
      assert.notDeepEqual(mesh.geometry.attributes.position.array,before[i],key+' '+mesh.name)
      assert.deepEqual(source[i].attributes.position.array,before[i])
    }
    const p = meshes[0].geometry.attributes.position
    const lip = key.endsWith('-female') ? 1.584 : 1.623
    let raised = false
    for(let i=0;i<p.count;i++) {
      if(Math.abs(talking[i*3+1]-lip)<.008 && p.getZ(i)>.07 && p.getY(i)-talking[i*3+1]>.005) raised = true
    }
    assert.ok(raised,key)
    mood.reset()
    assert.deepEqual(p.array,talking)
    mood.update(.1,'sad',1)
    mood.dispose()
    for (const [i,mesh] of meshes.entries()) assert.equal(mesh.geometry,source[i])
  }
})
