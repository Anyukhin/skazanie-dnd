import { Color, MathUtils, MeshStandardMaterial, SkinnedMesh, type Group, type Object3D } from 'three'
import catalog from '../data/hero-appearance-v1.json'
import type { HeroAppearanceV1 } from './types'
import { sculptBeard, sculptFeatures, sculptHair, type Ancestry } from './hero-sculpture'

/** Мастер передаёт ключ варианта, а публичный игрок — локализованное название. */
function ancestryOf(species: string): Ancestry {
  const name = species.toLowerCase()
  if (/half-elf|полуэльф/u.test(name)) return 'half-elf'
  if (/half-orc|полуорк/u.test(name)) return 'half-orc'
  if (/elf|эльф|дроу/u.test(name)) return 'elf'
  if (/gnome|гном/u.test(name)) return 'gnome'
  if (/halfling|полурослик/u.test(name)) return 'halfling'
  if (/dwarf|дварф/u.test(name)) return 'dwarf'
  if (/tiefling|тифлинг/u.test(name)) return 'tiefling'
  if (/dragonborn|драконорожд/u.test(name)) return 'dragonborn'
  return 'human'
}

const pointedEars: Partial<Record<Ancestry, number>> = {
  elf: 1, 'half-elf': .6, gnome: .76, 'half-orc': .56, tiefling: .7,
}

const shapes = {
  oval:    { jaw: -.08, chin: 1.08, cheek: -.03, nose: -.08, brow: 2 },
  broad:   { jaw: .21, chin: 1.05, cheek: .08, nose: .22, brow: -1 },
  round:   { jaw: .08, chin: .84, cheek: .11, nose: -.15, brow: 4 },
  angular: { jaw: -.21, chin: 1.14, cheek: .08, nose: .06, brow: 0 },
}

function morph(mesh: SkinnedMesh, ancestry: Ancestry, look: HeroAppearanceV1) {
  const geometry = mesh.geometry
  const p = geometry.getAttribute('position')
  const shape = shapes[look.face]
  const ear = pointedEars[ancestry] ?? 0
  const cheek = shape.cheek + (ancestry === 'dwarf' ? .04 : 0)
  const jaw = shape.jaw + (ancestry === 'half-orc' ? .11 : 0)
  const nose = shape.nose + (ancestry === 'gnome' ? .62 : ancestry === 'dwarf' ? .28 : 0)
  // Общая поза привязки мужских основ Quaternius. Меняем координаты до
  // скиннинга, сохраняя исходные веса, UV и индексы. Все размеры в мм.
  for (let i=0; i<p.count; i++) {
    const x = p.getX(i)*1000, y = p.getY(i)*1000 - 1600, z = p.getZ(i)*1000 + 17
    const a = Math.abs(x)
    const lower = 1 - MathUtils.smoothstep(y, 3, 83)
    const side = MathUtils.smoothstep(a, 9, 43)
    const middle = Math.max(0, 1 - Math.abs(y-67)/55)
    const front = MathUtils.smoothstep(z, -12, 49)
    const width = 1 + side * (jaw*lower + cheek*middle) * front
    const tip = ear * MathUtils.smoothstep(a, 75, 91) * MathUtils.smoothstep(y, 64, 106)
    const bridge = MathUtils.smoothstep(z, 106, 123) * MathUtils.smoothstep(y, 29, 57)
    let nx = x * (width + nose*bridge) + Math.sign(x)*tip*60
    let ny = y + (y-65)*lower*(shape.chin-1)*front + tip*57
    let nz = z + nose*bridge*33 - tip*42
    if (mesh.name === 'Head_Eyebrows') ny += shape.brow + (look.face === 'angular' ? (a-30)*.22 : 0)
    if (mesh.name === 'Head_Face') {
      // Сводим открытый нижний срез затылка внутрь шеи даже при наклоне.
      const neck = (1 - front) * (1 - MathUtils.smoothstep(y, 15, 54))
      nx *= 1 - neck*.31
      nz *= 1 - neck*.32
    }
    p.setXYZ(i, nx/1000, (ny+1600)/1000, (nz-17)/1000)
  }
  p.needsUpdate = true
  // В исходном GLB нормали сжаты до Int8. Малые вклады треугольников
  // округлялись бы до нуля до нормализации, поэтому создаём Float32 заново.
  geometry.deleteAttribute('normal')
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  mesh.computeBoundingSphere()
}

