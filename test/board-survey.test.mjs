import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ surveyCell }] } = await compileClientModules(['src/board-survey.ts'])

function corridor() {
  const values = new Uint8Array(3)
  return {
    width: 3, height: 1, props: [], edges: {}, doors: [], hazards: {},
    zones: [{ id: 'room', lightLevel: 'dim' }],
    layers: {
      present: [7], revealed: [7], passable: [7], zoneId: [1, 1, 1],
      moveCost: values, surface: values, material: values, variant: values, elevation: values,
    },
  }
}
const point = { x: 2, y: 0 }
const survey = { observers: [{ name: 'Страж', x: 0, y: 0 }] }

test('Shift — только открытые клетки и известное освещение', () => {
  const map = corridor()
  assert.match(surveyCell(map, point, survey), /Тусклый свет.*Страж/)
  map.layers.revealed = [3]
  assert.equal(surveyCell(map, point, survey), '')
  for (const mask of [5, 6]) {
    map.layers.revealed = [mask]
    assert.equal(surveyCell(map, point, survey), 'Тусклый свет')
  }
  map.zones[0].lightLevel = 'unknown'
  assert.equal(surveyCell(map, point, survey), '')
})

test('Shift — стена, дверь и предмет перекрывают линию обзора', () => {
  const map = corridor()
  map.edges['1,0,e'] = { kind: 'wall', blocksSight: true }
  assert.equal(surveyCell(map, point, survey), 'Тусклый свет')
  map.edges['1,0,e'] = { kind: 'door', doorId: 'oak' }
  map.doors.push({ id: 'oak', state: 'closed' })
  assert.equal(surveyCell(map, point, survey), 'Тусклый свет')
  map.doors[0].state = 'open'
  assert.match(surveyCell(map, point, survey), /Страж/)
  map.props.push({ blocksSight: true, footprint: [{ x: 1, y: 0 }] })
  assert.equal(surveyCell(map, point, survey), 'Тусклый свет')
})
