import * as THREE from 'three'
import { horizonRandom, routePoint, type HorizonPlan, type HorizonPlot, type HorizonRoute } from './board3d-horizon'
import { WHEEL_OFFSET } from './board3d-roads'

/** Дороги уходят в дымку раньше силуэта дальних гор. */
export const HORIZON_PAINT_MARGIN = 82

function drawPlot(pen: CanvasRenderingContext2D, plot: HorizonPlot) {
  const rand = horizonRandom(plot.seed)
  const { width: w, depth: h } = plot
  pen.save()
  pen.translate(plot.x, plot.z)
  pen.rotate(plot.yaw)
  const crop = plot.use === 'crop'
  pen.beginPath()
  pen.moveTo(-w * .47, -h * .48)
  pen.lineTo(w * (.41 + rand() * .07), -h * .47)
  pen.lineTo(w * .47, h * (.42 + rand() * .06))
  pen.lineTo(-w * (.43 + rand() * .05), h * .46)
  pen.closePath()
  pen.lineJoin = 'round'
  pen.lineWidth = .48
  pen.strokeStyle = '#303d2175'
  pen.stroke()
  const colors = ['#ac985a', '#8e814c', '#92834c', '#92a061', '#766440', '#687c45', '#736042']
  pen.fillStyle = crop ? colors[Math.floor(rand() * colors.length)] + 'df' : '#81805087'
  pen.fill()
  pen.clip()
  if (crop) {
    if (rand() > .5) pen.rotate(Math.PI / 2)
    const wave = rand() * 1.4 - .7
    for (let x = -8; x < 8; x += .43) {
      pen.lineWidth = .19 + rand() * .09
      pen.strokeStyle = rand() > .22 ? '#37292332' : '#f1d58251'
      pen.beginPath()
      pen.moveTo(x, -8)
      pen.bezierCurveTo(x + wave, -3, x + wave, 2, x + .21, 8)
      pen.stroke()
    }
  } else {
    const shade = pen.createRadialGradient(.75, .81, .5, .75, .81, 3.45)
    shade.addColorStop(0, '#241c1ce3')
    shade.addColorStop(.59, '#291e19a8')
    shade.addColorStop(1, '#281e1800')
    pen.fillStyle = shade
    pen.fillRect(-3, -3, 8, 8)
  }
  // Неровная межа и изгородь по двум сторонам пашни.
  for (let i = 0; i < 36; i++) {
    const x = (rand() - .5) * w, z = (rand() - .5) * h
    pen.fillStyle = rand() > .5 ? '#38512eaf' : '#4a5726ba'
    if (i % 2) pen.fillRect(x, h * .46 - rand() * .45, .55, .4)
    else pen.fillRect(-w * .47, z, .24 + rand() * .29, .45)
  }
  pen.restore()
}

