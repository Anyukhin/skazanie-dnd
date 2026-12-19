import type { SceneryKind } from '../scenery-kit'

type Piece = {
  kind: SceneryKind
  variant: 0 | 1
  scale: number
  yaw: number
  x: number
  z: number
}

type Placement =
  | { prop: string; asset: string; pieces: Piece[] }
  | { side: 'n' | 'w' | 'e' | 's'; x: number; z: number; piece: Piece; support?: string }
  | { water: true; x: number; z: number; piece: Piece }

// Поворот и сдвиг задаются в системе исходного предмета. У двухместной
// композиции есть один общий футпринт и одна проверка видимости.
function piece(kind: SceneryKind, variant: 0 | 1 = 0, scale = 1, yaw = 0, x = 0, z = 0): Piece {
  return { kind, variant, scale, yaw, x, z }
}

function at(prop: string, ...pieces: Piece[]): Placement {
  return { prop, asset: prop.replace(/-\d+$/u, ''), pieces }
}

function named(prop: string, asset: string, ...pieces: Piece[]): Placement {
  return { prop, asset, pieces }
}

function wall(x: number, z: number, side: 'n' | 'w' | 'e' | 's', piece: Piece, support?: string): Placement {
  return { x, z, side, piece, support }
}

function reeds(x: number, z: number, variant: 0 | 1, scale: number, yaw: number): Placement {
  return { x, z, water: true, piece: piece('reedBed', variant, scale, yaw) }
}

