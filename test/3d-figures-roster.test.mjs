import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  FIGURE_POSES,
  buildFigureCaptureManifest,
  buildRoster,
  renderRosterMarkdown,
} from '../tools/build-3d-figures-roster.mjs'

const roster = buildRoster()
const capture = buildFigureCaptureManifest(roster)

test('опись покрывает все виды Асстохана и стат-блоки 2014 без дублей', () => {
  assert.equal(roster.astohan.length, 53)
  assert.equal(roster.compendium.length, 84)
  assert.equal(new Set(roster.astohan.map((row) => row.slug)).size, roster.astohan.length)
  assert.equal(new Set(roster.compendium.map((row) => row.slug)).size, roster.compendium.length)
})

test('для каждой записи есть шесть поз и адресуемые параметры съёмки', () => {
  assert.deepEqual(roster.poses, FIGURE_POSES)
  assert.equal(capture.figures.length, 137)
  for (const row of [...roster.astohan, ...roster.compendium]) {
    assert.deepEqual(Object.keys(row.visual.poses), FIGURE_POSES)
    const frame = capture.figures.find((entry) => entry.id === row.id)
    assert.ok(frame, row.id)
    assert.equal(frame.modelKey, row.visual.modelKey)
    assert.deepEqual(frame.poseIds, FIGURE_POSES)
    const expectedFigure = row.kind === 'astohan' ? row.slug : 'stat:' + row.statBlockId
    assert.equal(frame.figure, expectedFigure)
    assert.equal(frame.slug, expectedFigure)
    assert.deepEqual(frame.poses, FIGURE_POSES)
    for (const pose of frame.poseIds) assert.deepEqual(frame.query[pose], { figure: expectedFigure, pose, figureId: frame.id })
  }
})

test('опись фиксирует отдельные маршруты огра, багбира и орка', () => {
  const visual = (slug) => roster.astohan.find((row) => row.slug === slug).visual
  assert.equal(visual('ogre').kind, 'primitives')
  assert.equal(visual('bugbear').kind, 'primitives')
  assert.equal(visual('orc').kind, 'human')
  assert.equal(visual('orc').modelKey, 'hero-male')
  assert.equal(visual('wolf').kind, 'glb')
  assert.equal(visual('zombie').kind, 'primitives')
})

test('клипы GLB и процедурные позы различаются по движению конечностей', () => {
  const wolf = roster.astohan.find((row) => row.slug === 'wolf').visual
  assert.equal(wolf.poses.attack.available, true)
  assert.equal(wolf.poses.attack.limbMovement, true)
  assert.equal(wolf.poses.cast.available, false)
  const ogre = roster.astohan.find((row) => row.slug === 'ogre').visual
  assert.equal(ogre.poses.attack.available, true)
  assert.equal(ogre.poses.attack.limbMovement, false)
})

test('темы встреч и шесть авторских сцен привязаны к описи', () => {
  assert.equal(roster.authoredEncounters.length, 6)
  assert.equal(roster.encounterSizes['ogre-zombie'], 'large')
  assert.ok(roster.encounterThemes.wilderness.includes('wolf'))
  assert.ok(roster.astohan.find((row) => row.slug === 'ogre').authoredEncounters.some((entry) => entry.locationId === 'astohan-smugglers-cave'))
  assert.ok(roster.astohan.find((row) => row.slug === 'zombie').authoredEncounters.some((entry) => entry.locationId === 'astohan-cursed-woods'))
})

test('работы идут от более частых в сценарии видов и затем переходят к компендиям', () => {
  for (const rows of [roster.astohan, roster.compendium]) {
    assert.ok(rows[0].authoredEncounters.length > 0)
    const priority = rows.map(row => 100 * row.authoredEncounters.length + row.encounterThemes.filter(theme => theme !== 'generic').length)
    assert.deepEqual(priority, priority.toSorted((a, b) => b - a))
  }
  assert.equal(capture.figures[0].kind, 'astohan')
  assert.equal(capture.figures[roster.astohan.length].kind, 'compendium')
})

test('Markdown-опись воспроизводима', () => {
  const actual = readFileSync(new URL('../docs/3d-figures-roster.md', import.meta.url), 'utf8').replace(/\r\n/gu, '\n')
  assert.equal(actual, renderRosterMarkdown(roster))
})
