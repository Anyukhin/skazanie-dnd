import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Box3, Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [models] } = await compileClientModules(['src/actor-models.ts'])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url)))
const actor = (label, archetype, kind = 'neutral') => ({ id: 'opaque', label, archetype, kind })
const dragon = label => ({ ...actor(label, 'dragon', 'enemy'), appearance: { version: 2, profile: 'dragon', equipment: 'unknown', loadout: {} } })
const pose = (model, name, t) => {
  model.setPose(name, t)
  model.update(0)
  model.updateMatrixWorld(true)
}
const position = (model, name) => model.getObjectByName(name).getWorldPosition(new Vector3())
const size = object => new Box3().setFromObject(object, true).getSize(new Vector3())

async function glb(t, input) {
  const self = globalThis.self, bitmap = globalThis.createImageBitmap
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  try {
    const model = await models.createActorModel(input, {
      manifest,
      fetcher: async url => new Response(readFileSync(new URL('../public' + url, import.meta.url)), {
        status: 200, headers: { 'content-type': 'model/gltf-binary' },
      }),
    })
    t.after(() => model.dispose())
    assert.equal(model.source, 'glb')
    return model
  } finally {
    if (self === undefined) delete globalThis.self
    else globalThis.self = self
    if (bitmap === undefined) delete globalThis.createImageBitmap
    else globalThis.createImageBitmap = bitmap
  }
}

test('Элдрин смотрит к игроку и качает кроной, страж может шагнуть и поднять руку', t => {
  const tree = models.createProceduralActorModel(actor('Элдрин','Великое Древо'))
  const guard = models.createProceduralActorModel(actor('Трент','страж Дикого леса'))
  t.after(() => { tree.dispose(); guard.dispose() })
  const gaze = new Box3().setFromObject(tree.getObjectByName('eldrin-golden-gaze'),true)
  assert.ok(gaze.getCenter(new Vector3()).z > position(tree,'elder-tree-face').z)
  assert.ok(size(tree.getObjectByName('rig-head-crown')).x > size(guard.getObjectByName('rig-head-crown')).x)
  for(const [model, joint, action] of [[tree,'rig-head-crown','idle'],[guard,'rig-leftLeg','walk'],[guard,'rig-rightArm','attack']]){
    const node = model.getObjectByName(joint)
    pose(model,action,.23)
    const rotation = node.quaternion.clone()
    pose(model,action,.71)
    assert.ok(rotation.angleTo(node.quaternion) > .05, joint)
  }
})

test('У Каэлана лицо движется отдельно от корпуса, клинок следует за рукой, копыта возвращаются на землю', t => {
  const model = models.createProceduralActorModel(actor('Каэлан Вердант','Дуннахан'))
  t.after(() => model.dispose())
  const head = model.getObjectByName('rig-floating-visage')
  const blade = model.getObjectByName('rig-moon-judge')
  assert.equal(blade.parent.parent.name,'rig-judge-gauntlet')
  pose(model,'idle',.25)
  const high = head.position.y
  pose(model,'idle',.75)
  assert.ok(high-head.position.y>.07)
  const angle=blade.rotation.x
  pose(model,'attack',.53)
  assert.ok(blade.rotation.x-angle>1)
  pose(model,'walk',.24)
  const stride=model.getObjectByName('rig-horse-fore1').rotation.x
  pose(model,'walk',.75)
  assert.ok(Math.abs(stride-model.getObjectByName('rig-horse-fore1').rotation.x)>.4)
  for (const action of ['death','idle']) {
    pose(model,action,1)
    assert.ok(Math.abs(new Box3().setFromObject(model,true).min.y)<.01,action)
  }
})

test('Маскировка не раскрывает рога и подвеску даже с исходным идентификатором', t => {
  const stranger = models.createProceduralActorModel({ ...actor('Незнакомец в пепельном плаще','путник'), id:'astohan-sargat' },manifest)
  const heir = models.createProceduralActorModel(dragon('Саргат'),manifest)
  const masked = models.createProceduralActorModel({ ...dragon('Незнакомец'), id:'astohan-sargat' },manifest)
  t.after(() => { stranger.dispose(); heir.dispose(); masked.dispose() })
  assert.equal(stranger.modelKey,'astohan-ash-traveler')
  assert.ok(!stranger.getObjectByName('dragon-horn-right'))
  assert.ok(!stranger.getObjectByName('sargat-vulkanis-scale'))
  assert.ok(!masked.getObjectByName('sargat-vulkanis-scale'))
  assert.equal(heir.getObjectByName('sargat-vulkanis-scale').parent.name,'rig-neck')
  assert.ok(size(heir.getObjectByName('dragon-horn-right')).y < size(heir.getObjectByName('dragon-horn-left')).y)
})

test('Варианты красного дракона сохраняют скелет, собственные крылья и только именную реликвию', async t => {
  const heir = await glb(t,dragon('Саргат'))
  const young = await glb(t,dragon('Молодой красный дракон'))
  const hatchling = await glb(t,dragon('Вирмлинг красного дракона'))
  assert.equal(heir.getObjectByName('sargat-vulkanis-scale').parent.parent.name,'neck1')
  for(const creature of [young,hatchling]) assert.ok(!creature.getObjectByName('sargat-vulkanis-scale'))
  for (const model of [heir,young,hatchling]) {
    const web = model.getObjectByName('ember-wing-sail')
    assert.ok(web.parent.parent.isBone)
    pose(model,'idle',.1)
    const from = web.matrixWorld.clone()
    pose(model,'attack',.56)
    assert.ok(!web.matrixWorld.equals(from))
    assert.ok(Number.isFinite(size(model).length()))
  }
  assert.ok(size(hatchling.getObjectByName('ember-wing-sail')).x < size(young.getObjectByName('ember-wing-sail')).x)
})

test('Служанка держит руки перед собой, моет невидимую чашу и сохраняет прозрачный подол', async t => {
  const maid=await glb(t,actor('Призрачная служанка','служанка разрушенной кухни'))
  assert.equal(maid.getObjectByName('ghost-maid-wisp').parent.name,'pelvis')
  assert.ok(maid.getObjectByName('ghost-maid-wisp').material.opacity < .7)
  const hands=t=>{
    pose(maid,'idle',t)
    return ['hand_l','hand_r'].map(name=>position(maid,name))
  }
  const first=hands(.01), next=hands(.51)
  for(const i of [0,1]){
    assert.ok(first[i].z > position(maid,'spine_02').z+.12)
    assert.ok(first[i].distanceTo(next[i])>.025)
  }
  assert.ok(first[0].distanceTo(first[1])<.37)
})
