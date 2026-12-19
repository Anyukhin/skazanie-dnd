import * as T from 'three'
import { markGuides, paintGuides } from '../../src/combat-guides'
import type { WorldCombat } from '../../src/open-world-combat'
import { meters, type CombatPoint } from '../../src/world-combat-measures'

// Отметки лежат на исходном рельефе. При наведении меняется только
// рисунок. Новая геометрия нужна при смене места, этажа или видимой части.
export function createCampGuides(scene: T.Scene, field: HTMLCanvasElement, height: (x: number, z: number) => number) {
  const span = meters(5)
  function build(state: WorldCombat, origin: CombatPoint) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
    for (const { x, y } of state.cells) {
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x + 1)
      bottom = Math.max(bottom, y + 1)
    }
    const width = right - left, depth = bottom - top
    const size = Math.min(64, 2048 / Math.max(width, depth))
    const canvas = field.ownerDocument.createElement('canvas')
    canvas.width = Math.ceil(width * size)
    canvas.height = Math.ceil(depth * size)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const texture = new T.CanvasTexture(canvas)
    texture.colorSpace = T.SRGBColorSpace
    texture.generateMipmaps = false
    texture.minFilter = T.LinearFilter
    const w = canvas.width / size * span, d = canvas.height / size * span
    const geometry = new T.PlaneGeometry(w, d, Math.min(256, width * 5), Math.min(256, depth * 5))
    geometry.rotateX(-Math.PI / 2)
    geometry.translate(origin.x + (left - .5) * span + w / 2, 0, origin.z + (top - .5) * span + d / 2)
    const p = geometry.attributes.position
    for (let i = 0; i < p.count; i++) p.setY(i, height(p.getX(i), p.getZ(i)) + .074)
    const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({
      map: texture, transparent: true, depthWrite: false, toneMapped: false,
    }))
    mesh.raycast = () => {}
    mesh.name = 'combat-guides'
    scene.add(mesh)
    ctx.translate(-left * size, -top * size)
    ctx.beginPath()
    for (const { x, y } of state.cells) ctx.rect(x * size, y * size, size, size)
    ctx.clip()
    return {
      draw(guides: NonNullable<WorldCombat['guides']>) {
        ctx.clearRect(left * size, top * size, canvas.width, canvas.height)
        paintGuides(ctx, size, guides)
        texture.needsUpdate = true
      },
      dispose() {
        mesh.removeFromParent()
        texture.dispose()
        mesh.material.dispose()
        geometry.dispose()
      },
    }
  }
  let layer: ReturnType<typeof build>
  let surface = '', drawing = ''
  function sync(state: WorldCombat | null, origin: CombatPoint | null) {
    const guides = state?.guides
    if (!guides || !state?.cells.length || !origin) {
      if (layer) {
        layer.dispose()
        layer = undefined
        markGuides(field)
      }
      return
    }
    const key = JSON.stringify([origin.x, origin.z, state.center.floor, state.cells.map(({ x, y }) => [x, y])])
    if (!layer || surface !== key) {
      layer?.dispose()
      layer = build(state, origin)
      surface = key
      drawing = ''
    }
    const signature = JSON.stringify(guides)
    if (layer && drawing !== signature) {
      layer.draw(guides)
      markGuides(field, guides)
      drawing = signature
    }
  }
  return { sync }
}
