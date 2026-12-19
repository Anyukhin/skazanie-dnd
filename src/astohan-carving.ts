import { DoubleSide, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, TorusGeometry } from 'three'
import { sculpture, weatherSurface, type Point } from './astohan-creature-sculpt'
import { registerAstohanRig } from './astohan-figure-rig'

export const patina = '#247473', brass = '#bd8141', gilt = '#f7cb73', chalk = '#f0d7ae', ink = '#20192c'

/** Объёмный штрих с килем. Изгиб привязан к своей кости, цвет меняется от корня к концу. */
export function carving(root: Group, roughness: number, wear = .51, twoSided = false) {
  const { loft, oval, limb, rock } = sculpture(undefined, roughness, 0)
  const side = twoSided ? DoubleSide : undefined

  function stroke(parent: Group, a: Point, b: Point, c: Point, width: number, start: string, middle: string, tip = middle, depth = .48) {
    const wide: Point = Math.abs(c[0] - a[0]) > Math.hypot(c[1] - a[1], c[2] - a[2]) ? [0, 1, 0] : [1, 0, 0]
    const blend = (p: Point, q: Point, t: number): Point => [
      p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t,
    ]
    return loft(parent, [
      [...a, width * .54, width * depth * .56, start],
      [...blend(a, b, .72), width * .94, width * depth, middle],
      [...blend(b, c, .19), width, width * depth * .89, middle],
      [...blend(b, c, .69), width * .58, width * depth * .46, tip],
      [...c, .001, .001, tip],
    ], 7, .14, wide)
  }

  function ring(parent: Group, at: Point, radius: number, wire: number, color: string) {
    const hoop = new Mesh(new TorusGeometry(radius, wire, 5, 14), new MeshStandardMaterial({ color, roughness }))
    parent.add(hoop)
    hoop.position.set(...at)
    return hoop
  }

  // Новые детали получают тот же материал, что и основа. Шероховатость
  // наносится уже после объединения сеток, без отдельного прохода на каждый штрих.
  function finish() {
    root.traverse(node => {
      if (!(node instanceof Mesh)) return
      // На сечениях торса и плоских щитках исходная развёртка отсутствует.
      // Достаточно наклонной проекции, чтобы сохранить UV всего сустава.
      if (!node.geometry.hasAttribute('uv')) {
        const p = node.geometry.getAttribute('position')
        const uv = []
        for (let i = 0; i < p.count; i++) uv.push(p.getX(i) + p.getZ(i) * .54, p.getY(i) - p.getZ(i) * .38)
        node.geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
      }
      if (node.name) return
      node.name = 'carved-detail'
      node.userData.board3dPickable = false
      if (side !== undefined) node.material.side = side
    })
    registerAstohanRig(root, () => {
      weatherSurface(root, wear)
      return undefined
    })
    return root
  }

  return { loft, oval, limb, rock, stroke, ring, finish }
}
