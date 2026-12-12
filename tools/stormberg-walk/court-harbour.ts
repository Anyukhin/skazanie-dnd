import * as THREE from 'three'

// Дальний план и блики на воде собраны в одну сетку. Гавань остаётся
// за парапетом и не участвует в расчёте теней или движения.
export function addHarbour(scene: THREE.Scene, group: THREE.Group, random: () => number) {
  scene.fog = new THREE.Fog('#d6e5e7', 14, 63)
  const dome = new THREE.SphereGeometry(63, 32, 32)
  const skyColors = []
  for (let i = 0; i < dome.attributes.position.count; i++) {
    const t = THREE.MathUtils.clamp(dome.attributes.position.getY(i) / 30, 0, 1)
    skyColors.push(...new THREE.Color('#f6e8cd').lerp(new THREE.Color('#64acdc'), Math.sqrt(t)).toArray())
  }
  dome.setAttribute('color', new THREE.Float32BufferAttribute(skyColors, 3))
  const sky = new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true, fog: false, toneMapped: false }))
  sky.position.set(12, 0, 19)
  group.add(sky)
  const points: number[] = [], colors: number[] = []
  type Point = [number, number, number]
  function triangle(a: Point, b: Point, c: Point, color: string) {
    points.push(...a, ...b, ...c)
    const rgb = new THREE.Color(color).toArray()
    colors.push(...rgb, ...rgb, ...rgb)
  }
  function quad(a: Point, b: Point, c: Point, d: Point, color: string) {
    triangle(a, b, c, color)
    triangle(a, c, d, color)
  }
  const sea = -.68
  quad([-48, sea, 30], [72, sea, 30], [72, sea, 78], [-48, sea, 78], '#377d93')
  for (let i = 0; i < 1450; i++) {
    const x = random() * 45 - 10, z = 31 + random() ** 2 * 22, width = random() ** 2 * 1.24
    triangle([x, sea + .01, z], [x + width, sea + .01, z], [x + width * .55, sea + .01, z + .08], ['#4796a5', '#71b5bc', '#d2e8da', '#2d6c84'][i % 4])
  }
  // Две цепи скал. У ближней седловина открывает вид на дальнюю,
  // у дальней вершины и снежная кромка имеют свой силуэт.
  function ridge(z: number, height: number, colors: string[]) {
    let edge: Point[] = []
    for (let i = -72; i <= 72; i++) {
      const x = 12 + i * .72
      const peak = height * (1.03 + Math.sin(x * .37 + z) * .19 + Math.sin(x * .77) * .09
        - .46 * Math.exp(-((x - 11) ** 2) / 45) + random() * .1)
      const next: Point[] = [
        [x, peak, z],
        [x + random() * .56, peak * (.77 + random() * .14), z - 1],
        [x + random() * .85, peak * (.37 + random() * .18), z - 3],
        [x + random() * .55, sea, z - 6 - random() * 1.5],
      ]
      if (edge.length) for (let j = 0; j < 3; j++) {
        const color = new THREE.Color(colors[j]).multiplyScalar(.78 + random() * .22)
        triangle(edge[j], next[j], edge[j + 1], color.getStyle())
        triangle(edge[j + 1], next[j], next[j + 1], color.multiplyScalar(.94).getStyle())
      }
      edge = next
    }
  }
  ridge(64, 8.67, ['#f2f6f7', '#799aae', '#6b8090'])
  ridge(57, 3.14, ['#517782', '#42657a', '#2d5164'])
  function drum(x: number, z: number, y: number, h: number, low: number, top: number, tint: string) {
    const point = (a: number, r: number, height: number): Point => [x + Math.sin(a) * r, height, z + Math.cos(a) * r]
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6, b = (i + 1) * Math.PI / 6
      const color = new THREE.Color(tint).multiplyScalar(.73 - .27 * Math.sin(a)).getStyle()
      quad(point(a, low, y), point(b, low, y), point(b, top, y + h), point(a, top, y + h), color)
    }
  }
  for (let i = 0; i < 45; i++) {
    const x = i < 25 ? 4 + random() * 6 - 3 : 26 + random() * 7 - 3
    const z = i < 25 ? 47 + random() * 5 : 42 + random() * 5
    const h = random() * .67 + .24
    drum(x, z, sea, h, 1.18, .64, '#4d6170')
    drum(x, z, sea + h, .34, .64, 0, '#657d54')
  }
  drum(4, 49, -.42, 4.71, .97, .59, '#f2e8ce')
  drum(4, 49, 2.78, .77, .74, .674, '#af3c2b')
  drum(4, 49, 4.29, .21, .94, .94, '#413e46')
  drum(4, 49, 4.50, .79, .53, .53, '#ffc86b')
  drum(4, 49, 5.29, 1.04, .91, 0, '#87352a')
  for (const [x, z, scale] of [[14.9, 40, .85], [10, 46, .69], [19.9, 47, .75], [-2, 39, .53]]) {
    const at = (u: number, v: number, d = 0): Point => [x + u * scale, sea + v * scale, z + d]
    quad(at(-1.6, .48), at(1.59, .48), at(1.26, 0), at(-1.14, 0), '#513936')
    quad(at(-.02, .44), at(.03, .44), at(.03, 3.78), at(-.02, 3.78), '#492d22')
    triangle(at(0, 3.78), at(0, 3.55), at(-.76, 3.7), '#d5432e')
    triangle(at(0, 3.49), at(.07, .79), at(1.24, .81), '#f5cb91')
    triangle(at(-.07, 3.19), at(-.07, .73), at(-1.5, .99), '#fff3d4')
  }
  for (let i = 0; i < 7; i++) {
    const x = 6 + random() * 12, y = 2.48 + random() * 2.5, z = 40 + random() * 9
    for (const s of [-1, 1]) triangle([x, y, z], [x + .09 * s, y + .14, z], [x + .34 * s, y + .16, z], '#37495a')
  }
  const vista = new THREE.BufferGeometry()
  vista.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  vista.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  group.add(new THREE.Mesh(vista, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false })))
}
