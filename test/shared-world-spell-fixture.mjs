import { materializeCatalogItem } from './kit/fixtures.mjs'

export const city = 'astohan-stormberg'
export const origin = { x: 1104, z: 224, floor: 0 }
export const destination = { x: 1104, z: 234 }

export async function cityState(code) {
  const pouch = await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'component-pouch', quantity: 1 })
  const ids = ['mirta', 'runa']
  return {
    sessionCode: code, partyMemberIds: ids, activePlayerId: 'mirta', engine_mode: 'enforce',
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    players: ids.map((id, i) => ({
      id, name: id, character: id, characterClass: 'wizard', level: 5, hp: 40, maxHp: 40, armor: 14, speed: 30,
      x: 3 + i, y: 3, proficiency: 3, abilities: { str: 10, dex: 14, con: 14, int: 18, wis: 12, cha: 10 },
      inventory: i ? [] : [pouch], knownSpellIds: ['fireball', 'shatter'], preparedSpellIds: ['fireball', 'shatter'],
    })),
    scene: { title: 'Площадь', location: 'Штормберг', location_id: city, turn: 1, cells: [] },
    mechanics: {
      positions: {
        mirta: { x: 3, y: 3, world: { location_id: city, x: origin.x, z: origin.z } },
        runa: { x: 4, y: 3, world: { location_id: city, x: 1104, z: 222 } },
      },
      resources: { mirta: { spell_slots_3: { current: 2, max: 2 }, spell_slots_2: { current: 3, max: 3 } } },
    },
  }
}
