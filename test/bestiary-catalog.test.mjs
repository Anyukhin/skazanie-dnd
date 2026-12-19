import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { buildCatalog } from '../tools/bestiary/build-catalog.mjs'

const catalog = await buildCatalog()
const monsters = new Map(catalog.monsters.map((monster) => [monster.id, monster]))
const variants = (id) => catalog.abilities.find((a) => a.id === id).variants.map(({ monsterId, entryId }) => ({
  monsterId, ...monsters.get(monsterId).abilities.find((a) => a.entryId === entryId),
}))

test('бестиарий пересобирается из источников, русские описания не содержат импортных пометок', async () => {
  assert.deepEqual(await buildCatalog(), catalog)
  const count = (edition) => catalog.monsters.filter((monster) => monster.edition === edition).length
  assert.deepEqual([count('dnd_5e_2014'), count('srd_5_2_1'), count('authored')], [84, 64, 8])
  const text = (value) => {
    assert.match(value, /[А-Яа-яЁё]/u)
    assert.doesNotMatch(value, /[a-zA-Z_]{2,}|\[object Object\]/u)
  }
  for (const monster of monsters.values()) {
    text(monster.name)
    text(monster.description)
    assert.ok(existsSync(new URL('../public' + monster.image, import.meta.url)), monster.id)
    assert.equal(monster.actorInput.modelKey, undefined)
    assert.equal(monster.actorInput.label, monster.name)
    assert.ok(monster.side > 0)
    for (const entry of monster.abilities) {
      text(entry.name)
      text(entry.summary)
      text(entry.supportNote)
      if (entry.status === 'verified') {
        assert.ok(entry.evidence.length > 0)
        for (const path of entry.evidence) assert.ok(existsSync(new URL('../' + path, import.meta.url)), path)
      }
    }
  }
})

test('ссылки на варианты однозначны, числа и особенности остаются у своего носителя', () => {
  const links = new Set()
  for (const group of catalog.abilities) {
    if (group.variants.length > 1) assert.doesNotMatch(group.summary, /\d/u)
    for (const { monsterId, entryId } of group.variants) {
      const key = monsterId + '/' + entryId
      assert.ok(!links.has(key), key)
      links.add(key)
      const entry = monsters.get(monsterId).abilities.find((a) => a.entryId === entryId)
      assert.equal(entry.id, group.id)
    }
  }
  assert.equal(links.size, catalog.monsters.flatMap((m) => m.abilities).length)
  assert.deepEqual(new Set(variants('claw').map((v) => v.raw.id)), new Set(['claw', 'claws', 'talons', 'sargat-claw']))
  assert.equal(variants('bite').find((v) => v.monsterId === 'astohan-sargat').parameters.on_hit.damage_type, 'fire')
  const blades = variants('scimitar')
  assert.equal(blades.length, 8)
  const profile = (id) => blades.find((a) => a.monsterId === 'srd_5_2_1:' + id).parameters
  assert.deepEqual(['bandit', 'bandit-captain'].map((id) => [profile(id).attack_modifier, profile(id).damage_expression]), [[3, '1d6+1'], [5, '1d6+3']])
  assert.equal(variants('pack-tactics').length, 16)
  assert.equal(variants('multiattack').find((a) => a.monsterId === 'srd_5_2_1:tough-boss').parameters.attacks, 2)
  assert.equal(variants('pincer').find((a) => a.monsterId.endsWith(':chuul')).parameters.on_hit.escape_dc, 14)
  assert.equal(variants('tentacles').find((a) => a.monsterId.endsWith(':chuul')).parameters.save.dc, 13)
  assert.ok(variants('sense-magic').every((a) => a.status === 'reference'))
  assert.ok(variants('amphibious').every((a) => a.status === 'reference'))
})
