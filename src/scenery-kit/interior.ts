import { bouquet, plankTop, rosette, tapestry } from './details'
import { ash, blue, bronze, cedar, flax, gilt, half, ink, linen, oak, sides, teal, walnut, wine, type Recipe } from './workshop'

export const writingDesk: Recipe = (f, alt) => {
  const stain = alt ? oak : walnut, leather = alt ? teal : wine
  plankTop(f, 1.14, .62, .536, stain)
  f.box(leather, [0, .537, 0], [.88, .002, .444])
  for (const s of sides) {
    f.box(gilt, [0, .539, .205 * s], [.86, .002, .008])
    f.box(gilt, [.42 * s, .539, 0], [.008, .002, .42])
    f.box(stain, [.458 * s, .399, 0], [.061, .148, .46])
    f.box(stain, [.458 * s, .119, 0], [.059, .059, .508])
    for (const t of sides) {
      const leg = f.local([.458 * s, 0, .217 * t])
      leg.drum(bronze, [0, .029, 0], .052, .058, .042)
      leg.drum(stain, [0, .18, 0], .029, .265, .051, [0, 0, 0], 8)
      leg.oval(stain, [0, .273, 0], [.134, .137, .134])
      for (const y of [.077, .219, .322]) leg.drum(gilt, [0, y, 0], .05, .014)
      leg.box(stain, [0, .402, 0], [.109, .157, .109])
    }
    f.box(stain, [0, .4, .216 * s], [.93, .146, .071])
    f.box(bronze, [0, .487, .304 * s], [1.124, .012, .012])
  }
  f.box(stain, [0, .12, -.106], [.924, .048, .052])
  for (const i of [-1, 0, 1]) {
    const drawer = f.local([.267 * i, .403, .259])
    drawer.box(oak, [0, 0, 0], [.259, .114, .028])
    drawer.box(stain, [0, 0, .015], [.228, .089, .01])
    drawer.oval(gilt, [0, .01, .029], [.045, .045, .031])
    drawer.hoop(bronze, [0, -.014, .038], .022, .005)
  }
}

export const textileRack: Recipe = (f, alt) => {
  const fabrics = alt ? [wine, flax, blue] : [teal, wine, '#cf752c']
  for (const s of sides) {
    const upright = f.local([s * .52, 0, 0])
    upright.box(oak, [0, .042, 0], [.117, .084, .502])
    upright.box(walnut, [0, .63, 0], [.066, 1.164, .071])
    for (const t of sides) upright.rod(cedar, [0, .079, .205 * t], [0, .34, 0], .024)
    upright.drum(bronze, [0, 1.106, 0], .059, .049)
    upright.oval(gilt, [0, 1.213, 0], [.092, .127, .092])
    f.drum(cedar, [0, s < 0 ? .246 : 1.14, 0], .034, 1.198, .034, [0, 0, half])
  }
  fabrics.forEach((fabric, i) => {
    const bolt = f.local([.295 * (i - 1), 0, 0])
    bolt.drum(fabric, [0, 1.14, 0], .065, .278, .065, [0, 0, half])
    tapestry(bolt.local([0, 1.14, .063]), .278, .72 + .066 * ((i + +alt) % 3), fabric, linen)
    bolt.box(fabric, [0, .77, -.057], [.277, .74, .014])
    bolt.drum(fabric, [0, .246, 0], .115, .277, .115, [0, 0, half])
    for (const s of sides) bolt.drum(flax, [s * .084, .246, 0], .118, .019, .118, [0, 0, half])
  })
}

export const stoneSeat: Recipe = (f, alt) => {
  const stone = alt ? '#8a8e8b' : '#cbb89c', relief = alt ? '#536068' : ash
  for (const s of sides) {
    const foot = f.local([s * .396, 0, 0])
    foot.box(relief, [0, .032, 0], [.224, .064, .442])
    foot.box(stone, [0, .086, 0], [.188, .048, .403])
    foot.box(stone, [0, .187, 0], [.139, .16, .346])
    foot.box(relief, [0, .273, 0], [.182, .061, .395])
    foot.box(stone, [0, .311, 0], [.234, .04, .443])
    for (const t of sides) {
      foot.oval(relief, [0, .18, t * .171], [.117, .117, .02])
      rosette(foot.local([0, .18, t * .183], [0, t < 0 ? Math.PI : 0, 0], .046), stone)
    }
    foot.box(stone, [s * .13, .452, 0], [.12, .063, .4])
    foot.drum(stone, [s * .13, .462, 0], .052, .426, .052, [half, 0, 0])
    foot.drum(relief, [s * .13, .462, .213], .028, .009, .028, [half, 0, 0])
  }
  f.box(relief, [0, .359, 0], [1.14, .066, .451])
  f.box(stone, [0, .404, 0], [1.19, .053, .489])
  if (alt) {
    f.box(wine, [0, .454, 0], [.754, .051, .398])
    for (const s of sides) f.box(flax, [s * .315, .457, 0], [.021, .049, .4])
  }
}

export const flowerUrn: Recipe = (f, alt) => {
  const stone = alt ? '#d2bc9e' : '#759494'
  f.box(ash, [0, .034, 0], [.335, .068, .335])
  f.drum(stone, [0, .093, 0], .17, .058, .11)
  f.drum(stone, [0, .173, 0], .09, .12, .076)
  f.drum(bronze, [0, .236, 0], .118, .04)
  f.drum(stone, [0, .349, 0], .119, .215, .239)
  for (let i = 0; i < 16; i++) {
    const flute = f.local([0, 0, 0], [0, Math.PI * i / 8, 0])
    flute.rod(stone, [0, .241, .103], [0, .459, .224], .014, .035)
  }
  f.drum(stone, [0, .469, 0], .259, .05)
  f.drum(ink, [0, .495, 0], .212, .006)
  f.hoop(stone, [0, .501, 0], .238, .024, [half, 0, 0])
  bouquet(f.local([0, .51, 0]), alt ? '#ed7031' : '#cb3257')
}
