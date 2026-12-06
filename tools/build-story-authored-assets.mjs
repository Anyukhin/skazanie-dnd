#!/usr/bin/env node
/** Собирает две новые авторские модели окружения для сюжетных карт. */
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)))
const OUTPUT = join(ROOT, 'public/assets/styles/stylized/props')
const PALETTE = Object.freeze({
  sandstone: '#b9824d',
  sandstoneLight: '#d3a66a',
  sandstoneDark: '#67462f',
  turquoise: '#2aa9a5',
  turquoiseDark: '#176d72',
  bronze: '#8f552e',
  bronzeLight: '#c48743',
  bronzeDark: '#4c2b21',
  ruby: '#a62c35',
  rubyLight: '#ec5960',
  iron: '#302b2a',
})

function ensureFileReader() {
  if (typeof globalThis.FileReader === 'function') return
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((value) => {
        this.result = value
        this.onloadend?.()
      }, (error) => {
        this.error = error
        this.onerror?.(error)
      })
    }
  }
}

function material(name, color, { metalness = 0, roughness = .82 } = {}) {
  const result = new THREE.MeshStandardMaterial({ color, metalness, roughness })
  result.name = name
  return result
}

function mesh(root, name, geometry, materialValue, position = [0, 0, 0], rotation = [0, 0, 0]) {
  const result = new THREE.Mesh(geometry, materialValue)
  result.name = name
  result.position.set(...position)
  result.rotation.set(...rotation)
  result.castShadow = true
  result.receiveShadow = true
  root.add(result)
  return result
}

function starGeometry(radius = .05) {
  const points = []
  for (let index = 0; index < 8; index += 1) {
    const angle = index * Math.PI / 4
    const length = index % 2 ? radius * .42 : radius
    points.push(new THREE.Vector2(Math.cos(angle) * length, Math.sin(angle) * length))
  }
  return new THREE.ExtrudeGeometry(new THREE.Shape(points), { depth: .012, bevelEnabled: false })
}

function gothicBodyGeometry() {
  const shape = new THREE.Shape()
  shape.moveTo(-.31, 0)
  shape.lineTo(.31, 0)
  shape.lineTo(.31, .54)
  shape.quadraticCurveTo(.31, .72, 0, .9)
  shape.quadraticCurveTo(-.31, .72, -.31, .54)
  shape.closePath()
  return new THREE.ExtrudeGeometry(shape, { depth: .42, bevelEnabled: false })
}

function buildBrokenObelisk() {
  const root = new THREE.Group()
  root.name = 'story-broken-obelisk-v2'
  const sandstone = material('story-sandstone', PALETTE.sandstone)
  const light = material('story-sandstone-light', PALETTE.sandstoneLight)
  const dark = material('story-sandstone-dark', PALETTE.sandstoneDark)
  const turquoise = material('story-turquoise-inlay', PALETTE.turquoise, { metalness: .2, roughness: .38 })
  const turquoiseDark = material('story-turquoise-shadow', PALETTE.turquoiseDark, { metalness: .1, roughness: .5 })

  mesh(root, 'story-obelisk-shaft', new RoundedBoxGeometry(.82, .25, .28, 4, .035), sandstone, [-.23, .17, 0], [0, .02, .035])
  mesh(root, 'story-obelisk-base', new RoundedBoxGeometry(.48, .34, .35, 4, .04), sandstone, [.34, .21, .025], [0, -.07, -.06])
  const finial = new THREE.ConeGeometry(.2, .26, 4, 1)
  finial.rotateZ(Math.PI / 2)
  mesh(root, 'story-obelisk-broken-finial', finial, light, [-.66, .18, -.01], [0, .02, .04])
  mesh(root, 'story-obelisk-scar', new RoundedBoxGeometry(.16, .025, .32, 2, .01), dark, [.08, .315, .015], [0, -.12, .02])

  for (const [index, [x, z, rotation]] of [[0, [-.48, -.01, .05]], [1, [-.22, .02, -.1]], [2, [.02, .01, .12]]]) {
    mesh(root, `story-obelisk-way-star-${index}`, starGeometry(.052), turquoise, [x, .305, z], [Math.PI / 2, 0, rotation])
    mesh(root, `story-obelisk-way-star-shadow-${index}`, new THREE.CylinderGeometry(.025, .025, .014, 6), turquoiseDark, [x + .01, .314, z + .01], [Math.PI / 2, 0, 0])
  }
  mesh(root, 'story-obelisk-crack-a', new THREE.BoxGeometry(.012, .012, .2), dark, [-.04, .32, -.08], [0, .25, -.25])
  mesh(root, 'story-obelisk-crack-b', new THREE.BoxGeometry(.012, .012, .13), dark, [.39, .39, .02], [0, -.55, .18])
  const drift = mesh(root, 'story-obelisk-sand-drift', new THREE.SphereGeometry(.5, 16, 8), material('story-obelisk-sand', '#d5b37a'), [.1, .035, .02])
  drift.scale.set(.72, .07, .28)

  return { root, dimensions: [1.4, .45, .5], assetId: 'broken_obelisk', recipe: 'story-authored-obelisk-v2' }
}

