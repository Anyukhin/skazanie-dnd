import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { ensureSceneWorldMemory } from '../server/scene-memory.mjs'
import {
  localizedQuestClockLabel,
  shouldAutoOpenCampaignModal,
} from '../src/desktop-ui.mjs'

test('new and legacy scene objective clocks are presented in Russian', () => {
  const memory = ensureSceneWorldMemory(undefined, {
    scene: { title: 'Перекрёсток', location: 'Старая дорога', objective: 'Найти след' },
    adventure: { chapter: 1 },
  })
  assert.equal(memory.quests[0].clock.label, 'Цель сцены')
  assert.equal(localizedQuestClockLabel('Scene objective'), 'Цель сцены')
  assert.equal(localizedQuestClockLabel('Цель сцены'), 'Цель сцены')
})

test('a requested room suppresses only the automatic campaign picker', () => {
  assert.equal(shouldAutoOpenCampaignModal({ heroCount: 0, membershipCount: 0 }), true)
  assert.equal(shouldAutoOpenCampaignModal({ heroCount: 0, membershipCount: 0, requestedRoom: 'WORLD-123' }), false)
  assert.equal(shouldAutoOpenCampaignModal({ heroCount: 1, membershipCount: 0 }), false)
})

test('Карточка героя показывает скорость с сервера, а полная цель сцены доступна в задачах', async () => {
  const [appSource, tasks, styles, hud] = await Promise.all([
    Promise.all(['../src/App.tsx', '../src/AppViews.tsx', '../src/DungeonMap.tsx', '../src/app-shared.tsx', '../src/PartyPage.tsx']
      .map((path) => readFile(new URL(path, import.meta.url), 'utf8'))).then((parts) => parts.join('\n')),
    readFile(new URL('../src/dungeon-map-parts.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/hero-hud.css', import.meta.url), 'utf8'),
  ])
  // Карточка героя в разделе «Отряд» (`PartyPage.tsx`) — скорость с сервера, не координаты.
  assert.match(appSource, /<dt>Скорость<\/dt><dd>\{player\.speed\} фт<\/dd>/)
  assert.doesNotMatch(appSource, /player\.x\}:\{player\.y/)
  assert.match(tasks, /aria-expanded=\{expanded\}[\s\S]{0,180}<span>Задачи<\/span>/)
  assert.match(tasks, /<h3>Цель сцены<\/h3>\s*\{sceneQuest \? questCard\(sceneQuest\) : <p>\{state\.scene\.objective\}<\/p>\}/)
  assert.match(appSource, /const roomLoaded = requestedRoom/)
  assert.doesNotMatch(appSource, /roomLoaded[\s\S]{0,220}state\.players\.length > 0/)
  assert.match(styles, /\.party-quest-hud > div \{[^}]*overflow: auto;/)
  assert.match(hud, /\.party-quest-hud > div \{[^}]*overflow-wrap: anywhere;/)
  assert.doesNotMatch(styles + hud, /\.quest-objective[^{]*\{[^}]*line-clamp:/)
})
