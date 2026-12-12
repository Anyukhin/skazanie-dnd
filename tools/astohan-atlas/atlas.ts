import '../../src/fonts.css'
import '../../src/action-buttons.css'
import './atlas.css'
import { createViewer } from './viewer'

type Entry = { id: string; regionId: string; name: string; width: number; height: number; x: number; y: number; map: unknown; error?: string }
type Atlas = { routes: { from: string; to: string }[]; regions: { id: string; name: string }[]; entries: Entry[]; backgroundImage: string; width: number; height: number }
const status = document.querySelector('p')!
const canvas = document.querySelector('canvas')!
const select = document.querySelector('select')!
const nav = document.querySelector('nav')!
const byId = (id: string) => document.getElementById(id)!

async function start() {
  const { entries, backgroundImage, width, height, routes, regions }: Atlas = await (await fetch('/atlas.json')).json()
  const viewer = createViewer(canvas, status)
  const marker = document.createElement('i')
  document.querySelectorAll('img').forEach(image => { image.src = backgroundImage })
  const plan = byId('plan')
  const dialog = document.querySelector('dialog')!
  const roads = document.querySelector('svg')!
  roads.setAttribute('viewBox', '0 0 ' + width + ' ' + height)
  const places = new Map(entries.map(entry => [entry.id, entry]))
  for (const { from, to } of routes) {
    const a = places.get(from), b = places.get(to)
    if (!a || !b) continue
    const route = document.createElementNS('http://www.w3.org/2000/svg', 'line')
    for (const [key, value] of Object.entries({ x1: a.x, y1: a.y, x2: b.x, y2: b.y })) route.setAttribute(key, String(value))
    roads.append(route)
  }
  const pins = entries.map(({ x, y, id, name, regionId }) => {
    const pin = document.createElement('a')
    pin.href = '#' + id
    pin.ariaLabel = name
    pin.title = regions.find(region => region.id === regionId)?.name ?? ''
    pin.style.left = 100 * x / width + '%'
    pin.style.top = 100 * y / height + '%'
    const label = document.createElement('span')
    label.textContent = name
    if (x > width * .8 || id === 'astohan-wild-forest') label.className = 'west'
    if (id === 'astohan-smugglers-cave' || id === 'astohan-ash-watch') label.className = 'north'
    pin.append(label)
    pin.onclick = () => dialog.close()
    plan.append(pin)
    return pin
  })
  for (const { name, id } of regions) {
    const region = document.createElement('span')
    region.textContent = name
    region.dataset.region = id
    byId('regions').append(region)
  }
  byId('world').onclick = byId('mobile-world').onclick = () => {
    dialog.showModal()
    pins[current].scrollIntoView({ block: 'center', inline: 'center' })
  }
  byId('close').onclick = () => dialog.close()
  byId('world').append(marker)
  let current = -1
  let pending = 0
  const links = entries.map(({ id, name }, index) => {
    const link = document.createElement('a')
    link.href = '#' + id
    link.textContent = name
    nav.append(link)
    select.add(new Option(name, String(index)))
    return link
  })
  function update() {
    const index = Math.max(0, entries.findIndex(entry => '#' + entry.id === location.hash))
    if (current === index) return
    pins[current]?.removeAttribute('aria-current')
    links[current]?.removeAttribute('aria-current')
    current = index
    const entry = entries[index]
    pins[index].setAttribute('aria-current', 'location')
    document.querySelectorAll<HTMLElement>('[data-region]').forEach(label => label.classList.toggle('active', label.dataset.region === entry.regionId))
    links[index].setAttribute('aria-current', 'location')
    links[index].scrollIntoView({ block: 'nearest' })
    select.selectedIndex = index
    marker.style.left = 100 * entry.x / width + '%'
    marker.style.top = 100 * entry.y / height + '%'
    document.title = entry.name + ' · Асстоханские равнины'
    document.querySelector('h2')!.textContent = entry.name
    byId('size').textContent = (index + 1) + ' из ' + entries.length + (entry.error ? '' : ' · ' + entry.width + ' × ' + entry.height + ' клеток')
    canvas.setAttribute('aria-label', 'Карта 3D — ' + entry.name)
    canvas.dataset.ready = 'false'
    canvas.style.visibility = 'hidden'
    status.textContent = entry.error || 'Открываем карту…'
    cancelAnimationFrame(pending)
    if (entry.error) return
    pending = requestAnimationFrame(() => {
      pending = requestAnimationFrame(() => {
        try {
          viewer.show(entry.map)
          canvas.style.visibility = 'visible'
          status.textContent = 'Загружаем детали…'
        } catch (error) {
          status.textContent = String(error)
        }
      })
    })
  }
  function go(index: number) {
    location.hash = entries[(index + entries.length) % entries.length].id
  }
  addEventListener('hashchange', update)
  update()
  select.onchange = () => go(select.selectedIndex)
  const actions = {
    prev: () => go(current - 1), next: () => go(current + 1), reset: viewer.reset,
    left: () => viewer.turn(-1), right: () => viewer.turn(1),
    out: () => viewer.zoom(.8), in: () => viewer.zoom(1.25),
  }
  for (const [id, action] of Object.entries(actions)) byId(id).onclick = action
  addEventListener('keydown', event => {
    if (dialog.open || event.altKey || event.ctrlKey || event.metaKey || event.target === select) return
    const keys: Record<string, () => void> = {
      ArrowLeft: event.shiftKey ? actions.left : actions.prev, ArrowRight: event.shiftKey ? actions.right : actions.next,
      Home: actions.reset, '=': actions.in, '+': actions.in, '-': actions.out,
    }
    const action = keys[event.key]
    if (action) { event.preventDefault(); action() }
  })
  canvas.addEventListener('webglcontextlost', () => { status.textContent = 'Связь с видеокартой прервана. Обновите страницу.' })
  addEventListener('pagehide', event => { if (!event.persisted) viewer.dispose() })
}
start().catch(error => {
  console.error(error)
  status.textContent = 'Не удалось открыть атлас. Проверьте поддержку WebGL 2 и обновите страницу.'
})