function drawRoute(pen: CanvasRenderingContext2D, route: HorizonRoute) {
  const road = route.kind === 'road'
  const length = !road && route.width > 10 ? Math.min(80, route.width * .94) : 80
  const roadTone = '#ad8866'
  const rand = horizonRandom(Math.floor(route.phase * 100000))
  const sides: Array<{ x: number; z: number; opacity: number }> = []
  for (let d = -route.inset; d < length; d += .52) {
    const point = routePoint(route, d)
    sides.push({ ...point, opacity: 1 - THREE.MathUtils.smoothstep(d, 46, 80) })
  }
  const bank = (index: number, across: number, track = false) => {
    const out = index * .52 - route.inset
    const point = routePoint(route, out, track ? 0 : across)
    if (track) {
      if (route.edge.nx) point.z += across
      else point.x += across
    }
    return point
  }
  const stroke = (a: number, b: number, color: string, wobble = .05, track = false) => {
    pen.beginPath()
    for (let index = 0; index < sides.length; index++) {
      const { x, z } = bank(index, a + (rand() - .5) * wobble, track)
      if (!index) pen.moveTo(x, z)
      else pen.lineTo(x, z)
    }
    for (let index = sides.length - 1; index >= 0; index--) {
      const { x, z } = bank(index, b + (rand() - .5) * wobble, track)
      pen.lineTo(x, z)
    }
    pen.closePath()
    if (length < 70) pen.fillStyle = color
    else {
      const end = sides.at(-1)!
      const fade = pen.createLinearGradient(sides[0].x, sides[0].z, end.x, end.z)
      fade.addColorStop(0, color)
      fade.addColorStop(.63, color)
      fade.addColorStop(1, color.slice(0, 7) + '00')
      pen.fillStyle = fade
    }
    pen.fill()
  }
  if (road) {
    stroke(-1.1, 1.1, '#64533890', .21)
    stroke(-.99, .99, roadTone, .12)
    for (const wheel of route.width < 2 ? [0] : [-WHEEL_OFFSET, WHEEL_OFFSET]) {
      stroke(wheel - .18, wheel + .18, '#64463561', .08, true)
      stroke(wheel - .09, wheel + .09, '#54372170', .045, true)
    }
  } else {
    stroke(-1.24, 1.24, '#4b4d34c7', .14)
    stroke(-1.12, 1.12, '#a78e67', .09)
    stroke(-1, 1, '#639792')
    stroke(-.86, .86, '#34767b')
    stroke(-.67, .64, '#275765', .11)
  }
  for (let i = 0; i < sides.length; i++) {
    const { x, z } = bank(i, (rand() - .5) * 1.85)
    pen.globalAlpha = sides[i].opacity * .43
    pen.fillStyle = road ? rand() > .5 ? '#604734' : '#e5c494' : '#9ad9cb'
    pen.fillRect(x, z, road ? .12 : .21 + rand() * .45, .11)
  }
  pen.globalAlpha = 1
}

/**
 * Общий рисунок для ближней низины и скатов за ней. По обе стороны стыка
 * один масштаб в мировых координатах, без сетки боевых клеток.
 */
export function horizonCanvas(plan: HorizonPlan, width: number, height: number, detail: 'minimal' | 'reduced' | 'full') {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function' || (!plan.routes.length && !plan.plots.length)) return null
  const margin = HORIZON_PAINT_MARGIN
  const w = width + margin * 2, h = height + margin * 2
  const scale = Math.min(detail === 'minimal' ? 3 : detail === 'reduced' ? 6 : 8, 2048 / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(w * scale)
  canvas.height = Math.ceil(h * scale)
  const pen = canvas.getContext('2d')
  if (!pen) return null
  pen.scale(canvas.width / w, canvas.height / h)
  pen.translate(margin, margin)
  for (const plot of plan.plots) drawPlot(pen, plot)
  for (const route of plan.routes) if (route.kind === 'road') drawRoute(pen, route)
  for (const route of plan.routes) if (route.kind === 'water') drawRoute(pen, route)
  return canvas
}

/** Цвет дороги и пашни наследует свет склона. Настоящей геометрии карты здесь нет. */
export function applyHorizonPaint(material: THREE.MeshBasicMaterial | THREE.MeshStandardMaterial, geometry: THREE.BufferGeometry, paint: THREE.Texture, width: number, height: number) {
  const margin = HORIZON_PAINT_MARGIN
  const position = geometry.getAttribute('position')
  const uv = new THREE.BufferAttribute(new Float32Array(position.count * 2), 2)
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, (position.getX(i) + margin) / (width + margin * 2), 1 - (position.getZ(i) + margin) / (height + margin * 2))
  }
  geometry.setAttribute('uv', uv)
  material.map = paint
  const compile = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', 'vec4 landPaint = texture2D(map, vMapUv);')
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        float slopeLight = clamp(dot(diffuseColor.rgb, vec3(1.2, 1.8, .7)), .58, 1.25);
        diffuseColor.rgb = mix(diffuseColor.rgb, landPaint.rgb * slopeLight * diffuse, landPaint.a);
      `)
  }
  material.customProgramCacheKey = () => 'board3d-countryside-' + key
}