function buildReliquary() {
  const root = new THREE.Group()
  root.name = 'story-reliquary-v2'
  const bronze = material('story-bronze', PALETTE.bronze, { metalness: .72, roughness: .36 })
  const light = material('story-bronze-light', PALETTE.bronzeLight, { metalness: .76, roughness: .3 })
  const dark = material('story-bronze-dark', PALETTE.bronzeDark, { metalness: .62, roughness: .42 })
  const ruby = material('story-ruby', PALETTE.ruby, { metalness: .12, roughness: .22 })
  const rubyLight = material('story-ruby-highlight', PALETTE.rubyLight, { metalness: .05, roughness: .2 })
  const iron = material('story-iron', PALETTE.iron, { metalness: .82, roughness: .3 })

  const body = gothicBodyGeometry()
  body.translate(0, 0, -.21)
  mesh(root, 'story-reliquary-gothic-case', body, bronze, [0, .08, 0])
  mesh(root, 'story-reliquary-base', new RoundedBoxGeometry(.78, .12, .52, 4, .035), dark, [0, .06, 0])
  for (const x of [-.29, .29]) {
    mesh(root, 'story-reliquary-side-column', new THREE.CylinderGeometry(.035, .04, .7, 10), light, [x, .43, .22])
    mesh(root, 'story-reliquary-rivet', new THREE.SphereGeometry(.045, 16, 8), light, [x, .47, .24])
  }
  mesh(root, 'story-reliquary-ruby-window', new THREE.CylinderGeometry(.11, .11, .018, 10), ruby, [0, .43, .226], [Math.PI / 2, 0, 0])
  mesh(root, 'story-reliquary-ruby-glint', new THREE.ConeGeometry(.04, .012, 4), rubyLight, [-.035, .49, .238], [Math.PI / 2, 0, Math.PI / 4])
  mesh(root, 'story-reliquary-ruby-frame', new THREE.TorusGeometry(.14, .018, 8, 32), light, [0, .43, .24], [Math.PI / 2, 0, 0])
  mesh(root, 'story-reliquary-house-crest', new THREE.CylinderGeometry(.09, .09, .02, 4), light, [0, .66, .228], [Math.PI / 2, 0, Math.PI / 4])
  mesh(root, 'story-reliquary-house-cross-v', new THREE.BoxGeometry(.018, .11, .015), dark, [0, .66, .244])
  mesh(root, 'story-reliquary-house-cross-h', new THREE.BoxGeometry(.08, .018, .015), dark, [0, .66, .244])
  mesh(root, 'story-reliquary-top-finial', new THREE.ConeGeometry(.075, .18, 4), light, [0, .98, 0], [0, Math.PI / 4, 0])
  mesh(root, 'story-reliquary-hinge', new THREE.CylinderGeometry(.022, .022, .42, 8), iron, [0, .56, -.225], [0, 0, Math.PI / 2])

  return { root, dimensions: [.78, .98, .52], assetId: 'reliquary', recipe: 'story-authored-reliquary-v2' }
}

async function exportModel(spec) {
  spec.root.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(spec.root)
  const center = box.getCenter(new THREE.Vector3())
  spec.root.position.sub(new THREE.Vector3(center.x, box.min.y, center.z))
  spec.root.updateMatrixWorld(true)
  const result = await new GLTFExporter().parseAsync(spec.root, { binary: true, onlyVisible: true })
  const bytes = Buffer.from(result)
  return {
    bytes,
    record: {
      assetId: spec.assetId,
      recipe: spec.recipe,
      dimensions: spec.dimensions,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
    },
  }
}

async function main() {
  ensureFileReader()
  await mkdir(OUTPUT, { recursive: true })
  const specs = [buildBrokenObelisk(), buildReliquary()]
  const records = []
  for (const spec of specs) {
    const result = await exportModel(spec)
    const file = spec.assetId === 'broken_obelisk' ? 'story_broken_obelisk.glb' : 'story_reliquary.glb'
    await writeFile(join(OUTPUT, file), result.bytes)
    records.push({ file: `styles/stylized/props/${file}`, ...result.record })
  }
  const provenance = {
    schema: 'skazanie:story-authored-assets/v2',
    generator: 'tools/build-story-authored-assets.mjs',
    models: records,
  }
  await writeFile(join(dirname(OUTPUT), 'story-authored-provenance.json'), `${JSON.stringify(provenance, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(provenance, null, 2)}\n`)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`)
  process.exitCode = 1
})

export { buildBrokenObelisk, buildReliquary }
