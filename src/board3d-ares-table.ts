import * as THREE from 'three'
import { fieldMapMaterial } from './board3d-gedrik-table'
import { material, part, type Resources } from './board3d-prop-resources'

/** Донесения без читаемого текста. Чернильные строки, поля и сгиб запекаются
 * на одной текстуре для трёх листов. */
function reportPaper(owned: Resources) {
  const key = 'ares-report'
  const cached = owned.materialPool.get(key)
  if (cached) return cached
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas')
  const ink = canvas?.getContext('2d')
  if (!canvas || !ink) return material(owned, key, '#e8d2a2')
  canvas.width = 128
  canvas.height = 96
  ink.fillStyle = '#e8d2a2'
  ink.fillRect(0, 0, 128, 96)
  ink.fillStyle = '#773224'
  ink.fillRect(14, 11, 42, 5)
  ink.fillStyle = '#62472f'
  for (const [i, width] of [93, 82, 98, 76, 55].entries()) ink.fillRect(14, 25 + i * 10, width, 3)
  ink.fillStyle = '#ae895e'
  ink.fillRect(1, 49, 126, 1)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  owned.textures.add(texture)
  return material(owned, key, '#ffffff', { map: texture, roughness: 1, metalness: 0 })
}

/** Рабочие бумаги совета в локальных координатах столешницы. Это части
 * модели стола без отдельных целей, подписей или взаимодействий. */
export function addCouncilPapers(owned: Resources, parent: THREE.Group, width: number, depth: number, height: number) {
  // 0,54 клетки ≈ 82 см. Меняем только каркас (GLB или сборную модель).
  // Фигурки и книги сохраняют размер, а опора и выбор получают новую высоту.
  const surface = .54
  for (const piece of parent.children) {
    piece.position.y *= surface / height
    piece.scale.y *= surface / height
  }
  parent.userData.surfaceHeight = surface
  const papers = new THREE.Group()
  papers.name = 'ares-council-papers'
  papers.position.y = surface
  const paper = reportPaper(owned)
  const brass = material(owned, 'ares-map-weight', '#d2a54e', { roughness: .4, metalness: .55 })
  const wax = material(owned, 'ares-wax', '#9c261d', { roughness: .58 })
  const roll = material(owned, 'ares-parchment', '#c4a771')
  const sheet = () => new THREE.BoxGeometry(1, 1, 1)
  const cylinder = () => new THREE.CylinderGeometry(.5, .5, 1, 10)
  const w = width * .44, d = depth * .77
  part(owned, papers, 'council-map', 'ares-sheet', sheet, fieldMapMaterial(owned), [w, .014, d], [0, .009, 0])
  for (const side of [-1, 1]) {
    part(owned, papers, 'map-roll', 'ares-cylinder', cylinder, roll, [.055, d, .055], [side * w / 2, .029, 0], [Math.PI / 2, 0, 0])
  }
  part(owned, papers, 'map-weight', 'ares-weight', () => new THREE.CylinderGeometry(.025, .049, .08, 10), brass, [1, 1, 1], [.12 * w, .056, -.19 * d])

  // Медные башни, красный знак дракона и две книги в кожаных переплётах.
  for (const [x, z] of [[-.31, -.12], [.16, .29], [.32, -.21]]) {
    const tower = new THREE.Group()
    tower.scale.setScalar(.58)
    tower.position.set(x * w, .016, z * d)
    part(owned, tower, 'tower', 'ares-cylinder', cylinder, brass, [.09, .12, .09], [0, .06, 0])
    part(owned, tower, 'spire', 'ares-cone', () => new THREE.ConeGeometry(.068, .092, 8), x > .3 ? wax : brass, [1, 1, 1], [0, .165, 0])
    papers.add(tower)
  }
  for (const [i, color] of ['#264254', '#742d24'].entries()) {
    const book = new THREE.Group()
    const cover = material(owned, 'ares-leather-' + i, color)
    book.scale.setScalar(.7)
    book.position.set(width * .356, .004 + i * .066, -depth * .21)
    book.rotation.y = i ? .14 : -.055
    part(owned, book, 'pages', 'ares-sheet', sheet, roll, [.348, .065, .42], [0, .046, 0])
    for (const y of [.008, .083]) part(owned, book, 'cover', 'ares-sheet', sheet, cover, [.37, .016, .45], [0, y, 0])
    part(owned, book, 'spine', 'ares-sheet', sheet, cover, [.027, .09, .45], [.173, .046, 0])
    for (const z of [-.16, -.12, .12, .16]) part(owned, book, 'gilt', 'ares-sheet', sheet, brass, [.04, .096, .012], [.17, .046, z])
    papers.add(book)
  }

  // Пара листов обращена к королю, третий развёрнут к отряду.
  for (const [x, z, angle] of [[-.335, -.21, .12], [-.34, .21, -.08], [.33, .2, Math.PI - .14]]) {
    const report = new THREE.Group()
    report.name = 'council-report'
    report.position.set(x * width, 0, z * depth)
    report.rotation.y = angle
    part(owned, report, 'report-paper', 'ares-sheet', sheet, paper, [.135 * width, .012, .32 * depth], [0, .008, 0])
    part(owned, report, 'wax-seal', 'ares-cylinder', cylinder, wax, [.085, .021, .085], [.038 * width, .024, .077 * depth])
    papers.add(report)
  }
  parent.add(papers)
}
