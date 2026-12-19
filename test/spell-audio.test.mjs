import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createTacticalMap, serializeTacticalMap } from '../server/tactical-map.mjs'
import { compileClientModules, repositoryRoot } from './kit/client-ts.mjs'

const { modules: [audio, spellAudio, effects, showcase, mapClient, families, motion, animation] } = await compileClientModules([
  'src/combat-audio.ts', 'src/spell-audio.ts', 'src/spell-effects.ts', 'src/spell-showcase-3d.ts', 'src/tactical-map-client.ts',
  'src/spell-families.ts', 'src/astohan-combat-motion.ts', 'src/combat-animation.ts',
], { args: ['--resolveJsonModule'] })

const manifest = JSON.parse(readFileSync(join(repositoryRoot, 'public/assets/audio/combat/manifest.json'), 'utf8'))
const { SPELL_AUDIO_SIGNATURES } = spellAudio
const SIGNATURE_IDS = Object.keys(SPELL_AUDIO_SIGNATURES)

/** Такт заклинания в форме, которую строит доска; исход цели — попадание. */
function cueFor(spellId, kind, extra = {}) {
  const base = { id: `audio:${spellId}`, spellId, school: 'evocation', actorId: 'mage', durationMs: 700, targetOutcomes: { foe: 'hit' } }
  if (kind === 'projectile') return { ...base, kind, targetIds: ['foe'], projectileCount: 1, ...extra }
  if (kind === 'beam') return { ...base, kind, targetIds: ['foe'], chain: false, ...extra }
  if (kind === 'aura') return { ...base, kind, radiusFeet: 15, auraType: 'spell', active: true, ...extra }
  if (kind === 'channel') return { ...base, kind, targetId: 'foe', targetIds: ['foe'], channelType: 'cast', ...extra }
  return { ...base, kind: 'burst', targetIds: ['foe'], shape: 'sphere', sizeFeet: 10, center: { x: 6, y: 6 }, ...extra }
}

