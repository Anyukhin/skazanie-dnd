import { createViewer, openWalk, millId, type Location } from './walk'
import { createNotes, type View } from './notes'
import { cellAt, edgeList } from '../../src/tactical-map-client'
import { tavernId, tavernName, porch, entrance } from './tavern-portal'
import { palaceId } from './navigation'

const get = (selector: string) => document.querySelector<HTMLElement>(selector)!
const loading = get('#loading')
const list = get('#walk-maps') as HTMLDialogElement
const plan = get('#walk-plan') as HTMLDialogElement
const chart = get('#local-map') as HTMLCanvasElement
const canvas = document.querySelector('body > canvas') as HTMLCanvasElement
type Walk = Awaited<ReturnType<typeof openWalk>>

async function start() {
  const entries: Location[] = await (await fetch('/app/maps.json')).json()
  const tavern: Location = { id: tavernId, name: tavernName, map: null }
  const viewer = createViewer()
  let active: Walk | undefined, index = 0, loadingMap = false, journal = false
  const millIndex = entries.findIndex(entry => entry.id === millId)
  const paused = () => loadingMap || list.open || plan.open || journal
  const notes = createNotes({
    capture: () => active!.capture(),
    snapshot: () => active!.snapshot(),
    pause: on => { journal = on; active?.stop() },
    go: async view => {
      const n = view.id === tavernId ? entries.length : entries.findIndex(entry => entry.id === view.id)
      if (n < 0 || ![view.x, view.z, view.pitch, view.yaw, view.zoom].every(Number.isFinite)) throw Error('Точка недоступна')
      await show(n, view)
    },
  })
  async function show(n: number, view?: View, inn = false) {
    if (loadingMap) return
    const entry = n === entries.length ? tavern : entries[n]
    const changing = active?.entry !== entry
    if (!active || changing) {
      loadingMap = true
      loading.hidden = false
      loading.textContent = entry === tavern ? 'Входим в «Семь узлов»…' : 'Открываем карту «' + entry.name + '»…'
      performance.mark('walk:change')
      active?.dispose()
      performance.mark('walk:disposed')
      active = undefined
      delete canvas.dataset.state
      try {
        await new Promise(resolve => setTimeout(resolve, 50))
        active = await openWalk(viewer, entry, paused, () => {
          if (entry === tavern) void show(0, { ...porch, id: palaceId, name: entries[0].name })
          else void show(entries.length)
        }, inn)
        index = n
        document.title = entry.name + ' — Сказание'
        get('#map-name').textContent = entry.name
        get('#count').textContent = entry === tavern ? '' : (n + 1) + '/' + entries.length
        if (entry === tavern) get('#tavern-link').setAttribute('aria-current', 'page')
        else get('#tavern-link').removeAttribute('aria-current')
        get('#map-list').querySelectorAll('a').forEach((a, i) => {
          if (i === index) a.setAttribute('aria-current', 'page')
          else a.removeAttribute('aria-current')
        })
      } catch (error) {
        loading.textContent = 'Карта не загрузилась. Нажмите здесь, чтобы выбрать другую.'
        loading.onclick = () => list.showModal()
        throw error
      } finally { loadingMap = false }
    }
    loading.hidden = true
    if (view) {
      if (!active.restore(view)) throw Error('Это место занято')
    } else if (!changing && n === millIndex) active.enterMill(inn)
    const hash = '#' + entry.id + (inn ? '/inn' : '')
    if (location.hash !== hash) history.replaceState(null, '', hash)
  }
  const open = (n: number) => { void show((n + entries.length) % entries.length).catch(error => console.error(error)) }
  for (const [i, entry] of entries.entries()) {
    const link = document.createElement('a')
    link.href = '#' + entry.id
    const count = document.createElement('b'), size = document.createElement('small')
    const map = entry.map as { width: number; height: number }
    count.textContent = String(i + 1).padStart(2, '0')
    size.textContent = map.width + '×' + map.height
    link.append(count, entry.name, size)
    link.onclick = e => { e.preventDefault(); list.close(); open(i) }
    get('#map-list').append(link)
  }
  get('#mill-link').onclick = e => { e.preventDefault(); list.close(); void show(millIndex, undefined, true) }
  get('#tavern-link').onclick = e => { e.preventDefault(); list.close(); void show(entries.length) }
  const unavailable = () => paused() || active?.talking()
  const toggleMaps = () => {
    if (unavailable()) return
    active?.stop()
    list.showModal()
    list.querySelector<HTMLAnchorElement>('[aria-current]')?.focus()
  }
  get('#choose').onclick = get('#maps-open').onclick = toggleMaps
  get('#prev').onclick = () => { if (!unavailable()) open(index - 1) }
  get('#next').onclick = () => { if (!unavailable()) open(index === entries.length ? 0 : index + 1) }
  get('#notes-open').onclick = () => { if (!unavailable() && active) notes.toggle() }
  function showPlan() {
    if (!active || unavailable()) return
    active.stop()
    drawPlan(active)
    plan.showModal()
  }
  get('#plan-open').onclick = showPlan
  window.addEventListener('keydown', e => {
    if (unavailable() || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat || !active) return
    if (e.code === 'KeyM') toggleMaps()
    if (e.code === 'KeyP') showPlan()
    if (e.code === 'KeyN') { e.preventDefault(); notes.toggle() }
    if (e.code === 'PageDown' || e.code === 'PageUp') { e.preventDefault(); open(e.code === 'PageDown' && index === entries.length ? 0 : index + (e.code === 'PageDown' ? 1 : -1)) }
  })
  function route() {
    if (paused()) return
    if (location.hash === '#' + millId + '/inn') void show(millIndex, undefined, true)
    else if (location.hash === '#' + tavernId) void show(entries.length)
    else open(Math.max(0, entries.findIndex(entry => '#' + entry.id === location.hash)))
  }
  window.addEventListener('hashchange', route)
  route()
}

