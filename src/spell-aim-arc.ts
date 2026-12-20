import * as THREE from 'three'

type Point = Pick<THREE.Vector3, 'x' | 'y' | 'z'>
export interface SpellAimArcOptions {
  /** Координаты руки и центра метки в системе родителя дуги. */
  from: Point
  to: Point
  color?: THREE.ColorRepresentation
  blocked?: boolean
  /** Доля прямого пути до первой преграды. */
  blockedAt?: number
  reducedMotion?: boolean
  /** Время сцены в секундах. */
  time?: number
}

const segments = 96

// Ширина ленты в экранных пикселях. Проецируем касательную с учётом
// перспективы, чтобы края дуги оставались параллельны при повороте камеры.
const vertexShader = `
  uniform vec2 viewportSize;
  uniform vec3 delta;
  uniform float lift;
  uniform float endAt;
  varying vec2 ribbon;
  void main() {
    float t = uv.x * endAt;
    vec3 tangent3 = delta + vec3(0., lift * (1. - 2. * t), 0.);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.);
    vec4 d = projectionMatrix * modelViewMatrix * vec4(tangent3, 0.);
    vec2 dir = (d.xy * p.w - p.xy * d.w) * viewportSize;
    vec2 normal = vec2(-dir.y, dir.x) / max(length(dir), .00001);
    float edge = (uv.y - .5) * 20.;
    p.xy += normal * edge * 2. * p.w / viewportSize;
    gl_Position = p;
    ribbon = vec2(uv.x, edge);
  }
`

const fragmentShader = `
  uniform vec3 tint;
  uniform float phase;
  uniform bool blocked;
  varying vec2 ribbon;
  void main() {
    float t = ribbon.x;
    float r = abs(ribbon.y);
    float stepPx = max(length(vec2(dFdx(t), dFdy(t))), .00001);
    float remaining = (1. - t) / stepPx;
    float warning = blocked ? 1. - smoothstep(5., 30., remaining) : 0.;
    vec3 hue = mix(tint, vec3(1., .035, .012), warning);
    float x = (t - phase) / stepPx;
    float pulse = phase < 0. ? 0. : exp(-abs(x) * (x < 0. ? .066 : .38));
    float flare = pulse * smoothstep(0., .07, phase) * (1. - smoothstep(.93, 1., phase));
    float width = .94 + .24 * sin(3.14159 * t) + 1.45 * flare + .55 * warning;
    float core = 1. - smoothstep(width - .55, width + .55, r);
    float rim = 1. - smoothstep(width, width + 1.1, r);
    float ink = 1. - smoothstep(width + .7, width + 2.6, r);
    float halo = exp(-.041 * r * r) * (1. - smoothstep(7., 10., r));
    vec3 ivory = mix(vec3(1., .82, .46), vec3(1.), flare);
    vec3 light = mix(ivory, vec3(1., .22, .06), warning);
    vec3 rgb = mix(hue, vec3(.022, .009, .006) + hue * .046, ink);
    rgb = mix(mix(rgb, hue, rim), light, core);
    float alpha = max(max(core, rim), max(.82 * ink, (.62 + .36 * flare) * halo));
    gl_FragColor = vec4(rgb, alpha);
    #include <colorspace_fragment>
  }
`

/** Один переиспользуемый меш предпросмотра. Правила доступности задаёт вызывающий код. */
export function createSpellAimArc() {
  const geometry = new THREE.PlaneGeometry(1, 1, segments, 1)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  positions.setUsage(THREE.DynamicDrawUsage)
  const uniforms = {
    viewportSize: { value: new THREE.Vector2(1, 1) },
    delta: { value: new THREE.Vector3() },
    lift: { value: 0 },
    endAt: { value: 1 },
    tint: { value: new THREE.Color() },
    phase: { value: -1 },
    blocked: { value: false },
  }
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false,
    side: THREE.DoubleSide, toneMapped: false,
  })
  material.forceSinglePass = true
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'spell-aim-arc'
  mesh.visible = false
  mesh.frustumCulled = false
  mesh.raycast = () => {}
  mesh.renderOrder = 85
  mesh.onBeforeRender = renderer => {
    const size = renderer.getSize(uniforms.viewportSize.value)
    const canvas = renderer.domElement
    size.set(canvas.clientWidth || size.x || 1, canvas.clientHeight || size.y || 1)
  }

  function update({ from, to, color = '#ffae4f', blocked = false, blockedAt, reducedMotion, time = 0 }: SpellAimArcOptions) {
    const delta = uniforms.delta.value.subVectors(to, from)
    const distance = delta.length()
    const obstacle = blocked || blockedAt != null
    // Не продолжаем линию за стеной. Если место преграды неизвестно,
    // показываем только предупреждение у ладони.
    const end = obstacle
      ? THREE.MathUtils.clamp(blockedAt ?? Math.min(.18, .45 / distance), 0, 1)
      : 1
    mesh.visible = Number.isFinite(distance * end) && distance * end > .001
    if (!mesh.visible) return

    const span = Math.hypot(delta.x, delta.z)
    const lift = 4 * Math.min(3.4, .21 * span + .32 * Math.min(span, 1))
    uniforms.lift.value = lift
    uniforms.endAt.value = end
    uniforms.blocked.value = obstacle
    uniforms.tint.value.set(color)
    uniforms.phase.value = reducedMotion || obstacle ? -1 : (time / 1.65) % 1
    for (let i = 0; i <= segments; i++) {
      const t = i / segments * end
      const x = from.x + delta.x * t
      const y = from.y + delta.y * t + lift * t * (1 - t)
      const z = from.z + delta.z * t
      positions.setXYZ(i, x, y, z)
      positions.setXYZ(i + segments + 1, x, y, z)
    }
    positions.needsUpdate = true
  }

  function dispose() {
    mesh.removeFromParent()
    geometry.dispose()
    material.dispose()
  }
  return Object.assign(mesh, { update, dispose })
}
