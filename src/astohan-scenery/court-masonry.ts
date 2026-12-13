import * as THREE from 'three'

type Random = () => number

// Камень, штукатурка и дерево получают общий мелкий рельеф. Рисунок
// периодический, поэтому на длинных фасадах не видны стыки карты.
function grain(ctx: CanvasRenderingContext2D, random: Random, strength: number) {
  const size = ctx.canvas.width
  const pixels = ctx.getImageData(0, 0, size, size)
  for (let n = 8; n <= size; n *= 2) {
    const field = Float32Array.from({ length: n * n }, () => (random() - .5) * strength)
    const at = (x: number, y: number) => field[(y % n) * n + x % n]
    for (let y = 0; y < size; y++) {
      const row = y * n / size, j = Math.floor(row), v = row - j
      for (let x = 0; x < size; x++) {
        const col = x * n / size, i = Math.floor(col), u = col - i
        const shade = ((1 - u) * at(i, j) + u * at(i + 1, j)) * (1 - v)
          + ((1 - u) * at(i, j + 1) + u * at(i + 1, j + 1)) * v
        for (let c = 0; c < 3; c++) pixels.data[(y * size + x) * 4 + c] += shade
      }
    }
  }
  ctx.putImageData(pixels, 0, 0)
}

function surface(size: number, fill: string) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = fill
  ctx.fillRect(0, 0, size, size)
  return ctx
}

function relief(ctx: CanvasRenderingContext2D, scale: number) {
  const map = new THREE.CanvasTexture(ctx.canvas)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.anisotropy = 4
  map.colorSpace = THREE.SRGBColorSpace
  return new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: scale, roughness: .88 })
}

function masonry(random: Random) {
  const ctx = surface(256, '#eeeeee')
  grain(ctx, random, 25)
  return relief(ctx, .008)
}

// Тонкие вставки в камне и мягкое затемнение у основания стен и мебели.
// Карта покрывает весь двор и рисуется один раз при его постройке.
function inlay(group: THREE.Group) {
  const ctx = surface(1536, '#ffffff')
  ctx.clearRect(0, 0, 1536, 1536)
  ctx.scale(1536 / 19.2, 1536 / 14.08)
  ctx.translate(-2.4, -16.97)
  ctx.save()
  ctx.translate(12, 24.24)
  for (const [radius, color] of [[1.87, '#53473c'], [1.84, '#b48f61'], [1.78, '#374f55'], [1.59, '#e3b574'], [1.55, '#ae9a83']] as const) {
    ctx.beginPath()
    ctx.arc(0, 0, radius, 0, Math.PI * 2)
    ctx.fillStyle = color + 'd9'
    ctx.fill()
  }
  for (let i = 0; i < 32; i++) {
    ctx.fillStyle = '#d7b575'
    ctx.fillRect(-.023, 1.625, .046, .105)
    if (i % 4 === 0) for (const s of [-1, 1]) {
      ctx.fillStyle = s > 0 ? '#3d5155cc' : '#987345cc'
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.lineTo(s * .32, .32)
      ctx.lineTo(0, i % 8 ? 1.06 : 1.53)
      ctx.fill()
    }
    ctx.rotate(Math.PI / 16)
  }
  ctx.restore()
  for (const x of [10.02, 13.98]) {
    ctx.fillStyle = '#483c33a0'
    ctx.fillRect(x - .066, 17, .132, 13.8)
    ctx.fillStyle = '#c0a475ab'
    ctx.fillRect(x - .033, 17, .066, 13.8)
  }
  const map = new THREE.CanvasTexture(ctx.canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(19.2, 14.08),
    new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 1 }))
  mesh.rotation.x = -Math.PI / 2
  mesh.position.set(12, .001, 24.01)
  mesh.receiveShadow = true
  mesh.renderOrder = -1
  group.add(mesh)
  return (x: number, z: number, width: number, depth: number) => {
    ctx.save()
    ctx.translate(x, z)
    ctx.scale(width, depth)
    const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
    shade.addColorStop(0, '#170c08de')
    shade.addColorStop(.58, '#170c088a')
    shade.addColorStop(1, '#170c0800')
    ctx.fillStyle = shade
    ctx.fillRect(-1, -1, 2, 2)
    ctx.restore()
  }
}

