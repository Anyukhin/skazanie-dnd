import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Mesh, ShaderMaterial, Vector2 } from 'three'

type Point = { x: number; z: number }
export type SpellGroundOptions = {
  center: Point
  radius: number
  polygon?: readonly Point[]
  spellId?: string
  color?: string
  invalid?: boolean
  danger?: boolean
  reducedMotion?: boolean
  heightAt?: (x: number, z: number) => number
  visibleAt?: (x: number, z: number) => boolean
  lift?: number
}

export function spellAimColor(spellId?: string, color?: string, invalid?: boolean, danger?: boolean) {
  if (invalid) return '#ff5240'
  if (danger) return '#ff6845'
  switch (spellId) {
    case 'fireball': return '#ff913b'
    case 'shatter': return '#78dcff'
    case 'circle-of-death': return '#cf83ff'
    default: return color || '#ffce79'
  }
}

const maxCorners = 64
const steps = 80
const stride = steps + 1
const count = stride * stride

// Расстояние до контура вычисляется в мировых координатах. Триангуляция пола
// нужна только для проекции на рельеф, радиус от её шага не зависит.
const vertexShader = `
  attribute float coverage;
  varying float mask;
  varying vec2 ground;
  void main() {
    mask = coverage;
    ground = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`

const fragmentShader = `
  uniform vec2 center;
  uniform float radius;
  uniform int corners;
  uniform vec2 points[${maxCorners}];
  uniform vec3 tint;
  uniform float breath;
  uniform float warning;
  varying float mask;
  varying vec2 ground;

  float boundary(vec2 p) {
    if (corners == 0) return length(p - center) - radius;
    float nearest = 1.e12;
    float side = 1.;
    vec2 a = points[corners - 1];
    for (int i = 0; i < ${maxCorners}; i++) {
      if (i >= corners) break;
      vec2 b = points[i];
      vec2 ab = b - a;
      vec2 ap = p - a;
      vec2 delta = ap - ab * clamp(dot(ap, ab) / max(dot(ab, ab), 1.e-10), 0., 1.);
      nearest = min(nearest, dot(delta, delta));
      if ((a.y > p.y) != (b.y > p.y) && ap.x < ab.x * ap.y / ab.y) side *= -1.;
      a = b;
    }
    return side * sqrt(nearest);
  }

  void main() {
    vec2 p = ground - center;
    float d = boundary(ground);
    float pixel = max(.001, fwidth(d));
    float size = clamp(radius * .085, .14, .32);
    float diamond = abs(p.x) + abs(p.y);
    float aa = max(.001, fwidth(diamond));
    float mark = max(1. - smoothstep(.02, .02 + aa, abs(diamond - size)),
                     1. - smoothstep(size * .31, size * .31 + aa, diamond));
    if (warning > 1.) {
      float crossLine = abs(abs(p.x) - abs(p.y));
      mark = (1. - smoothstep(.032, .032 + aa, crossLine))
           * (1. - smoothstep(size, size + aa, max(abs(p.x), abs(p.y))));
    }
    float edge = 1. - smoothstep(.012 + .22 * pixel, .012 + 1.27 * pixel, abs(d));
    float halo = exp(-abs(d) / max(.11, pixel * 2.));
    float inside = 1. - smoothstep(-pixel, pixel, d);
    float focus = exp(-length(p) / size);
    float opacity = inside * (.20 + breath + .06 * min(1., warning))
                  + .46 * halo + .5 * edge + .44 * focus + .92 * mark;
    if (mask < .5 || opacity < .004) discard;
    vec3 ivory = vec3(1., .92, .74);
    vec3 ink = mix(tint, ivory, max(mark * .93, edge * .48));
    gl_FragColor = vec4(ink, min(.98, opacity));
    #include <colorspace_fragment>
  }`

