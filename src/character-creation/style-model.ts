import { Box3, Color, Group, Mesh, Vector3 } from 'three'
import catalog from '../../data/hero-appearance-v1.json'
import { sculptHair, sculptBeard } from '../hero-sculpture'
import type { HeroAppearanceV1 as Look } from '../types'

// На голой голове нет обработчика подгонки причёски под шлем. Короткая
// борода нужна, чтобы customizeHero подогнал сетку GLB под форму челюсти.
export function styleBase(look: Look): Look {
  return { ...look, hair: 'bald', beard: 'short' }
}

// Один экземпляр GLB на всю серию. Детали остаются дочерними узлами модели,
// поэтому её dispose освобождает и видимые, и отложенные варианты.
export function mountStyles(model: Group) {
  const head = model.getObjectByName('Head')
  if (!head) throw new Error('В модели нет головы')
  const swept = model.getObjectByName('Hair_SimpleParted')
  const short = model.getObjectByName('Hair_Beard')
  const variants = new Map<string, Group>()

  return (look: Look) => {
    const color = new Color(catalog.colors.hairColor[look.hairColor])
    if (swept) swept.visible = look.hair === 'swept'
    if (short) short.visible = look.beard !== 'none' && look.beard !== 'moustache'
    for (const variant of variants.values()) variant.visible = false
    for (const feature of ['hair', 'beard'] as const) {
      if (feature === 'hair' && swept?.visible) continue
      const key = feature + '-' + look[feature]
      let group = variants.get(key)
      if (!group) {
        group = new Group()
        if (feature === 'hair') sculptHair(group, look, color)
        else sculptBeard(group, look, color)
        head.add(group)
        variants.set(key, group)
      }
      group.visible = true
    }
  }
}

// Границы считаем в плоскости камеры после поворота. Учитываем кончики
// рогов, кос и усов, но не удлиняем кадр ради шеи или наплечника.
export function styleBounds(figure: Group, feature: 'hair' | 'beard') {
  const box = new Box3()
  const point = new Vector3()
  figure.updateMatrixWorld(true)
  figure.traverseVisible(mesh => {
    if (!(mesh instanceof Mesh) || !/^(species-Head|Head_Face|Hair_SimpleParted|Hair_Beard|hero-hair|hero-beard|hero-features)$/u.test(mesh.name)) return
    // В ряду причёсок не отдаляем лицо из-за длинной бороды на груди.
    if (feature === 'hair' && mesh.name === 'hero-beard') return
    const count = mesh.geometry.getAttribute('position').count
    for (let i = 0; i < count; i++) {
      mesh.getVertexPosition(i, point)
      if (mesh.name === 'hero-features' && point.y < 0) continue
      box.expandByPoint(point.applyMatrix4(mesh.matrixWorld))
    }
  })
  if (box.isEmpty()) throw new Error('В модели нет лица')
  return box
}
