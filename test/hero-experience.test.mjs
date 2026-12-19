import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ heroExperience }] } = await compileClientModules(['src/hero-experience.ts'])
const hero = (experience, threshold, level = 7) => ({
  level, experience, characterSheet: { level, experience, experience_for_next_level: threshold },
})
const milestones = { milestones_since_level: 2, milestones_per_level: 3, level_up_available: false }

test('седьмой уровень показывает накопленный опыт и остаток до восьмого по порогу из листа', () => {
  const progress = heroExperience(hero(23000, 34000), milestones)
  assert.equal(progress.details.replaceAll('\u00a0', ' '), 'Опыт 23 000 · До 8-го ещё 11 000 опыта · Вехи отряда 2 из 3. Вехи отмечают важные события приключения. Когда отряд соберёт все вехи, герои смогут повысить уровень независимо от опыта.')
  assert.equal(heroExperience(hero(23998, 24000)).next, 'До 8-го ещё 2 опыта')
  assert.equal(heroExperience(hero(34001, 34000)).next, 'Опыт для повышения набран')
})

test('веха позволяет повысить уровень без подмены опыта, предел исключает следующий уровень', () => {
  const earned = { ...milestones, milestones_since_level: 3, level_up_available: true }
  const progress = heroExperience(hero(0, 34000), earned)
  assert.equal(progress.details, 'Опыт 0 · Уровень за вехи доступен · Вехи отряда 3 из 3. Вехи отмечают важные события приключения. Когда отряд соберёт все вехи, герои смогут повысить уровень независимо от опыта.')
  assert.equal(heroExperience(hero(0, null, 12), earned).details, 'Опыт 0 · Высший уровень')
  assert.equal(heroExperience({ level: 7, experience: 0 }).details, 'Опыт 0')
  assert.equal(heroExperience({ level: 7 }).details, '')
})