export const places: Readonly<Record<string, readonly Placement[]>> = {
  'astohan-stormberg': [
    // В кабинетах оставляем свободными столы и стены дворцовой прогулки.
    named('west-bench', 'bench', piece('stoneSeat', 0, 1.06, 90, 0, .28), piece('flowerUrn', 1, .8, 18, 0, -.62)),
    named('east-bench', 'bench', piece('stoneSeat', 1, 1.06, -90, 0, .28), piece('flowerUrn', 0, .8, -15, 0, -.62)),
  ],
  'astohan-redstone': [
    at('market_stall-393', piece('fruitStall', 0, 1.02)),
    at('pottery_stand-398', piece('potteryStand', 1, .78, 7)),
    at('street_planter-404', piece('flowerUrn', 0, 1.12)),
    at('cloth_bolts-397', piece('textileRack', 1, .73)),
    at('cloth_bolts-163', piece('textileRack', 0, .74, 90)),
    at('firewood_stack-335', piece('forgeStock', 1, .61, -90, -.21)),
    at('table_round-358', piece('breadBoard', 1, 1.15, -13)),
    at('table_small-40', piece('spiceJars', 0, .94, 8)),
    wall(53, 38, 'w', piece('guildSign', 0, .6), 'goods_baskets-162'),
    wall(57, 34, 'n', piece('wovenHanging', 0, .85)),
    wall(39, 11, 'n', piece('herbRail', 0, .77)),
    wall(26, 44, 'n', piece('herbRail', 1, .71), 'grain_sacks-385'),
  ],
  'astohan-mittlayd': [
    at('market_stall-166', piece('fruitStall', 1, 1.04)),
    at('grain_sacks-172', piece('ropeBales', 0, .85, -6)),
    at('pottery_stand-184', piece('potteryStand', 0, .83, 90)),
    at('cloth_bolts-185', piece('textileRack', 0, .75, -90)),
    at('cloth_bolts-267', piece('textileRack', 1, .72)),
    at('cargo_net-148', piece('ropeBales', 1, .89, 90)),
    at('cargo_net-156', piece('ropeBales', 0, .86, 5)),
    at('writing_desk-61', piece('writingDesk', 1, 1.15), piece('writingSet', 0, 1.06)),
    at('table_round-296', piece('breadBoard', 0, 1.2, 23)),
    at('table_long-307', piece('spiceJars', 1, 1, -6, -.65), piece('breadBoard', 1, .95, 4, .36)),
    wall(16, 3, 'n', piece('guildSign', 1, .61), 'grain_sacks-224'),
    wall(23, 48, 'n', piece('lanternBracket', 0, .72), 'grain_sacks-83'),
    wall(13, 26, 'w', piece('herbRail', 1, .79)),
    wall(31, 3, 'n', piece('wovenHanging', 1, .9)),
  ],
  'astohan-lomar-tower': [
    named('study-desk', 'writing_desk', piece('writingDesk', 0, 1.25), piece('writingSet', 0, 1, -2, .22), piece('starGlobe', 1, 1.08, 12, -.41)),
    at('table_small-73', piece('breadBoard', 0, .92, 12)),
    wall(20, 26, 'w', piece('wovenHanging', 1, .87)),
    wall(33, 15, 'n', piece('herbRail', 1, .77)),
  ],
  'astohan-forgotten-cliffs': [
    at('writing_desk-38', piece('writingDesk', 1, 1.2), piece('writingSet', 1, 1.04, -5)),
    wall(34, 6, 'w', piece('wovenHanging', 0, .87)),
    wall(16, 15, 'n', piece('herbRail', 0, .81)),
    at('mossy_rock-169', piece('mossColumn', 0, .95, 8)),
    at('mossy_rock-120', piece('mossColumn', 1, .76, -14)),
  ],
  'astohan-quiet-watch-camp': [
    at('firewood_stack-120', piece('campKettle', 1, .59, 0, -.19)),
    at('bedroll_cluster-114', piece('bedroll', 0, .64, 4)),
    at('bedroll_cluster-116', piece('bedroll', 1, .62, -6)),
    at('cargo_net-45', piece('ropeBales', 1, .88, 90)),
    at('table_small-72', piece('breadBoard', 0, .98, -6)),
    at('writing_desk-10', piece('writingDesk', 0, 1.12), piece('writingSet', 1, .97)),
    wall(44, 13, 'n', piece('wovenHanging', 1, .92)),
    wall(40, 30, 'n', piece('lanternBracket', 1, .72), 'grain_sacks-41'),
  ],
  'astohan-ash-watch': [
    named('burnt-cart', 'cart', piece('brokenWheel', 1, .68, 6, -.62)),
    at('firewood_stack-96', piece('charredBeams', 1, .85, 5)),
    at('grain_sacks-58', piece('ropeBales', 1, .89, 90)),
    at('broken_obelisk-135', piece('mossColumn', 1, .89)),
  ],
  'astohan-obsidian-pass': [
    named('wrecked-cart', 'cart', piece('brokenWheel', 0, .72, -4, -.6)),
    at('bedroll_cluster-21', piece('bedroll', 1, .63, 90)),
    at('bedroll_cluster-111', piece('bedroll', 0, .61, -9)),
  ],
  'astohan-smugglers-cave': [
    named('foreman-desk', 'writing_desk', piece('writingDesk', 1, 1.15, 180), piece('writingSet', 0, 1.09, 178)),
    at('bedroll_cluster-5', piece('bedroll', 1, .62, -4)),
    at('cargo_net-15', piece('ropeBales', 1, .88, 90)),
    at('table_small-20', piece('breadBoard', 0, .95, 9)),
    at('straw_bed-79', piece('bedroll', 0, 1.07, 90)),
    at('mossy_rock-136', piece('caveFungi', 1, 1.1)),
  ],
  'astohan-vulkanis-brazier': [
    at('table_small-98', piece('spiceJars', 1, 1.09, 6)),
    at('bedroll_cluster-95', piece('bedroll', 1, .64, 90)),
    at('straw_bed-94', piece('bedroll', 0, 1.08, -90)),
    at('bedroll_cluster-96', piece('bedroll', 0, .62, -5)),
  ],
  'astohan-mirror-lake': [
    reeds(46, 40, 0, .96, 0), reeds(47, 40, 1, .76, -11), reeds(49, 39, 0, .92, 90),
    reeds(53, 41, 1, 1.01, 0), reeds(42, 45, 0, .84, -8),
    at('mossy_rock-11', piece('mossColumn', 0, 1, 5)),
    at('table_small-27', piece('breadBoard', 1, .91, 6)),
    wall(59, 51, 'n', piece('herbRail', 0, .76)),
  ],
  'astohan-cursed-woods': [
    at('rotten_log-49', piece('forestRoots', 1, .9, 0, .27), piece('caveFungi', 0, .65, -12, -.59)),
    at('rotten_log-98', piece('forestRoots', 0, .9, 0, -.32), piece('caveFungi', 1, .84, 9, .56)),
    at('rotten_log-97', piece('forestRoots', 1, .92)),
    at('broken_obelisk-67', piece('mossColumn', 1, .94, -4)),
    reeds(18, 46, 1, .86, 7), reeds(19, 46, 0, .72, -14), reeds(27, 50, 1, .87, 90),
  ],
  'astohan-eldrin-heart': [
    at('broken_obelisk-74', piece('mossColumn', 0, .99)),
    at('mossy_rock-464', piece('mossColumn', 1, .77, 12)),
    at('mossy_rock-87', piece('forestRoots', 0, .73, -4)),
    at('giant_fungus-126', piece('caveFungi', 0, 1.63, 14)),
    reeds(51, 41, 0, .97, 0), reeds(50, 42, 1, .75, 12), reeds(53, 43, 0, .88, -6),
  ],
  'astohan-wild-forest': [
    at('mossy_rock-5', piece('forestRoots', 0, .76)),
    at('giant_fungus-23', piece('caveFungi', 1, 1.68, 11)),
    at('giant_fungus-22', piece('caveFungi', 0, 1.41, -16)),
    at('rotten_log-26', piece('forestRoots', 1, .9, 0, -.37), piece('caveFungi', 0, .83, 11, .52)),
    at('straw_bed-68', piece('bedroll', 1, 1.03, -90)),
    at('firewood_stack-65', piece('campKettle', 0, .59, 0, -.19)),
    reeds(34, 5, 0, .93, 0), reeds(35, 6, 1, .75, 90),
  ],
}
