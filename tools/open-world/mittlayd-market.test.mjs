import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

registerHooks({resolve(s,c,next) {
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s += '.ts'
  return next(s,c)
}})
const { buildings } = await import('./buildings.ts')
const { streets } = await import('./interiors-streets.ts')
const { withMarketGoods } = await import('./mittlayd-market.ts')
const { refinedPropUrl } = await import('./city-props.ts')

test('Митглайд — товары на досках обоих прилавков, проходы и чужие рынки не меняются', () => {
  const kinds = []
  streets().forEach((street, i) => {
    const b = buildings[i]
    const before = structuredClone(street)
    const display = withMarketGoods(b, street)
    assert.deepEqual(street, before)
    const stall = street.find(p => p.key === 'kenney_town_stall_green')
    if (b.placeId !== 'astohan-mittlayd' || !stall) return assert.equal(display, street)
    kinds.push(b.kind)
    assert.equal(stall.info.action, 'Осмотреть')
    const items = display.slice(street.length)
    assert(items.some(p => p.key === (b.kind === 'shop' ? 'detail_flour_bin' : 'sk_cheese_wheel')))
    for (const p of items) {
      const url = refinedPropUrl(p.key) ?? new URL('../../public/assets/styles/stylized/props/'+p.key+'.glb', import.meta.url)
      assert.equal(readFileSync(new URL(url)).toString('ascii', 0, 4), 'glTF', p.key)
      const [x,z] = stall.turn % 2 ? [p.z-stall.z,p.x-stall.x] : [p.x-stall.x,p.z-stall.z]
      const [w,d] = (p.turn-stall.turn) % 2 ? [p.d,p.w] : [p.w,p.d]
      assert(Math.abs(x)+w/2 < .35*stall.w && Math.abs(z)+d/2 < .43*stall.d, p.key)
      assert(Math.abs(p.y-stall.y-.295*stall.h) < .002)
    }
  })
  assert.deepEqual(kinds.sort(), ['shop','tavern'])
})
