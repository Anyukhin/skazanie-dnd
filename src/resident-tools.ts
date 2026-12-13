import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { bead, cord, finish, paint, wrap, type Point } from './astohan-village-tailor'

const wood = '#975a2f', brass = '#deb16e', ink = '#432a20', paper = '#f2deb0'
const block = (at: Point, size: Point, color: string) => paint(new T.BoxGeometry(...size).translate(...at), color)
const ring = (r: number, y: number, color: string) => paint(new T.TorusGeometry(r, .005, 6, 18).rotateX(Math.PI / 2).translate(0, y, 0), color)

// Координаты отсчитываются от точки захвата ладонью, в клетках.
// Геометрия всех деталей в одной руке отрисовывается одним вызовом.
export function workTools(kind: string, role: string | undefined, scale: number) {
  function mesh(...parts: T.BufferGeometry[]) {
    const geo = mergeGeometries(parts)!
    for (const part of parts) part.dispose()
    const object = new T.Mesh(geo.scale(scale, scale, scale), finish(.08))
    object.name = 'resident-tool-' + kind
    object.castShadow = true
    object.userData.board3dPickable = false
    return object
  }
  const bowl = () => mesh(wrap([
    [.053, .101, .101, 0, brass], [.046, .1, .1, 0, wood],
    [-.014, .069, .069, 0, ink], [-.022, .044, .044, 0, wood], [-.022, 0, 0, 0, wood],
  ], 0, 20), bead([0, .032, 0], [.091, .009, .091], '#bf642e'))
  switch (kind) {
    case 'cook': return {
      left: bowl(),
      right: mesh(cord([[0, .053, 0], [0, 0, 0], [.016, -.087, 0]], .008, brass),
        bead([.017, -.088, 0], [.021, .034, .012], wood)),
    }
    case 'craft': return { right: mesh(
      cord([[0, -.048, 0], [0, .042, 0], [0, .154, 0]], .011, wood),
      block([0, .144, 0], [.053, .055, .129], '#847d78'),
      block([0, .144, .067], [.055, .057, .013], '#d7c8a9'),
      block([0, .147, -.084], [.041, .04, .063], '#655f5d')) }
    case 'fish': return { left: mesh(
      ...Array.from({ length: 5 }, (_, i) => ring(.056 + i * .003, i * .006, '#c7ac72').rotateX(1.38)),
      cord([[.052, .021, 0], [.061, -.056, 0], [.021, -.15, 0]], .003, brass),
      bead([.021, -.15, 0], [.012, .023, .012], '#d55532')) }
    case 'carry': return { left: role === 'водонос' ? mesh(
      wrap([[0, .087, .087, 0, wood], [-.169, .072, .072, 0, '#754321'], [-.17, 0, 0, 0, wood]], 0, 14),
      ring(.087, -.012, brass), ring(.075, -.146, ink),
      cord([[-.088, 0, 0], [0, .075, 0], [.088, 0, 0]], .006, ink),
      bead([0, -.025, 0], [.081, .004, .081], '#417f90')) : mesh(
      block([0, 0, 0], [.289, .18, .157], '#a96f3c'),
      ...[-1, 1].flatMap(side => [
        block([.081 * side, 0, 0], [.017, .19, .167], ink),
        block([0, .068 * side, 0], [.299, .018, .168], '#d39b61'),
      ])) }
    case 'trade': case 'study': return { left: mesh(
      block([0, 0, 0], [.172, .017, .19], '#773625'),
      block([0, .016, 0], [.156, .017, .177], paper),
      ...Array.from({ length: 6 }, (_, i) => block([-.009, .026, -.058 + i * .022], [.094 + .017 * Math.cos(i), .003, .005], ink)),
      block([.049, .03, -.11], [.016, .006, .081], '#b8402e')) }
    case 'tend': return { left: mesh(
      ...[-1, 0, 1].flatMap(s => [
        cord([[0, -.055, 0], [s * .012, .04, 0], [s * .055, .153, 0]], .004, '#78863c'),
        ...[1, 2, 3].map(i => bead([0, 0, 0], [.019, .042, .014], i % 2 ? '#749940' : '#9eb557')
          .rotateZ(-s * .58).translate(s * i * .018, i * .044, 0)),
        bead([s * .055, .153, 0], [.013, .021, .013], '#e3b764'),
      ])) }
    default: return {}
  }
}
