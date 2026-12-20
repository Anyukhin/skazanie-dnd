import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'

registerHooks({resolve(s,c,next){
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s+='.ts'
  return next(s,c)
}})
const { buildings } = await import('./buildings.ts')
const { furnish } = await import('./interiors-layout.ts')
const room = buildings.find(b => b.id === 'astohan-mittlayd-tavern-0')
const { props, cast } = furnish(room)
const people = cast.filter(p => !p.outside)
const rx = p => (p.turn % 2 ? p.d : p.w) / 2
const rz = p => (p.turn % 2 ? p.w : p.d) / 2

test('«Жернова и весла» сохраняют торговлю и подсказку Йоста', () => {
  assert.deepEqual(cast.slice(0, 3).map(p => p.info.name), ['Фема', 'Йост', 'Рыбачка'])
  assert.equal(people[0].info.shop, room.id)
  // Стойка не должна перехватывать разговор с хозяйкой.
  for (const x of [-1.85, -1.35, -.85]) {
    const distance = p => Math.hypot(p.x-x, p.z+1.35)
    assert(props.every(p => !p.info || distance(p)>distance(people[0])))
  }
  const book = props.find(p => p.info?.name === 'Книга постояльцев')
  assert.match(book.info.text, /ольхи с тремя вёслами/)
  assert.equal(book.info.action, 'Читать')
})

test('Утварь стоит на опоре, мебель не пересекается', () => {
  // Огонь находится внутри топки.
  const solid = props.filter(p => p.key !== 'sk_hearth_fire')
  for (const [i,p] of solid.entries()) {
    if (p.y > 0) assert(solid.some(q => Math.abs(q.y + q.h - p.y) < .001 &&
      Math.abs(p.x-q.x) <= rx(q) && Math.abs(p.z-q.z) <= rz(q)), p.key)
    for (const q of solid.slice(i+1)) {
      assert(Math.min(rx(p)+rx(q)-Math.abs(p.x-q.x), rz(p)+rz(q)-Math.abs(p.z-q.z),
        Math.min(p.y+p.h,q.y+q.h)-Math.max(p.y,q.y)) < .002, p.key+' и '+q.key)
    }
  }
})

test('От двери можно дойти до каждой подсказки E с учётом соседних целей', () => {
  const targets = [...props.filter(p => p.info), ...people]
  const missing = new Set(targets)
  const floor = props.filter(p => p.y === 0)
  const queue = [[0,42]], seen = new Set()
  for (const [i,j] of queue) {
    const key = i+','+j, x = i/10, z = j/10
    if (seen.has(key) || Math.abs(x)>6.24 || Math.abs(z)>4.24) continue
    seen.add(key)
    const distance = p => Math.hypot(p.x-x,p.z-z)
    if (people.some(p => distance(p)<.61)) continue
    if (floor.some(p => Math.hypot(Math.max(0,Math.abs(p.x-x)-rx(p)),Math.max(0,Math.abs(p.z-z)-rz(p)))<.29)) continue
    const nearest = targets.reduce((a,b) => distance(a)<=distance(b) ? a : b)
    if (distance(nearest)<2.6) missing.delete(nearest)
    if (!missing.size) break
    queue.push([i-1,j],[i+1,j],[i,j-1],[i,j+1])
  }
  assert.deepEqual([...missing].map(p => p.info.name), [])
})