export function createSpellGroundPreview() {
  const uniforms = {
    center: { value: new Vector2() }, radius: { value: 0 },
    points: { value: Array.from({ length: maxCorners }, () => new Vector2()) },
    corners: { value: 0 }, tint: { value: new Color() },
    warning: { value: 0 }, breath: { value: 0 },
  }
  const material = new ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })
  const geometry = new BufferGeometry()
  const positions = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage)
  const coverage = new BufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage)
  geometry.setAttribute('position', positions)
  geometry.setAttribute('coverage', coverage)
  const indices = new Uint16Array(steps * steps * 6)
  let cursor = 0
  for (let row = 0; row < steps; row++) {
    for (let col = 0; col < steps; col++) {
      const i = row * stride + col
      indices[cursor++] = i
      indices[cursor++] = i + stride
      indices[cursor++] = i + 1
      indices[cursor++] = i + 1
      indices[cursor++] = i + stride
      indices[cursor++] = i + stride + 1
    }
  }
  geometry.setIndex(new BufferAttribute(indices, 1))
  const mesh = new Mesh(geometry, material)
  mesh.name = 'spell-ground-preview'
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.renderOrder = 4
  mesh.raycast = () => {}

  let lastHeight: SpellGroundOptions['heightAt'], lastVisible: SpellGroundOptions['visibleAt']
  let left = 0, top = 0, spacing = 0, lastLift = 0, reduced = false
  function invalidate() { spacing = 0 }

  function update(options: SpellGroundOptions) {
    const { center, radius, polygon, heightAt, visibleAt, lift = .045 } = options
    mesh.visible = false
    if (!Number.isFinite(center.x) || !Number.isFinite(center.z) || !Number.isFinite(radius)) return
    let x = center.x, z = center.z, extent = radius
    if (polygon) {
      if (polygon.length < 3 || polygon.length > maxCorners) return
      let minX = x, maxX = x, minZ = z, maxZ = z
      for (let i = 0; i < polygon.length; i++) {
        const p = polygon[i]
        if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) return
        uniforms.points.value[i].set(p.x, p.z)
        minX = Math.min(minX, p.x)
        maxX = Math.max(maxX, p.x)
        minZ = Math.min(minZ, p.z)
        maxZ = Math.max(maxZ, p.z)
      }
      x = (minX + maxX) / 2
      z = (minZ + maxZ) / 2
      extent = Math.max(maxX - minX, maxZ - minZ) / 2
    }
    if (!(extent > 0)) return
    uniforms.center.value.set(center.x, center.z)
    uniforms.radius.value = radius
    uniforms.corners.value = polygon?.length ?? 0
    uniforms.tint.value.set(spellAimColor(options.spellId, options.color, options.invalid, options.danger))
    uniforms.warning.value = options.invalid ? 2 : options.danger ? 1 : 0
    reduced = !!options.reducedMotion
    if (reduced) uniforms.breath.value = 0
    mesh.visible = true

    // Смещение на целое число узлов позволяет повторно использовать высоты
    // при движении мыши. Сам контур и точка касания движутся непрерывно.
    const step = Math.ceil((extent + .7) * 32 / (steps / 2 - 1)) / 32
    const u = Math.round(x / step) - steps / 2, v = Math.round(z / step) - steps / 2
    const reuse = step === spacing && heightAt === lastHeight && visibleAt === lastVisible && lift === lastLift
    const dx = u - left, dz = v - top
    if (reuse && !dx && !dz) return
    const offset = dz * stride + dx
    for (let n = 0; n < count; n++) {
      // Читаем перекрывающиеся участки до перезаписи их значений.
      const i = offset >= 0 ? n : count - n - 1
      const col = i % stride, row = Math.floor(i / stride)
      const wx = (u + col) * step, wz = (v + row) * step
      if (reuse && col + dx >= 0 && col + dx < stride && row + dz >= 0 && row + dz < stride) {
        positions.setXYZ(i, wx, positions.getY(i + offset), wz)
        coverage.setX(i, coverage.getX(i + offset))
      } else {
        const h = heightAt?.(wx, wz) ?? 0
        positions.setXYZ(i, wx, Number.isFinite(h) ? h + lift : 0, wz)
        coverage.setX(i, Number.isFinite(h) && (visibleAt?.(wx, wz) ?? true) ? 1 : 0)
      }
    }
    positions.needsUpdate = coverage.needsUpdate = true
    left = u
    top = v
    spacing = step
    lastHeight = heightAt
    lastVisible = visibleAt
    lastLift = lift
  }

  function tick(seconds: number) {
    if (!reduced) uniforms.breath.value = .014 * Math.sin(seconds * 1.8)
  }
  function dispose() {
    mesh.removeFromParent()
    geometry.dispose()
    material.dispose()
    lastHeight = lastVisible = undefined
  }
  return { mesh, update, invalidate, tick, dispose }
}