export function paving(group: THREE.Group, random: Random) {
  const ctx = surface(1024, '#584d46')
  // Соседние ряды брусчатки смещены на полкамня. Крайние
  // камни повторяем с двух сторон текстуры без нового броска.
  for (let j = 0; j < 16; j++) for (let i = 0; i < 8; i++) {
    const x = i * 128 + (j % 2) * 64, y = j * 64
    const radius = 4 + random() * 8
    const color = ['#a79484', '#b9a998', '#a8a29e', '#aba198', '#c4b099', '#ab978b'][Math.floor(random() * 6)]
    for (const left of x > 896 ? [x, x - 1024] : [x]) {
      const face = (offset: number, style: string) => {
        ctx.fillStyle = style
        ctx.beginPath()
        ctx.roundRect(left + offset, y + offset, 128 - offset * 2, 64 - offset * 2, radius)
        ctx.fill()
      }
      face(1, '#756a5e')
      face(2, '#8d7e71')
      face(3.5, color)
      ctx.strokeStyle = '#fff5db52'
      ctx.lineWidth = 1.6
      ctx.stroke()
    }
  }
  grain(ctx, random, 27)
  const stone = relief(ctx, .025)
  stone.map!.repeat.set(6, 4.4)
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(19.2, 14.08), stone)
  floor.position.set(12, -.001, 24.01)
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  group.add(floor)
  return inlay(group)
}

// Статические детали разбиваем только по форме и материалу. Система
// координат фасада поворачивает всю его отделку вместе с домом.
export function workshop(group: THREE.Group, random: Random) {
  const rough = masonry(random)
  const matte = new THREE.MeshStandardMaterial({ roughness: .85, flatShading: true })
  const glow = new THREE.MeshBasicMaterial({ toneMapped: false })
  const frame = new THREE.Matrix4()
  const transform = new THREE.Object3D()
  function batch(geometry: THREE.BufferGeometry, material: THREE.Material) {
    const entries: [THREE.Matrix4, THREE.Color][] = []
    function build() {
      if (!entries.length) return
      const mesh = new THREE.InstancedMesh(geometry, material, entries.length)
      mesh.castShadow = mesh.receiveShadow = material !== glow
      entries.forEach(([matrix, tint], i) => { mesh.setMatrixAt(i, matrix); mesh.setColorAt(i, tint) })
      group.add(mesh)
    }
    builds.push(build)
    return (x: number, y: number, z: number, w: number, h: number, d: number, tint: string, rz = 0, ry = 0, rx = 0) => {
      transform.rotation.set(rx, ry, rz, 'YXZ')
      transform.position.set(x, y, z)
      transform.scale.set(w, h, d)
      transform.updateMatrix()
      entries.push([transform.matrix.clone().premultiply(frame), new THREE.Color(tint)])
    }
  }
  const builds: (() => void)[] = []
  const cube = new THREE.BoxGeometry()
  const box = batch(cube, rough)
  const light = batch(cube, glow)
  const ball = batch(new THREE.IcosahedronGeometry(1), matte)
  const round = batch(new THREE.CylinderGeometry(1, 1, 1, 12), rough)
  const cone = batch(new THREE.CylinderGeometry(.04, 1, 1, 12), matte)
  const flare = batch(new THREE.CylinderGeometry(1, .53, 1, 12), rough)
  function beam(x: number, y: number, z: number, endX: number, endY: number, endZ: number, size: number, tint: string) {
    const dx = endX - x, dy = endY - y, dz = endZ - z
    box(x + dx / 2, y + dy / 2, z + dz / 2, size, Math.hypot(dx, dy, dz), size, tint,
      -Math.atan2(Math.hypot(dx, dz), dy), -Math.atan2(dz, dx))
  }
  return {
    box, light, ball, round, cone, flare, beam, random,
    frame(x = 0, z = 0, yaw = 0) { frame.makeRotationY(yaw).setPosition(x, 0, z) },
    finish() { builds.forEach(build => build()) },
  }
}

export type Workshop = ReturnType<typeof workshop>
