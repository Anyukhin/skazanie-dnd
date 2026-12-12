import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { bead, cord, paint, panel, wrap } from '../../src/astohan-village-tailor'

// Локальное затенение на полу и на дереве. Одна геометрия для всех
// поверхностей под фигурой, прозрачность меняется с высотой предмета.
export function contactShadows(root: T.Group) {
  const shape = new T.RingGeometry(0, 1, 24, 6).rotateX(-Math.PI / 2)
  const positions = shape.getAttribute('position')
  const color: number[] = []
  for (let i = 0; i < positions.count; i++) {
    const radius = Math.hypot(positions.getX(i), positions.getZ(i))
    color.push(.023, .009, .004, (1 - radius * radius) ** 3)
  }
  shape.setAttribute('color', new T.Float32BufferAttribute(color, 4))
  const shadows = Array.from({ length: 3 }, () => {
    const mat = new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false })
    const shadow = new T.Mesh(shape, mat)
    shadow.renderOrder = 1
    root.add(shadow)
    return shadow
  })
  return {
    foot(index: number, x: number, z: number, lift: number) {
      const shadow = shadows[index]
      shadow.scale.set(.13, 1, .213)
      shadow.position.set(x, .005, z + .047)
      shadow.material.opacity = .54 - lift * .39
    },
    cup(table: number, fade: number) {
      const shadow = shadows[2]
      shadow.visible = fade > 0
      shadow.position.set(-.108, table + .002, .318)
      shadow.scale.set(.101, 1, .074)
      shadow.material.opacity = .68 * fade
    },
    dispose() {
      shape.dispose()
      shadows.forEach(shadow => shadow.material.dispose())
    },
  }
}

function prop(name: string, parts: T.BufferGeometry[]) {
  const shape = mergeGeometries(parts)
  parts.forEach(part => part.dispose())
  const mesh = new T.Mesh(shape, new T.MeshStandardMaterial({ vertexColors: true, roughness: .57, side: T.DoubleSide }))
  mesh.name = name
  mesh.castShadow = mesh.receiveShadow = true
  return mesh
}

const brass = '#db9a4f', copper = '#885022', dark = '#492413'

function mug(wood: string) {
  const staves = panel(64, 3, (u, row) => {
    const a = u * Math.PI * 2, i = Math.round(u * 64), edge = i % 4 === 0
    const radius = [.044, .049, .048, .044][row] - (edge ? .0018 : 0)
    return [Math.sin(a) * radius, [-.06, -.036, .031, .06][row], Math.cos(a) * radius,
      edge ? dark : wood, i % 8 < 4 ? .88 : 1.07]
  })
  return [
    staves, paint(new T.CircleGeometry(.045, 16).rotateX(Math.PI / 2).translate(0, -.06, 0), dark),
    ...[-.054, -.034, .032, .054].map(y => {
      const r = Math.abs(y) > .05 ? .048 : .051
      return wrap([[y + .006, r - .008, r - .008, 0, copper], [y + .006, r, r, 0, brass],
        [y - .005, r, r, 0, brass], [y - .006, r - .005, r - .005, 0, copper]], 0, 20)
    }),
    cord([[-.041, .038, 0], [-.072, .034, 0], [-.081, .012, 0], [-.08, -.02, 0],
      [-.068, -.034, 0], [-.042, -.034, 0]], .008, brass),
    bead([0, .052, 0], [.044, .01, .044], '#e9c680'),
    ...Array.from({ length: 10 }, (_, i) => bead([.032 * Math.cos(i * 2.4), .057, .032 * Math.sin(i * 2.4)],
      [.01, .006 + .004 * Math.cos(i), .01], '#ffe0a2')),
  ]
}

export function tableware(id: string, index: number) {
  if (id === 'elsa') return prop('linen', [
    bead([0, 0, 0], [.083, .016, .06], '#d7c69a'),
    ...[-1, 0, 1].map(i => cord([[-.062, .007, i * .023], [-.024, .012, i * .028],
      [.015, .014, i * .023], [.062, .006, i * .025]], .009, '#eedfb0')),
  ])
  if (id !== 'tim') return prop('tankard', mug(['#a95f2c', '#ba803c', '#894128'][index % 3]))
  const tray = prop('serving-tray', [
    paint(new T.CylinderGeometry(.151, .148, .012, 32), '#813a18'),
    wrap([[.024, .146, .146, 0, copper], [.024, .155, .155, 0, brass],
      [.009, .155, .155, 0, dark], [-.005, .151, .151, 0, brass]], 0, 32),
  ])
  tray.add(prop('order', [-1, 1].flatMap(sign => mug('#ae652d')
    .map(g => g.rotateY(sign < 0 ? 0 : Math.PI).translate(sign * .061, .066, 0)))))
  return tray
}
