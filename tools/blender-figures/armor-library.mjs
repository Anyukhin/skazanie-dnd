import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { sha256 } from '../../vite.figures.mjs'
import { checkReplacement } from '../../vite.replacements.mjs'
import { importReplacements } from './import-replacements.mjs'

const [command, root] = process.argv.slice(2)
if (!root || !['prepare', 'review', 'import'].includes(command)) {
  throw Error('Нужны prepare, review или import и путь к папке с armor-atelier')
}
const folder = resolve(root)
const source = join(import.meta.dirname, '../../public/assets/models/equipment/manifest.json')
const { models } = JSON.parse(readFileSync(source, 'utf8'))
const keys = [...new Set(models.map(m => m.key).filter(key => key === 'cloak' || key.startsWith('armor-')))]
if (keys.length !== 13) throw Error('Сверьте каталог доспехов и плаща')
const manifest = join(folder, 'review')
const relativeFile = (key, fit) => `armor-atelier/${key}/${fit}/${key}-${fit}`
if (command === 'prepare') {
  mkdirSync(folder, { recursive: false })
  for (const key of keys) for (const fit of ['male', 'female']) {
    mkdirSync(join(folder, 'armor-atelier', key, fit), { recursive: true })
  }
  console.log('В Blender MCP передайте код armor.py и вызов', 'build(' + JSON.stringify(folder) + ')')
} else if (command === 'review') {
  const rows = []
  for (const key of keys) for (const fit of ['male', 'female']) {
    const file = relativeFile(key, fit)
    const glb = readFileSync(join(folder, file + '.glb'))
    const digest = sha256(glb)
    checkReplacement(glb, digest)
    const doc = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)))
    const anchors = new Set(doc.nodes.map(n => n.extras?.anchor))
    if (glb.length > 2 * 1024 ** 2 || !anchors.has('spine_03') || (key !== 'cloak' && !anchors.has('spine_01'))
      || anchors.size !== doc.nodes.length || doc.nodes.some(n => n.extras?.item !== key || n.extras?.fit !== fit
        || !/^(?:spine_0[13]|(?:upperarm|lowerarm|thigh|calf)_[lr])$/.test(n.extras.anchor)
        || !/^#[a-f0-9]{6}$/.test(n.extras.lining) || !doc.meshes[n.mesh]?.primitives.every(p =>
          ['NORMAL', 'POSITION', 'COLOR_0'].every(k => Number.isInteger(p.attributes[k]))))) {
      throw Error('Не прошла проверку выкройка ' + file)
    }
    const blend = readFileSync(join(folder, file + '.blend'))
    if (blend.length < 1024) throw Error('Проверьте исходник ' + file)
    rows.push({ sourceUrl: 'wardrobe:' + key + '-' + fit, file: file + '.glb', sha256: digest,
      blendSha256: sha256(blend), targets: ['game'] })
  }
  mkdirSync(manifest)
  writeFileSync(join(manifest, 'armor.json'), JSON.stringify({ models: rows }, null, 2) + '\n', { flag: 'wx' })
} else {
  console.log('Импортировано выкроек', importReplacements(folder, { armorOnly: true }))
}
