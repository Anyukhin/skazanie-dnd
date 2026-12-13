import * as THREE from 'three'
import { assemble, bronze, cedar, flax, gilt, half, ink, iron, jade, linen, oak, sides, teal, turn, walnut, wine, type Frame, type Recipe } from '../scenery-kit/workshop'
import { plankTop, rosette } from '../scenery-kit/details'
import type { Resources } from '../board3d-prop-resources'
import type { TacticalProp } from '../types'

function vial(f: Frame, color: string) {
  f.drum(color, [0, .051, 0], .046, .101, .043)
  f.drum(color, [0, .121, 0], .043, .04, .019)
  f.drum(color, [0, .151, 0], .019, .025)
  f.drum(bronze, [0, .162, 0], .025, .009)
  f.drum(cedar, [0, .174, 0], .016, .016)
  f.drum(linen, [0, .06, 0], .046, .039)
  f.drum(ink, [0, .068, 0], .047, .004)
}

const crystalStand: Recipe = (f, alt) => {
  const marble = alt ? '#776360' : '#354957'
  f.drum(ink, [0, .038, 0], .313, .076, .29, [0, 0, 0], 8)
  f.drum(marble, [0, .245, 0], .238, .349, .189, [0, 0, 0], 8)
  f.drum(bronze, [0, .104, 0], .262, .048, .248, [0, 0, 0], 8)
  f.drum(bronze, [0, .442, 0], .202, .073, .309)
  f.drum(marble, [0, .494, 0], .305, .032)
  for (let i = 0; i < 8; i++) {
    const p = f.local([0, 0, 0], [0, turn * i / 8, 0])
    p.box(gilt, [0, .274, .201], [.015, .27, .019], [-.137, 0, 0])
    p.oval(gilt, [0, .486, .287], [.041, .083, .041])
  }
}

const assayStation: Recipe = f => {
  plankTop(f, 1.64, .714, .588)
  for (const s of sides) {
    for (const t of sides) f.box(walnut, [s * .717, .265, t * .24], [.08, .53, .082])
    f.box(walnut, [0, .482, s * .26], [1.435, .11, .069])
    f.box(cedar, [s * .364, .48, .292], [.697, .093, .032])
    f.oval(bronze, [s * .364, .478, .318], [.062, .038, .046])
    f.box(walnut, [s * .749, .86, -.263], [.058, .571, .055])
  }
  plankTop(f, 1.488, .431, .171, walnut)
  for (let i = 0; i < 7; i++) {
    f.box(i % 2 ? wine : teal, [-.603 + .086 * i, .287, .043], [.079, .228, .252])
    f.box(flax, [-.603 + .086 * i, .334, .171], [.073, .008, .005])
  }
  f.box(oak, [0, 1.139, -.233], [1.575, .052, .178])
  f.box(walnut, [0, .878, -.233], [1.499, .042, .178])
  for (let i = 0; i < 9; i++) {
    const color = [jade, wine, teal][i % 3]
    vial(f.local([-.632 + i * .157, .899, -.22], [0, 0, 0], .78 + .13 * (i % 3)), color)
  }
  const scale = f.local([.278, .588, .091])
  scale.drum(iron, [0, .02, 0], .114, .04, .083)
  scale.drum(bronze, [0, .231, 0], .021, .424, .013)
  scale.rod(bronze, [-.228, .362, 0], [.228, .393, 0], .012)
  scale.oval(gilt, [0, .453, 0], [.054, .05, .054])
  for (const s of sides) {
    const basin = scale.local([.214 * s, .103 + s * .014, 0])
    basin.drum(bronze, [0, .021, 0], .043, .042, .098)
    for (let i = 0; i < 3; i++) {
      const a = i * turn / 3
      basin.rod(gilt, [.091 * Math.cos(a), .039, .091 * Math.sin(a)], [0, .273, 0], .003)
    }
  }
  f.drum('#796e64', [-.393, .674, .102], .082, .172, .142)
  f.drum(ink, [-.393, .761, .102], .113, .003)
  f.rod(cedar, [-.393, .745, .102], [-.576, .924, .119], .03, .024)
}

