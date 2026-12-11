import assert from 'node:assert/strict'
import test from 'node:test'
import { chooseTreatyOption } from '../eval/astohan-treaty.mjs'

const card = (...ids) => ({ status: 'open', scenarioTreaty: { schemaVersion: 1 }, options: ids.map(id => ({ id })) })

test('стенд голосует за договор на простой карточке и на карточке о судьбе Гедрика', () => {
  const simple = card('decline', 'accept')
  assert.equal(chooseTreatyOption(simple), simple.options[1])
  const terms = card('decline', 'surrender', 'protect')
  assert.equal(chooseTreatyOption(terms), terms.options[2])
  assert.equal(chooseTreatyOption(card('surrender', 'oath', 'decline')).id, 'oath')
  assert.equal(chooseTreatyOption(card('decline', 'surrender')).id, 'surrender')
})

test('стенд не подставляет отсутствующий вариант и не принимает чужое голосование', () => {
  const unavailable = card('decline', 'protect')
  unavailable.options[1].disabled = true
  for (const ballot of [
    unavailable, card('decline', 'unknown'), null, { ...card('accept'), status: 'resolved' },
    { ...card('accept'), scenarioTreaty: null }, { ...card('accept'), options: null },
  ]) assert.equal(chooseTreatyOption(ballot), null)
})