function iris(material: MeshStandardMaterial, color: Color) {
  // На карте MI_Eyes белки, блик и зрачок уже нарисованы. Перекрашиваем
  // лишь кольцо радужки с сохранением теней, общий шейдер получает свой uniform.
  if (!material.map) { material.color.copy(color); return }
  material.onBeforeCompile = shader => {
    shader.uniforms.iris = { value: color }
    shader.fragmentShader = 'uniform vec3 iris;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      float radius = length(vMapUv - 0.5);
      float mask = smoothstep(0.030, 0.045, radius) * (1.0 - smoothstep(0.090, 0.105, radius));
      float light = clamp(0.50 + diffuseColor.r * 4.0, 0.55, 1.6);
      diffuseColor.rgb = mix(diffuseColor.rgb * 1.26, iris * light, mask * (1.0 - smoothstep(0.5, 0.9, diffuseColor.g)));
    `)
  }
}

function proportions(root: Group, head: Object3D, look: HeroAppearanceV1, race: Ancestry) {
  const small = race === 'gnome' || race === 'halfling'
  const broad = race === 'half-orc' || race === 'dragonborn'
  const torso = race === 'dwarf' ? 1.27 : small ? 1.14 : broad ? 1.10 : race === 'elf' ? .94 : 1
  const build = { slim: .86, balanced: 1, sturdy: 1.16 }[look.build]
  const width = torso * build
  const size = small ? 1.47 : race === 'dwarf' ? 1.32 : race === 'dragonborn' ? 1.21 : 1.10
  // Анимации UAL перемещают и вращают кости. Масштаб задаём один раз,
  // голову компенсируем относительно суммарного расширения таза и груди.
  const pelvis = root.getObjectByName('pelvis')
  const chest = root.getObjectByName('spine_03')
  if (!pelvis || !chest) return
  const hips = Math.sqrt(width)
  pelvis.scale.set(hips, 1, 1)
  chest.scale.set(hips, 1, hips)
  head.scale.set(size/width, size, size/hips)
}

/** Вызывается после отдельного parse GLB каждого героя, до калибровки его снаряжения. */
export function customizeHero(root: Group, species: string, look: HeroAppearanceV1) {
  const head = root.getObjectByName('Head')
  if (!head || !root.getObjectByName('Head_Face')) return
  const ancestry = ancestryOf(species)
  const skin = new Color(catalog.colors.skinTone[look.skinTone])
  const hair = new Color(catalog.colors.hairColor[look.hairColor])
  const eyes = new Color(catalog.colors.eyeColor[look.eyeColor])
  root.traverse(mesh => {
    if (!(mesh instanceof SkinnedMesh) || !(mesh.material instanceof MeshStandardMaterial)) return
    const material = mesh.material
    if (mesh.name === 'Male_Ranger_Head_Hood') mesh.visible = false
    if (mesh.name === 'Hair_SimpleParted') mesh.visible = look.hair === 'swept'
    if (mesh.name === 'Hair_Beard') mesh.visible = look.beard !== 'none' && look.beard !== 'moustache'
    if (mesh.name === 'Head_Face' || material.name === 'MI_Regular_Male') {
      // Умножение на обратный базовый тон оставляет румянец, губы и тени атласа.
      const base = new Color('#b37d59')
      material.color.setRGB(skin.r/base.r, skin.g/base.g, skin.b/base.b)
    }
    if (mesh.name === 'Head_Eyes') iris(material, eyes)
    if (mesh.name === 'Head_Eyebrows' || mesh.name.startsWith('Hair_')) material.color.copy(hair).multiplyScalar(2.4)
    if (mesh.visible && /^(?:Head_(?:Face|Eyes|Eyebrows)|Hair_Beard)$/u.test(mesh.name)) morph(mesh, ancestry, look)
  })
  proportions(root, head, look, ancestry)
  // В локальной системе правого плеча Quaternius +X направлен наружу.
  // Внутренний край пластины иначе проходит сквозь ткань на груди.
  root.getObjectByName('fighter-shoulder')?.position.set(.051, -.036, .01)
  const parted = root.getObjectByName('Hair_SimpleParted')
  if (!parted?.visible) sculptHair(head, look, hair)
  sculptBeard(head, look, hair)
  sculptFeatures(head, ancestry, skin, look)
  root.updateMatrixWorld(true)
  const hairMesh = parted?.visible ? parted : head.getObjectByName('hero-hair')
  if (hairMesh) {
    const fitHelmet = () => { hairMesh.visible = !head.getObjectByName('helmet-crown') }
    head.addEventListener('childadded', fitHelmet)
    head.addEventListener('childremoved', fitHelmet)
  }
}