const tome: Recipe = f => {
  for (const s of sides) {
    const page = f.local([s * .089, .023, 0], [0, 0, s * .11])
    page.box(wine, [0, -.006, 0], [.18, .018, .248])
    page.box(linen, [0, .012, 0], [.166, .022, .222])
    for (let i = 0; i < 8; i++) page.box(ink, [0, .024, -.076 + i * .021], [.11 - .011 * (i % 3), .002, .004])
  }
}

const writingBoard: Recipe = f => {
  f.box(teal, [0, .007, 0], [.485, .014, .356])
  for (const side of sides) f.box(gilt, [0, .014, side * .161], [.461, .003, .005])
  for (let i = 0; i < 3; i++) {
    const p = f.local([-.117 + .087 * i, .016 + i * .004, .011], [0, -.22 + .18 * i, 0])
    p.box(flax, [0, 0, 0], [.163, .004, .23])
    for (let j = 0; j < 5; j++) p.box(ink, [0, .003, -.081 + j * .022], [.123 - j * .007, .001, .004])
  }
  rosette(f.local([.054, .029, .067], [-half, 0, 0], .036), wine, 6)
}

/** Мелочи со свободного пола собираются на стол только при видимости
 * обеих привязок. Форма карты, осмотр и блокирующие опоры сохраняются. */
export function furnishLaboratory(owned: Resources, props: TacticalProp[], models: Map<string, THREE.Group>) {
  const visible = new Map(props.map(p => [p.id.slice('astohan-lomar-tower:'.length), p]))
  const model = (name: string) => {
    const p = visible.get(name)
    return p && models.get(p.id)
  }
  const make = (name: string, recipe: Recipe, alt = false) => assemble(owned, 'laboratory/' + name, recipe, alt)
  const station = model('workbench-37')
  if (station) {
    station.clear()
    station.add(make('assay-station', assayStation))
    station.userData.surfaceHeight = .588
    station.rotation.y = Math.PI
  }
  for (const name of ['fire-ward-crystal', 'crystal_cluster-39']) {
    const crystal = model(name)
    if (!crystal) continue
    const specimen = new THREE.Group()
    specimen.add(...crystal.children)
    const size = new THREE.Box3().setFromObject(specimen).getSize(new THREE.Vector3())
    specimen.scale.setScalar(Math.min(.544 / size.x, .639 / size.y, .544 / size.z))
    specimen.position.y = .508
    crystal.add(specimen, make('specimen/' + name, crystalStand, name !== 'fire-ward-crystal'))
  }
  const display = model('vial_display_shelf-25')
  if (display && !visible.get('vial_display_shelf-25')?.interactive) {
    display.position.z = 23.744
    display.rotation.y = Math.PI
    for (const child of display.children) child.position.y += .779
  }
  const work = model('lab-work-table')
  if (!work || !work.userData.surfaceHeight) return
  const top = work.userData.surfaceHeight * work.scale.y
  function put(name: string, x: number, z: number, recipe?: Recipe) {
    const p = visible.get(name), m = model(name)
    if (!p || !m || p.blocksMove || p.interactive || p.interaction || !work) return
    if (recipe) {
      m.clear()
      m.add(make(name, recipe))
    } else m.scale.setScalar(.68)
    m.position.x = work.position.x + x
    m.position.z = work.position.z + z
    const tray = new THREE.Group()
    tray.add(...m.children)
    tray.position.y = top / m.scale.y
    m.add(tray)
  }
  put('single_book-23', -.274, .05, tome)
  put('desk_candlestick-24', -.77, -.073)
  put('alchemy_bottles-9', .71, -.059)
  put('ward-calculations', .156, .084, writingBoard)
}
