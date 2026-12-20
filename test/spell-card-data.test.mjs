import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ spellCardData }, { allCatalogCombatSpells }] } = await compileClientModules(
  ['src/spell-card-data.ts', 'src/combat-spells.ts'], { args: ['src/phb-rules.d.ts', '--types', 'vite/client'] })
const ruleset = 'dnd_5e_2014'
const spells = new Map(allCatalogCombatSpells([], ruleset).map(s => [s.id, s]))
const card = (id, opts) => spellCardData(spells.get(id), { ruleset, ...opts })

test('Все карточки обеих редакций читаются от базового до VI круга', () => {
  for (const ruleset of ['srd_5_2_1', 'dnd_5e_2014']) {
    const list = allCatalogCombatSpells([], ruleset)
    assert.equal(list.length, 439)
    for (const spell of list) {
      for (let slot = spell.level; slot <= (spell.level ? 6 : 0); slot++) {
        const data = spellCardData(spell, { ruleset, slotLevel: slot, heroLevel: 12 })
        assert.doesNotMatch(JSON.stringify(data), /NaN|undefined|\[object Object\]|Infinity/, spell.id)
        assert.ok(data.casting, spell.id)
        for (const roll of data.rolls) assert.match(roll.range, /^\d+(?:–\d+)?$/, spell.id)
      }
    }
  }
})

test('Огненный шар учитывает выбранную ячейку, дальность и половину урона', () => {
  const data = card('fireball')
  assert.deepEqual(data.rolls, [{ label: 'урона', range: '8–48', dice: '8к6', type: 'Огонь' }])
  assert.equal(data.range, '45,72 м')
  assert.equal(data.area, 'Радиус 6,1 м')
  assert.match(data.check, /Ловкости/)
  assert.match(data.success, /половина/)
  assert.ok(data.upgrade)
  assert.match(data.description, /огибает углы/)
  assert.equal(card('thunderwave').range, 'На себя')
  assert.match(card('thunderwave').description, /3,05 м/)
  assert.match(card('cure-wounds').description, /Коснитесь/)
  assert.doesNotMatch(card('fog-cloud').description, /Взрыв|Пламя/)
  assert.equal(data.scaling[1], 'IV · Урон 9к6')
  assert.equal(card('fireball', { slotLevel: 4 }).rolls[0].range, '9–54')
  assert.equal(card('fireball', { slotLevel: 6 }).rolls[0].dice, '11к6')
})

test('Срок помехи при каре отличается от предельной длительности концентрации', () => {
  const smite = card('staggering-smite')
  assert.equal(smite.duration, 'До попадания, не дольше 10 ходов')
  assert.equal(smite.concentration, true)
  assert.match(smite.conditions.join(' '), /до конца следующего хода цели/)
  assert.match(smite.rolls[0].label, /доп./)
  assert.equal(smite.rolls[0].dice, '4к6')
  assert.match(smite.upgrade, /не усиливает/)
  assert.deepEqual(card('friends').conditions, [])
  assert.equal(card('friends').duration, '10 ходов')
  assert.equal(card('friends').cost, '')
})

test('Снаряды, лучи, обычный заговор, доли урона и лечение', () => {
  const bolt = card('magic-missile', { slotLevel: 3 }).rolls[0]
  assert.equal(bolt.dice, '1к4+1')
  assert.match(bolt.label, /снаряд × 5/)
  assert.match(card('eldritch-blast', { heroLevel: 11 }).rolls[0].label, /луч × 3/)
  assert.equal(card('fire-bolt', { heroLevel: 11 }).rolls[0].dice, '3к10')
  assert.equal(card('magic-stone', { heroLevel: 11, modifier: 3 }).rolls[0].dice, '1к6+3')
  assert.deepEqual(card('ice-storm', { slotLevel: 5 }).rolls.map(row => row.dice), ['3к8', '4к6'])
  assert.match(card('healing-word').rolls[0].label, /без модификатора/)
  assert.equal(card('healing-word', { slotLevel: 2, modifier: 3 }).rolls[0].range, '5–11')
  assert.equal(card('heal').rolls[0].range, '70')
})

test('Фиксированная магия и реальная проекция имеют приоритет', () => {
  const pact = { ...spells.get('fireball'), damage: '7d6', slotResource: 'pact_slots', slotLevel: 5 }
  const data = spellCardData(pact, { ruleset, slotLevel: 6 })
  assert.equal(data.rolls[0].dice, '9к6')
  assert.equal(data.cost, 'Ячейка договора V')
  assert.deepEqual(data.scaling, [])
  assert.equal(card('bestow-curse', { slotLevel: 5 }).concentration, false)
  assert.equal(card('bestow-curse', { slotLevel: 5 }).duration, '8 ч')
  assert.equal(card('confusion', { slotLevel: 6 }).area, 'Радиус 6,1 м')
})
