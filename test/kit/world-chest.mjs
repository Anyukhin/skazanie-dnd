/** Руна у сундука в ратуше, Лейф в той же комнате за пределами досягаемости. */
export function worldChestState(code) {
  const location_id = 'astohan-stormberg'
  const heroes = ['runa', 'leif']
  return {
    sessionCode: code, partyMemberIds: heroes, activePlayerId: 'runa', engine_mode: 'enforce',
    campaignConcept: { campaign_mode: 'adventure', arc: { version: 'skazanie:scenario-arc-v1', scenario_id: 'astohan-dragon-hunt', scenario_version: 1 } },
    players: heroes.map((id, i) => ({ id, character: id, hp: 15, maxHp: 20, x: 2 + i, y: 3, inventory: [] })),
    scene: { title: 'Площадь', location: 'Штормберг', location_id, turn: 1, cells: [] },
    mechanics: { positions: {
      runa: { x: 2, y: 3, world: { location_id, x: 1098.2, z: 202.55 } },
      leif: { x: 3, y: 3, world: { location_id, x: 1099.4, z: 202.25 } },
    } },
  }
}
