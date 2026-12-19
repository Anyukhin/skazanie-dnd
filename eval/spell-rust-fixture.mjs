// Начальные условия для обоих прогонов Rust. Статус, цену и эффект получает движок.
import { materializeCatalogItem } from '../server/item-catalog.mjs'
import { createTacticalMap, serializeTacticalMap, setDoor, setEdge } from '../server/tactical-map.mjs'
import { readFileSync } from 'node:fs'
import { spellRuntimeFixture } from './spell-runtime-audit.mjs'

export function rustSpellFixture(id) {
  const input = spellRuntimeFixture(id)
  const { state, command } = input
  const [caster, ally] = state.players
  const [enemy] = state.enemies
  const { conditions, death } = state.mechanics
  if (id === 'feather-fall') {
    // В исходном стенде все реакции, кроме Контрзаклинания, ждут попадания.
    // Только окно падения с исходной высотой проверяет само приземление.
    const { id: windowId, action_ids, action_options } = state.mechanics.combat.reaction_window
    state.mechanics.positions.caster.altitude_ft = 20
    state.mechanics.combat.reaction_window = { id: windowId, trigger: 'fall', actor_id: caster.id,
      source_actor_id: caster.id, target_id: caster.id, action_ids, action_options, altitude_ft: 20 }
    command.reaction_window_id = windowId
    delete command.target_id
    delete command.target_ids
  }
  if (id === 'polymorph') enemy.challenge_rating = '2'
  if (id === 'fly') {
    command.target_id = caster.id
    command.target_ids = [caster.id]
  }
  if (id === 'disguise-self') command.spell_option = 'guard'
  if (id === 'find-familiar') {
    caster.inventory.push({ id: 'incense', catalog_id: 'srd_5_2_1:material-familiar-incense', quantity: 1 })
  }
  if (id === 'contingency') {
    caster.inventory.push({ id: 'ivory', catalog_id: 'srd_5_2_1:material-ivory-statuette-1500gp', portrait_actor_id: caster.id, quantity: 1 })
    caster.knownSpellIds.push('mirror-image')
    caster.preparedSpellIds.push('mirror-image')
    command.spell_option = 'damage-mirror'
  }
  if (['magic-mouth', 'detect-thoughts', 'modify-memory', 'speak-with-dead', 'move-earth'].includes(id)) {
    state.mechanics.combat.active = false
  }
  if (['magic-mouth', 'detect-thoughts', 'modify-memory'].includes(id)) {
    const resident = 'astohan-stormberg-citadel-resident-0'
    state.scene.location_id = 'astohan-stormberg'
    state.mechanics.positions.caster.world = { location_id: state.scene.location_id, x: 1000, z: 124 }
    command.target_id = resident
    command.target_ids = [resident]
    if (id === 'magic-mouth') {
      caster.inventory.push({ id: 'jade', catalog_id: 'srd_5_2_1:material-magic-mouth-10gp', quantity: 1 })
      command.spell_option = 'once|bell|Пора менять караул.'
    } else if (id === 'detect-thoughts') {
      command.spell_option = 'surface'
    } else {
      state.worldConversations = [{ id: 'talk', npc_id: resident, hero_id: caster.id, visibility: 'specific_player',
        recorded_at_minutes: 0, player_message: 'Кто здесь был?', npc_reply: 'Заходил лоцман.' }]
      Object.assign(command, { memory_mode: 'replace', memory_event_id: 'talk', memory_text: 'Заходил торговец.' })
    }
  }
  if (id === 'speak-with-dead') {
    const { maps } = JSON.parse(readFileSync(new URL('../data/authored-location-maps-v1.json', import.meta.url), 'utf8'))
    state.scene.location_id = 'astohan-ash-watch'
    state.scene.map = maps.find(map => map.locationId === state.scene.location_id)
    delete state.scene.cells
    Object.assign(caster, { x: 44, y: 11 })
    state.mechanics.positions.caster = { x: caster.x, y: caster.y }
  }
  if (['move-earth', 'passwall', 'telekinesis'].includes(id)) {
    const material = id === 'move-earth' ? 'earth' : 'stone'
    const map = createTacticalMap({ width: 20, height: 8, fill: { passable: true, revealed: true, material } })
    if (id === 'passwall') {
      setEdge(map, 4, 2, 5, 2, { kind: 'wall' })
      command.spell_option = 'east'
    }
    state.scene.map = serializeTacticalMap(map)
    delete state.scene.cells
    if (id === 'telekinesis') {
      state.scene.map.props.push({ id: 'cargo', assetId: 'crate', x: 4.5, y: 3.5, footprint: [{ x: 4, y: 3 }], looseWeightLb: 100, blocksMove: true })
      command.item_id = 'cargo'
      command.to = { x: 7, y: 3 }
    }
  }
  if (input.profile.stabilizesDying) {
    command.target_id = ally.id
    command.target_ids = [ally.id]
  }
  if (id === 'magic-weapon' || id === 'elemental-weapon') {
    command.item_id = 'ally-club'
    ally.inventory.push(materializeCatalogItem('srd_5_2_1:club', { id: command.item_id, quantity: 1, equipped: true }))
  }
  if (id === 'thaumaturgy') {
    const map = createTacticalMap({ width: 20, height: 8, fill: { passable: true, revealed: true } })
    setDoor(map, { id: 'gate', x: 4, y: 2, dir: 'e', state: 'closed', blocksMove: true, blocksSight: true })
    state.scene.map = serializeTacticalMap(map)
    delete state.scene.cells
    command.door_id = 'gate'
  }
  if (id === 'animal-friendship') {
    enemy.creature_type = 'beast'
    enemy.abilities.int = 2
  }
  if (id === 'warding-bond') {
    for (const actor of [caster, ally]) {
      actor.inventory.push({ id: 'ring-' + actor.id, catalog_id: 'srd_5_2_1:material-platinum-ring-50gp', equipped: true, quantity: 1 })
    }
  }
  if (id === 'goodberry') command.spell_option = '10'
  if (id === 'protection-from-evil-and-good') {
    caster.inventory.push(materializeCatalogItem('srd_5_2_1:holy-water', { id: 'holy', quantity: 1 }))
  }
  if (id === 'lesser-restoration' || id === 'greater-restoration') {
    command.spell_option = id === 'lesser-restoration' ? 'blinded' : 'charmed'
    conditions[command.target_id] = [{ id: command.spell_option, effect_id: 'affliction', duration: null }]
  }
  if (id === 'remove-curse') {
    conditions[command.target_id] = [{ id: 'hexed:caster', spell_id: 'hex', effect_id: 'curse', duration: null }]
  }
  if (id === 'gentle-repose') {
    ally.hp = 0
    death.heroes.ally = { status: 'dead', died_world_minutes: 0, died_round: 1 }
    conditions.ally = [{ id: 'dead', duration: null, died_world_seconds: 0 }]
  }
  if (id === 'heat-metal') {
    enemy.inventory = [materializeCatalogItem('srd_5_2_1:chain-mail', { id: 'mail', quantity: 1, equipped: true })]
  }
  if (id === 'conjure-barrage' || id === 'conjure-volley') command.spell_option = 'piercing'
  if (id === 'swift-quiver') {
    caster.inventory.find(item => item.catalog_id === 'srd_5_2_1:quarterstaff').equipped = false
    caster.inventory.find(item => item.catalog_id === 'srd_5_2_1:longbow').equipped = true
  }
  return input
}
