import { writeFileSync } from 'node:fs'
import catalog from '../data/dndsu-spells-0-6.json' with { type: 'json' }
import selected from '../src/graphics-lab-spells.json' with { type: 'json' }
import { compileClientModules } from '../test/kit/client-ts.mjs'

const [output, mode] = process.argv.slice(2)
if (!output || (mode && mode !== '--extra-only')) {
  throw new Error('Использование: node tools/build-gfx2-spell-representatives.mjs input.json [--extra-only]')
}

const { modules: [{ spellVisualAudit }] } = await compileClientModules(['src/spell-effects.ts'])
const originalIds = new Set(selected)
const labels = new Map(catalog.spells.map(({ id, name }) => [id, name]))
const priority = (card) => (
  (originalIds.has(card.id) ? 0 : 10)
  + (card.visualVariant ? 4 : 0)
  + (card.mechanicsSupport === 'verified' || card.mechanicsSupport === 'partial' ? 0 : 1)
)
const cards = spellVisualAudit().filter(({ id }) => id !== 'fireball')
  .sort((left, right) => priority(left) - priority(right) || left.id.localeCompare(right.id, 'en'))
const families = new Map()
const channelForms = new Map()
for (const card of cards) {
  if (!families.has(card.family)) families.set(card.family, card.id)
  if (card.channelForm && !channelForms.has(card.channelForm)) channelForms.set(card.channelForm, card.id)
}
if (families.size !== 33 || channelForms.size !== 7) {
  throw new Error(`Ожидались 33 семейства и 7 типов канала, получено ${families.size} и ${channelForms.size}`)
}

const representatives = new Set([...families.values(), ...channelForms.values()])
const spells = cards.filter(({ id }) => representatives.has(id) && (mode !== '--extra-only' || !originalIds.has(id)))
  .map(({ id, family, kind, channelForm }) => ({ id, label: labels.get(id) ?? id, family, kind, channelForm }))
writeFileSync(output, `${JSON.stringify({
  spells,
  families: Object.fromEntries(families),
  channelForms: Object.fromEntries(channelForms),
}, null, 2)}\n`)