test('у каждого из 27 образцовых эффектов — свой звук: те же заклинания и вид такта', () => {
  assert.equal(SIGNATURE_IDS.length, 27)
  assert.deepEqual(
    Object.entries(SPELL_AUDIO_SIGNATURES).map(([spellId, signature]) => [spellId, signature.kind]).sort(),
    Object.entries(showcase.SHOWCASE_SPELLS).sort(),
  )
  for (const [spellId, signature] of Object.entries(SPELL_AUDIO_SIGNATURES)) {
    const plan = audio.resolveCombatAudioPlan(cueFor(spellId, signature.kind), manifest)
    assert.deepEqual(plan.map((entry) => entry.phase), signature.steps.map((step) => step.phase), spellId)
    assert.ok(plan.some((entry) => entry.profileKey === `spell-id:${spellId}`), `${spellId}: план не берёт свой профиль`)
    for (const entry of plan) {
      assert.ok(entry.urls.length, `${spellId}/${entry.phase} молчит`)
      for (const url of entry.urls) assert.ok(statSync(join(repositoryRoot, 'public', url.replace(/^\//u, ''))).size > 0, url)
    }
  }
})

test('свой звук образца не повторяет ни одно другое заклинание каталога', () => {
  const clipsOf = (spellId, kind) => new Set(audio.resolveCombatAudioPlan(cueFor(spellId, kind), manifest).flatMap((entry) => entry.clipIds))
  const audit = effects.spellVisualAudit()
  const others = new Map()
  for (const entry of audit) {
    if (SPELL_AUDIO_SIGNATURES[entry.id]?.kind === entry.kind) continue
    others.set(entry.id, clipsOf(entry.id, entry.kind))
  }
  const own = new Map(SIGNATURE_IDS.map((spellId) => [spellId, clipsOf(spellId, SPELL_AUDIO_SIGNATURES[spellId].kind)]))
  for (const [spellId, clips] of own) {
    const elsewhere = new Set([...others.values(), ...[...own].filter(([other]) => other !== spellId).map(([, set]) => set)].flatMap((set) => [...set]))
    const unique = [...clips].filter((clipId) => !elsewhere.has(clipId))
    assert.ok(unique.length, `${spellId}: все записи (${[...clips].join(', ')}) звучат и у других заклинаний`)
  }
})

test('остальные заклинания звучат профилем своего семейства и вида показа, без тишины', () => {
  let checked = 0
  for (const entry of effects.spellVisualAudit()) {
    if (SPELL_AUDIO_SIGNATURES[entry.id]?.kind === entry.kind) continue
    checked += 1
    const plan = audio.resolveCombatAudioPlan(cueFor(entry.id, entry.kind, { school: entry.school, ...(entry.kind === 'channel' && entry.soundFamily === 'teleport' ? { channelType: 'teleport' } : {}) }), manifest)
    for (const step of plan) {
      assert.ok([`spell:${entry.soundFamily}:${entry.kind}`, `spell:${entry.soundFamily}`].includes(step.profileKey), `${entry.id}/${step.phase}: ${step.profileKey}`)
      if (entry.soundFamily === 'silence') assert.deepEqual(step.urls, [], `${entry.id}: тишина`)
      else assert.ok(step.urls.length, `${entry.id}/${step.phase} без записи`)
    }
  }
  assert.ok(checked > 400, `проверено ${checked}`)
})

test('семейства звучат различимо: у каждой семьи своя пара подготовки и удара', () => {
  const seen = new Map()
  for (const family of audio.COMBAT_AUDIO_FAMILIES) {
    if (family === 'silence') continue
    const profile = manifest.profiles[`spell:${family}`]
    const pair = JSON.stringify([[profile.cast].flat(), [profile.impact].flat()])
    assert.ok(!seen.has(pair), `spell:${family} звучит как spell:${seen.get(pair)}: ${pair}`)
    seen.set(pair, family)
  }
  // Вид показа меняет запись, а не повторяет семью.
  for (const [key, profile] of Object.entries(manifest.profiles)) {
    const match = /^spell:([a-z]+):([a-z]+)$/u.exec(key)
    if (!match) continue
    assert.ok(audio.COMBAT_AUDIO_FAMILIES.includes(match[1]), key)
    assert.ok(['projectile', 'burst', 'beam', 'aura', 'channel'].includes(match[2]), key)
    const family = manifest.profiles[`spell:${match[1]}`]
    for (const [phase, clipIds] of Object.entries(profile)) {
      assert.notDeepEqual([clipIds].flat(), [family[phase] ?? []].flat(), `${key}/${phase} повторяет семью`)
    }
  }
})

test('карточки различаются самими записями без учёта id, высоты, уровня и времени', () => {
  const seen = new Map()
  for (const { id, kind, school, soundFamily } of effects.spellVisualAudit()) {
    const cue = cueFor(id, kind, { school, ...(kind === 'channel' && soundFamily === 'teleport' ? { channelType: 'teleport' } : {}) })
    const plan = audio.resolveCombatAudioPlan(cue, manifest).filter(step => !step.duplicateOf)
    const score = plan.map(step => {
      const profile = audio.combatAudioProfile(cue, step.phase, manifest)
      if (profile.mix) assert.equal(step.layerUrls.length, 1, id + ' потерял второй голос ' + step.phase)
      const clips = [...step.urls, ...step.layerUrls]
      assert.ok(clips.length && clips.length <= 2, id)
      assert.equal(clips.length, new Set(clips).size, id)
      for (const url of clips) assert.ok(statSync(join(repositoryRoot, 'public', url)).size, url)
      return clips.sort()
    })
    assert.ok(score.length >= 2, id)
    const key = JSON.stringify(score)
    assert.ok(!seen.has(key), `${id} и ${seen.get(key)} повторяют одни и те же записи`)
    seen.set(key, id)
  }
  assert.equal(seen.size, 439)
})

test('выпуск и первый контакт попадают в кадр общего такта 2D и 3D', () => {
  for (const [cue, phase, beat] of [
    [cueFor('ice-knife', 'projectile'), 'launch', .08],
    [cueFor('ice-knife', 'projectile'), 'contact', .35],
    [cueFor('witch-bolt', 'beam'), 'contact', .26],
    [cueFor('dimension-door', 'channel', { channelType: 'teleport', from: { x: 2, y: 1 } }), 'contact', .52],
    [cueFor('mage-armor', 'channel'), 'contact', .4],
  ]) {
    const step = audio.resolveCombatAudioPlan(cue, manifest).find(entry => entry.phase === phase)
    const actual = families.familyBeat(step.atMs / cue.durationMs)
    assert.ok(actual >= beat - 1e-6 && actual < beat + .002, `${cue.spellId}: ожидали ${beat}, прозвучало в ${actual}`)
  }
})

test('второй голос не выдаёт попадание при промахе и не перебивает подмену стихии', () => {
  const spell = cueFor('ice-knife', 'projectile')
  const hit = audio.combatAudioProfile(spell, 'contact', manifest)
  assert.ok(hit.layerUrls.length)
  for (const outcome of ['miss', 'blocked']) {
    const miss = audio.combatAudioProfile({ ...spell, targetOutcomes: { foe: outcome } }, 'contact', manifest)
    assert.equal(miss.intent, outcome)
    assert.notEqual(miss.url, hit.url)
    assert.deepEqual(miss.layerUrls, [])
  }
  const shield = cueFor('fire-shield', 'channel', { visualFamily: 'cold' })
  for (const entry of audio.resolveCombatAudioPlan(shield, manifest)) {
    assert.equal(entry.profileKey, 'spell:frost')
    assert.deepEqual(entry.layerUrls, [])
  }
})

test('при крите остаются тембр и запас по громкости обычного контакта', () => {
  for (const { id, kind, school } of effects.spellVisualAudit()) {
    const cue = cueFor(id, kind, { school })
    const contact = targetOutcomes => audio.resolveCombatAudioPlan({ ...cue, targetOutcomes }, manifest)
      .find(step => step.phase === 'contact')
    const hit = contact({ foe: 'hit' })
    if (!hit) continue
    const critical = contact({ foe: 'critical' })
    assert.equal(critical.intent, 'critical', id)
    assert.deepEqual(critical.layerUrls, hit.layerUrls, id)
    assert.ok(Math.abs(critical.level / hit.level - audio.combatAudioDbToGain(2)) < 1e-6, id)
  }
})

test('метка требует попадания, отбитый снаряд звучит оберегом, промах проходит мимо', () => {
  const cue = cueFor('guiding-bolt', 'projectile')
  const resolve = targetOutcomes => audio.resolveCombatAudioPlan({ ...cue, targetOutcomes }, manifest)
  const miss = resolve({ foe: 'miss' })
  const blocked = resolve({ foe: 'blocked' })
  assert.equal(miss.at(-1).intent, 'miss')
  assert.equal(blocked.at(-1).intent, 'blocked')
  assert.notDeepEqual(miss.at(-1).urls, blocked.at(-1).urls)
  assert.deepEqual(audio.combatAudioProfile({ ...cue, targetOutcomes: { foe: 'miss' } }, 'complete', manifest).clipIds, [])
  for (const outcome of [{ foe: 'hit' }, { foe: 'blocked', other: 'hit' }, undefined]) {
    assert.equal(resolve(outcome).at(-1).phase, 'complete')
  }
  // При промахе огонь всё равно догорает на полу.
  const fire = cueFor('fire-bolt', 'projectile', { targetOutcomes: { foe: 'miss' } })
  assert.equal(audio.resolveCombatAudioPlan(fire, manifest).at(-1).phase, 'complete')
})

test('короткое вступление оставляет место второму голосу перед контактом', () => {
  const cue = cueFor('prestidigitation', 'channel', { durationMs: 1800 })
  const mix = audio.combatAudioProfile(cue, 'start', manifest).mix
  const delay = spellAudio.spellLayerDelayMs(mix, 'start', 280, 330, 1400)
  assert.ok(delay - 280 < 450)
  assert.ok(1400 - delay - 330 < 450)
  assert.equal(spellAudio.spellLayerDelayMs(mix, 'start', 280, 330, 120), 60)
})

test('атаки различаются и при промахе, когда нет индивидуальной записи попадания', () => {
  const catalog = JSON.parse(readFileSync(join(repositoryRoot, 'data/dndsu-spells-0-6.json'), 'utf8')).spells
  const overrides = JSON.parse(readFileSync(join(repositoryRoot, 'data/dndsu-spell-mechanics-overrides.json'), 'utf8')).spells
  const attacks = new Set(catalog.filter(spell => (overrides[spell.id]?.kind ?? spell.kind) === 'attack').map(spell => spell.id))
  const seen = new Map()
  for (const { id, kind, school } of effects.spellVisualAudit()) {
    if (!attacks.has(id) && kind !== 'beam' && kind !== 'projectile') continue
    const cue = cueFor(id, kind, { school, targetOutcomes: { foe: 'miss' } })
    const plan = audio.resolveCombatAudioPlan(cue, manifest).filter(step => !step.duplicateOf)
    const key = JSON.stringify(plan.map(step => [...step.urls, ...step.layerUrls].sort()))
    assert.ok(!seen.has(key), `${id} и ${seen.get(key)} повторяются при промахе`)
    seen.set(key, id)
  }
  assert.ok(seen.size >= 34)
})

test('жест 3D сдвигает выпуск, контакт и остаток ровно до соответствующего кадра эффекта', () => {
  for (const { id, kind, school } of effects.spellVisualAudit()) {
    const cue = cueFor(id, kind, { school })
    const flat = audio.resolveCombatAudioPlan(cue, manifest)
    const board = audio.resolveCombatAudioPlan(cue, manifest, { castGesture: true })
    assert.equal(board[0].atMs, 0)
    for (let i = 1; i < board.length; i++) {
      const { effectProgress } = motion.combatCastFrame(cue, board[i].atMs / cue.durationMs)
      assert.ok(effectProgress !== null && Math.abs(effectProgress - flat[i].atMs / cue.durationMs) < 1e-6, id)
    }
    assert.deepEqual(audio.resolveCombatAudioPlan({ ...cue, motion: 'reduced' }, manifest, { castGesture: true }), flat)
  }
})

test('в полном показе маг успевает поднять руки, звук попадает в кадр выпуска, удара и затухания', () => {
  for (const [id, kind, contact] of [
    ['magic-missile', 'projectile', .46], ['fireball', 'burst', .56], ['fly', 'channel', .72],
  ]) {
    const cue = cueFor(id, kind, { durationMs: 2000 })
    const at = ms => motion.combatCastFrame(cue, ms / cue.durationMs)
    assert.ok(at(280).poseProgress > 0, id)
    assert.ok(at(500).effectProgress > 0, id)
    for (const castGesture of [true, false]) {
      const plan = audio.resolveCombatAudioPlan(cue, manifest, { castGesture })
      const hit = plan.find(s => s.phase === 'contact')
      assert.ok(hit.atMs > 850 && hit.atMs <= 1550, id)
      const frame = ms => castGesture ? at(ms).effectProgress : motion.spellEffectFrame(cue, ms / cue.durationMs)
      assert.ok(Math.abs(frame(hit.atMs) - contact) < 1e-6, id)
      if (id === 'magic-missile') {
        const launch = plan.find(s => s.phase === 'launch')
        assert.ok(launch.atMs >= (castGesture ? 450 : 160))
        assert.ok(Math.abs(frame(launch.atMs) - .04) < 1e-6)
      }
      assert.ok(frame(1900) > .95 && frame(1900) < 1)
    }
  }
})

test('фазы образца идут по такту эффекта: подготовка с первого кадра, окно до удара', () => {
  for (const [spellId, signature] of Object.entries(SPELL_AUDIO_SIGNATURES)) {
    const steps = signature.steps
    assert.equal(steps[0].phase, 'start', spellId)
    assert.equal(steps[0].progress, 0, spellId)
    for (let index = 1; index < steps.length; index += 1) {
      assert.ok(steps[index].progress > steps[index - 1].progress && steps[index].progress < 1, `${spellId}: доли по порядку`)
      assert.ok(steps[index].moment, spellId)
    }
    const cue = cueFor(spellId, signature.kind)
    const plan = audio.resolveCombatAudioPlan(cue, manifest)
    plan.forEach((entry, index) => assert.equal(entry.atMs, steps[index].progress * cue.durationMs, `${spellId}/${entry.phase}`))
    // Подготовка и полёт звучат до удара, а без удара — полным хвостом.
    const contact = steps.find((step) => step.phase === 'contact')
    for (const [index, entry] of plan.entries()) {
      if (entry.phase !== 'start' && entry.phase !== 'launch') continue
      const expected = contact && contact.progress > steps[index].progress
        ? Math.max(120, (contact.progress - steps[index].progress) * cue.durationMs)
        : 1400
      assert.ok(Math.abs(entry.windowMs - expected) < 1e-6, `${spellId}/${entry.phase}: окно ${entry.windowMs} вместо ${expected}`)
    }
  }
  // Другой вид такта и снятая аура звучат семейством, а не образцом.
  assert.equal(audio.resolveCombatAudioPlan(cueFor('fire-bolt', 'burst'), manifest).find((entry) => entry.phase === 'contact').profileKey, 'spell:flame:burst')
  assert.deepEqual(audio.resolveCombatAudioPlan(cueFor('spirit-guardians', 'aura', { active: false }), manifest).map((entry) => entry.profileKey), ['spell:radiant'])
  // Подменённая стихия звучит своей семьёй.
  assert.notEqual(audio.resolveCombatAudioPlan(cueFor('fire-bolt', 'projectile', { visualFamily: 'cold' }), manifest)[0].profileKey, 'spell-id:fire-bolt')
})

test('ни одна фаза образца не звучит раньше, чем эффект дошёл до цели', () => {
  const actors = [{ id: 'mage', x: 1, y: 6 }, { id: 'ally', x: 3, y: 6 }, { id: 'foe', x: 6, y: 6 }, { id: 'weapon', x: 4, y: 5 }]
  const map = mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(
    createTacticalMap({ width: 14, height: 14, locationId: 'spell-audio', fill: { passable: true, revealed: true, material: 'stone' } }),
  ))))
  const area = (shape, sizeFeet, extra = {}) => ({ origin: { x: 1, y: 6 }, center: { x: 6, y: 6 }, shape, originMode: 'point', sizeFeet, ...extra })
  const EXTRA = {
    'lightning-bolt': area('line', 40, { center: { x: 2, y: 6 }, originMode: 'self' }),
    'burning-hands': area('cone', 15, { center: { x: 3, y: 6 }, originMode: 'self' }),
    'cone-of-cold': area('cone', 30, { center: { x: 4, y: 6 }, originMode: 'self' }),
    'cure-wounds': { channelType: 'healing' },
    'magic-missile': { projectileCount: 3 },
    'healing-word': { channelType: 'healing', amount: 7 },
    'misty-step': { channelType: 'teleport', targetId: 'mage', from: { x: 1, y: 6 }, position: { x: 6, y: 6 } },
    'spiritual-weapon': { channelType: 'summon', targetId: 'weapon', position: { x: 4, y: 5 } },
    thunderwave: area('cube', 15, { originMode: 'self', center: { x: 3, y: 6 }, areaSideFeet: 15 }),
    shatter: area('sphere', 10), 'flame-strike': area('sphere', 10), 'ice-storm': area('sphere', 20),
    'call-lightning': area('sphere', 5), moonbeam: area('sphere', 5), sleep: area('sphere', 20),
    web: area('cube', 10, { areaSideFeet: 20 }), entangle: area('cube', 10, { areaSideFeet: 20 }),
    'faerie-fire': area('cube', 10, { areaSideFeet: 20 }), darkness: area('sphere', 15), silence: area('sphere', 20),
    'wall-of-fire': area('line', 60, { cells: [3, 4, 5, 6, 7, 8, 9].map((y) => ({ x: 6, y })) }),
  }
  /** Нарисованные точки эффекта: экземпляры слоёв и видимые одиночные меши. */
  const drawnPoints = (effect) => {
    const points = []
    if (!effect.group.visible) return points
    effect.group.traverse((child) => {
      if (child === effect.group || child.visible === false) return
      if (child.isInstancedMesh) {
        const a = child.instanceMatrix.array
        for (let index = 0; index < child.count; index += 1) {
          const o = index * 16
          if (Math.hypot(a[o], a[o + 1], a[o + 2]) > 1e-6) points.push([a[o + 12], a[o + 13], a[o + 14]])
        }
      } else if (child.isMesh && (child.material?.opacity ?? 1) > .02) points.push([child.position.x, child.position.y, child.position.z])
    })
    return points
  }
  const reached = []
  for (const [spellId, signature] of Object.entries(SPELL_AUDIO_SIGNATURES)) {
    const contact = signature.steps.find((step) => step.phase === 'contact')
    if (!contact) continue
    const cue = cueFor(spellId, signature.kind, EXTRA[spellId])
    const effect = showcase.createShowcaseSpellEffect3D(cue, actors, map)
    assert.ok(effect, `${spellId}: нет образцового эффекта`)
    const target = actors.find((actor) => actor.id === (cue.position ? (spellId === 'misty-step' ? 'foe' : 'weapon') : 'foe'))
    let first = null
    for (let step = 0; step <= 400 && first === null; step += 1) {
      effect.update(step / 400)
      if (drawnPoints(effect).some(([x, y, z]) => Math.hypot(x - target.x - .5, z - target.y - .5) < .6 && y < 2.4)) first = step / 400
    }
    effect.update(contact.progress)
    assert.ok(drawnPoints(effect).length, `${spellId}: в кадр удара эффект пуст`)
    effect.dispose()
    assert.notEqual(first, null, `${spellId}: эффект так и не дошёл до цели`)
    assert.ok(contact.progress >= first - .005, `${spellId}: удар звучит в ${contact.progress}, а эффект у цели с ${first}`)
    reached.push(spellId)
  }
  assert.ok(reached.length >= 20, `проверено ${reached.length}`)
})

test('свой профиль стоит впереди семьи; пустая фаза из silentPhases не проваливается дальше', () => {
  const fake = {
    version: 1,
    clips: { own: { url: '/a/own.ogg' }, kind: { url: '/a/kind.ogg' }, family: { url: '/a/family.ogg' }, miss: { url: '/a/miss.ogg' } },
    profiles: {
      'spell-id:fire-bolt': { impact: ['own'], silentPhases: ['launch'] },
      'spell:flame:projectile': { cast: ['kind'] },
      'spell:flame': { cast: ['family'], launch: ['family'], impact: ['family'], miss: ['miss'] },
    },
  }
  const cue = cueFor('fire-bolt', 'projectile')
  assert.deepEqual(audio.combatAudioProfile(cue, 'contact', fake).clipIds, ['own'])
  assert.deepEqual(audio.combatAudioProfile(cue, 'start', fake).clipIds, ['kind'])
  assert.deepEqual(audio.combatAudioProfile(cue, 'launch', fake).clipIds, [], 'launch объявлен тишиной образца')
  assert.deepEqual(audio.combatAudioProfile({ ...cue, targetOutcomes: { foe: 'miss' } }, 'contact', fake).clipIds, ['miss'], 'промах — запись семьи')
  // Заклинание без своего эффекта не видит чужой spell-id профиль.
  assert.deepEqual(audio.combatAudioProfile(cueFor('produce-flame', 'projectile'), 'contact', fake).clipIds, ['family'])
})

test('массовое лечение сохраняет обе цели и одну реплику на команду в бою, журнале и повторе показа', async () => {
  const player = audio.createCombatAudio({
    manifest, muted: false, isVisible: () => true,
    audioContextFactory: () => ({
      state: 'running', currentTime: 0, destination: {},
      createGain: () => ({ connect() {}, gain: { setValueAtTime() {} } }),
    }),
    loader: async () => ({ duration: 1 }), setTimeout: () => 1,
  })
  assert.ok(await player.unlock())
  for (const spellId of ['prayer-of-healing', 'mass-healing-word', 'mass-cure-wounds']) {
    const events = (command, actor = 'mage') => ['a', 'b'].map(target => ({
      event_type: 'HealingApplied', event_id: [command, actor, target, spellId].join('/'),
      command_id: command, actor_id: actor, target_ids: [target],
      payload: { applied_amount: 8, spell_id: spellId },
    }))
    const cues = animation.combatAnimationCuesFromEvents(events('cast'))
    assert.deepEqual(cues.map(cue => cue.targetId), ['a', 'b'])
    assert.ok(player.schedule(cues[0]))
    assert.equal(player.schedule(cues[1]), null)
    assert.equal(player.schedule({ ...cues[0], audioGroupId: undefined }), null)
    const [journal] = animation.combatAnimationCuesFromBattleLog([{
      type: 'healing', id: 'log-' + spellId, commandId: 'cast', actorId: 'mage', targetId: 'b', spellId, healing: 8,
    }])
    assert.equal(player.schedule(journal), null)
    for (let i = 0; i < 2; i++) {
      assert.ok(player.schedule(cues[0], { preview: true }))
      assert.equal(player.schedule(cues[1], { preview: true }), null)
    }
    assert.ok(player.schedule(animation.combatAnimationCuesFromEvents(events('next'))[0]))
    assert.ok(player.schedule(animation.combatAnimationCuesFromEvents(events('cast', 'other'))[0]))
    for (const cue of animation.combatAnimationCuesFromEvents(events(undefined))) assert.ok(player.schedule(cue))
  }
})