function drawPlan(walk: Walk) {
  const { entry, map } = walk
  const { x, z, yaw, level } = walk.capture()
  const left = level ? 20 : entry.id === tavernId ? 5 : 0
  const top = level ? 14 : entry.id === tavernId ? 3 : 0
  const width = level ? 20 : map.width - left
  const height = level ? 20 : entry.id === palaceId ? 31 : map.height - top
  const scale = level ? 32 : 16
  chart.width = width * scale
  chart.height = height * scale
  chart.style.width = 'min(660px,77vw,' + 60 * width / height + 'vh)'
  const c = chart.getContext('2d')!
  c.scale(scale, scale)
  c.fillStyle = '#171311'
  c.fillRect(0, 0, width, height)
  c.translate(-left, -top)
  for (let j = top; j < height + top; j++) for (let i = left; i < width + left; i++) {
    const cell = cellAt(map, i, j)
    if (level) {
      if (walk.free(i + .5, j + .5)) {
        c.fillStyle = '#b88453'
        c.fillRect(i, j, 1, 1)
      }
      continue
    }
    if (!cell && !(entry.id === palaceId && j >= 17 && walk.free(i + .5, j + .5))) continue
    c.fillStyle = cell?.surface === 'water' ? '#3d6575' : !walk.free(i + .5, j + .5) ? '#4e4137'
      : cell?.material === 'grass' ? '#76855b' : cell?.material === 'wood' ? '#b88453' : '#b5a286'
    c.fillRect(i, j, 1, 1)
  }
  for (const edge of level ? [] : edgeList(map)) {
    if (edge.kind === 'none') continue
    const gate = entry.id === palaceId && edge.dir === 's' && edge.y === 16 && [11, 12].includes(edge.x)
    c.strokeStyle = gate || edge.kind === 'door' ? '#ffe987' : '#392318'
    c.lineWidth = .23
    c.beginPath()
    c.moveTo(edge.x + 1, edge.y + 1)
    c.lineTo(edge.x + Number(edge.dir === 'e'), edge.y + Number(edge.dir === 's'))
    c.stroke()
  }
  if (entry.id === palaceId || entry.id === tavernId) {
    const door = entry.id === palaceId ? entrance : { x: 12, z: 14.7 }
    c.fillStyle = '#ffdb71'
    c.fillRect(door.x - .38, door.z - .23, .76, .46)
    c.font = 'bold .9px Alegreya, Georgia, serif'
    c.textAlign = 'center'
    c.lineWidth = .16
    c.strokeStyle = '#27160a'
    const label = entry.id === palaceId ? 'Семь узлов' : 'Во двор'
    c.strokeText(label, door.x, door.z - .45)
    c.fillText(label, door.x, door.z - .45)
  }
  if (walk.millSpawn) {
    const { x, z } = walk.millSpawn
    c.fillStyle = '#ffe4a8'
    c.strokeStyle = '#27160a'
    c.lineWidth = .4
    c.font = 'bold 2px Alegreya, Georgia, serif'
    c.textAlign = 'center'
    c.strokeText('Жернова и весла', x, z - 1.5)
    c.fillText('Жернова и весла', x, z - 1.5)
    c.fillRect(x - .5, z - .5, 1, 1)
  }
  for (const stair of walk.stairs()) {
    c.fillStyle = '#ffe4a8'
    c.strokeStyle = '#27160a'
    c.lineWidth = level ? .16 : .4
    c.fillRect(stair.x - .7, stair.z - .7, 1.4, 1.4)
    c.font = level ? 'bold .9px Alegreya, Georgia, serif' : 'bold 2px Alegreya, Georgia, serif'
    const labelZ = stair.z + (level ? stair.z > 24 ? 2.2 : -1.6 : -1.2)
    c.textAlign = 'center'
    c.strokeText(stair.label, stair.x, labelZ)
    c.fillText(stair.label, stair.x, labelZ)
  }
  c.translate(x, z)
  c.rotate(yaw)
  const r = Math.max(.58, width * .017)
  c.fillStyle = '#a4202b'
  c.strokeStyle = '#fff2c4'
  c.lineWidth = r * .19
  c.beginPath()
  c.moveTo(0, -r * 1.65)
  c.lineTo(r, r)
  c.lineTo(0, r * .45)
  c.lineTo(-r, r)
  c.closePath()
  c.fill()
  c.stroke()
  get('#plan-title').textContent = entry.name + (level != null ? ' · Этаж ' + (level + 1) : '')
  const status = get('#plan-status')
  status.textContent = 'Стрелка показывает героя. Нажмите на свободное место для перехода.'
  chart.onclick = event => {
    const box = chart.getBoundingClientRect()
    const x = left + (event.clientX - box.left) * width / box.width, z = top + (event.clientY - box.top) * height / box.height
    if (walk.restore({ x, z, yaw, level })) plan.close()
    else status.textContent = 'Здесь нет прохода. Выберите свободное место.'
  }
}

start().catch(error => {
  loading.textContent = 'Не удалось открыть список карт. Перезагрузите страницу.'
  console.error(error)
})
