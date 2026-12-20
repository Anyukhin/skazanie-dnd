import * as THREE from 'three'
import { createSettings, itemFields, type Field, type Item, type Values } from './mill-editor-state'
import type { View } from './notes'
import './mill-editor.css'

type Ports = {
  scene: THREE.Scene; camera: THREE.PerspectiveCamera; renderer: THREE.WebGLRenderer
  sky: THREE.HemisphereLight; sun: THREE.DirectionalLight; player: THREE.Vector3
  interior: { editables: readonly Item[]; refresh: (player: THREE.Vector3) => boolean }
  dialog?: unknown
  stop: () => void; canOpen: () => boolean
  capture: () => View; setView: (view: Pick<View, 'pitch' | 'yaw' | 'zoom'>) => void
}

const tabs = [
  ['Свет', 'M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0'],
  ['Среда', 'M3 9h12a3 3 0 1 0-3-3M2 13h17a2 2 0 1 0-2-2M4 17h8a2 2 0 1 1-2 2'],
  ['Камера', 'M2 7h5l2-3h6l2 3h5v13H2ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0'],
  ['Предметы', 'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5m-9 5v10'],
  ['Графика', 'M2 4h20v13H2ZM12 17v4m-5 0h10M6 13l4-4 3 3 5-5'],
  ['Запись', 'M14 4H4v17h16V11M8 16l1-4L19 2l3 3-10 10Z'],
] as const

export function createMillEditor(ports: Ports) {
  const { scene, camera, sky, sun, renderer, interior, capture, setView } = ports
  const canvas = renderer.domElement
  const { id, name } = capture()
  const key = 'skazanie.walk.editor.v1.' + id
  const ratio = renderer.getPixelRatio()
  const exposure = renderer.toneMappingExposure
  const shadows = renderer.shadowMap.enabled
  const items = interior.editables
  const { radToDeg, degToRad } = THREE.MathUtils
  const fields: Field[][] = tabs.map(() => [])
  function field(tab: number, key: string, name: string, initial: number, min: number, max: number,
    step: number, set: (value: number) => void, unit = '') {
    fields[tab].push({ key, name, initial, min, max: Math.max(initial, max), step, set, unit })
  }
  function color(tab: number, key: string, name: string, target: THREE.Color) {
    field(tab, key + '.color', name, target.getHex(), 0, 0xffffff, 1, n => target.setHex(n))
  }
  field(0, 'exposure', 'Экспозиция', exposure, .1, 3, .01, n => { renderer.toneMappingExposure = n })
  field(0, 'sky', 'Рассеянный свет', sky.intensity, 0, 4, .01, n => { sky.intensity = n })
  color(0, 'sky', 'Свет сверху', sky.color)
  color(0, 'ground', 'Свет снизу', sky.groundColor)
  if (sun.parent) {
    const direction = new THREE.Spherical().setFromVector3(sun.position.clone().sub(sun.target.position))
    function orient() {
      sun.position.setFromSpherical(direction).add(sun.target.position)
      sun.shadow.needsUpdate = true
    }
    field(0, 'sun', 'Солнце', sun.intensity, 0, 6, .01, n => { sun.intensity = n })
    color(0, 'sun', 'Цвет солнца', sun.color)
    field(0, 'azimuth', 'Азимут солнца', radToDeg(direction.theta), -180, 180, 1, n => {
      direction.theta = degToRad(n)
      orient()
    }, '°')
    field(0, 'altitude', 'Высота солнца', 90 - radToDeg(direction.phi), 2, 88, 1, n => {
      direction.phi = degToRad(90 - n)
      orient()
    }, '°')
  }
  if (scene.fog instanceof THREE.Fog) {
    const fog = scene.fog
    const width = fog.far - fog.near
    field(1, 'near', 'Начало тумана', fog.near, 0, 30, .1, n => { fog.far += n - fog.near; fog.near = n })
    field(1, 'width', 'До полной непрозрачности', width, .5, 65, .1, n => { fog.far = fog.near + n })
    color(1, 'fog', 'Цвет тумана', fog.color)
  }
  if (scene.environment) field(1, 'environment', 'Свет окружения', scene.environmentIntensity, 0, 4, .01, n => { scene.environmentIntensity = n })
  const lantern = camera.children.find(node => node instanceof THREE.PointLight)
  if (lantern) field(0, 'lantern', 'Подсветка героя', lantern.intensity, 0, 6, .01, n => { lantern.intensity = n })
  function cameraValues() {
    const { pitch, yaw, zoom } = capture()
    return { pitch: radToDeg(pitch), yaw: radToDeg(Math.atan2(Math.sin(yaw), Math.cos(yaw))), zoom }
  }
  const view = cameraValues()
  field(2, 'zoom', 'Расстояние', view.zoom, 1.02, 4, .01, zoom => setView({ ...capture(), zoom }))
  field(2, 'pitch', 'Наклон', view.pitch, -5.73, 54, .1, n => setView({ ...capture(), pitch: degToRad(n) }), '°')
  field(2, 'yaw', 'Поворот', view.yaw, -180, 180, .1, n => setView({ ...capture(), yaw: degToRad(n) }), '°')
  function setFov(n: number) { camera.fov = n; camera.updateProjectionMatrix() }
  field(2, 'fov', 'Угол обзора', camera.fov, 30, 95, 1, setFov, '°')
  fields[3] = items.flatMap(itemFields)
  field(4, 'resolution', 'Разрешение', 100, 50, 150, 5, n => renderer.setPixelRatio(ratio * n / 100), '%')
  field(4, 'shadows', 'Тени', Number(shadows), 0, 1, 1, n => { renderer.shadowMap.enabled = !!n; sun.shadow.needsUpdate = true })
  const settings = createSettings(fields.flat(), () => interior.refresh(ports.player))
  const controller = new AbortController()
  const { signal } = controller
  const root = document.createElement('div')
  root.id = 'mill-editor'
  root.innerHTML = `
    <button class="me-open" aria-expanded="false">Редактор <kbd>F8</kbd></button>
    <aside hidden aria-label="Редактор сцены">
      <div class="me-tabs" role="group" aria-label="Инструменты"></div>
      <div class="me-top"><div><small></small><h2>Редактор сцены</h2></div>
        <span class="me-fps"></span><button class="me-close" aria-label="Закрыть редактор" title="Закрыть редактор"><kbd>F8</kbd></button>
      </div>
      <div class="me-tools"><button class="me-compare" aria-pressed="false">До / после</button>
        <button class="me-undo">Отменить</button><button class="me-reset">Сбросить всё</button></div>
      <div class="me-body">
        <h3></h3><div class="me-options"></div>
        <label class="me-note" hidden>Замечание к сцене<textarea maxlength="4000" rows="6" placeholder="Что стоит изменить?"></textarea>
          <small>В JSON попадут замечание, ракурс, выбранный предмет и все настройки сцены.</small></label>
        <p class="me-stats"></p>
      </div>
      <div class="me-bottom"><span role="status"></span>
        <button class="me-save" title="Сохранить в этом браузере для этого места">Сохранить</button>
        <button class="me-export">Экспорт JSON</button>
      </div>
    </aside>
    <div class="me-marker" hidden></div>`
  document.body.append(root)
  const get = <T extends HTMLElement = HTMLElement>(query: string) => root.querySelector<T>(query)!
  const panel = get('aside'), open = get('button'), close = get('.me-close')
  const controls = get('.me-options'), marker = get('.me-marker')
  const undo = get<HTMLButtonElement>('.me-undo'), reset = get<HTMLButtonElement>('.me-reset')
  const compare = get('.me-compare'), save = get<HTMLButtonElement>('.me-save')
  const download = get<HTMLButtonElement>('.me-export'), note = get<HTMLTextAreaElement>('textarea')
  const status = (message: string) => { get('[role=status]').textContent = message }
  get('.me-top small').textContent = name
  let selected = items[0], tab = 0, after: Values | undefined
  let started = 0, frames = 0
  try {
    const raw = localStorage.getItem(key)
    if (raw) {
      const loaded = settings.load(raw, id)
      if (loaded) { note.value = loaded.note; status('Загружено из этого браузера') }
      else status('Сохранённые настройки не подошли')
    }
  } catch { status('Не удалось прочитать настройки') }

  function apply(next: Values) {
    const ok = settings.apply(next)
    status(ok ? '' : 'Место занято или правка недопустима')
    return ok
  }
  function buttons() {
    undo.disabled = !!after || !settings.canUndo
    reset.disabled = save.disabled = download.disabled = note.disabled = !!after
    compare.setAttribute('aria-pressed', String(!!after))
    compare.textContent = after ? 'К правкам' : 'До / после'
  }
  function control(f: Field) {
    const row = document.createElement('label')
    row.textContent = f.name
    const input = document.createElement('input')
    const output = document.createElement('output')
    const color = f.key.endsWith('.color'), check = f.key === 'shadows'
    input.type = color ? 'color' : check ? 'checkbox' : 'range'
    input.name = f.key
    input.setAttribute('aria-label', f.name)
    input.disabled = !!after
    if (!color && !check) {
      input.min = String(f.min)
      input.max = String(f.max)
      input.step = String(f.step)
      row.append(output)
    }
    function sync() {
      const value = settings.values[f.key]
      if (check) input.checked = !!value
      else if (color) input.value = '#' + value.toString(16).padStart(6, '0')
      else {
        input.value = String(value)
        output.textContent = value.toLocaleString('ru', { maximumFractionDigits: 2 }) + f.unit
        input.style.setProperty('--fill', 100 * (value - f.min) / (f.max - f.min) + '%')
      }
    }
    let before: Values | undefined
    input.oninput = () => {
      before ??= settings.values
      const value = check ? Number(input.checked) : color ? parseInt(input.value.slice(1), 16) : input.valueAsNumber
      apply({ ...settings.values, [f.key]: value })
      sync()
    }
    input.onchange = input.onblur = () => {
      if (before) settings.commit(before)
      before = undefined
      buttons()
    }
    sync()
    row.append(input)
    controls.append(row)
  }

  function change(next: Values) {
    const before = settings.values
    if (apply(next)) settings.commit(before)
    render()
  }
  function render() {
    buttons()
    marker.hidden = true
    root.querySelectorAll('.me-tabs button').forEach((el, i) => el.setAttribute('aria-pressed', String(i === tab)))
    get('h3').textContent = ['Освещение', 'Окружение', 'Камера', 'Расстановка', 'Графика', 'Замечание'][tab]
    get('.me-note').hidden = tab !== 5
    get('.me-stats').hidden = tab !== 4
    controls.replaceChildren()
    const active = fields[tab].filter(f => !f.item || f.item === selected)
    if (tab === 0 && sun.parent) {
      const strip = document.createElement('div')
      strip.className = 'me-day'
      const presets: Record<string, Values> = {
        Утро: { sky: 1.2, sun: 1.65, 'sun.color': 0xffcd93, 'sky.color': 0xffe6ce, azimuth: 78, altitude: 19 },
        День: settings.defaults,
        Закат: { sky: .9, sun: 2, 'sun.color': 0xff9556, 'sky.color': 0xd69986, azimuth: -81, altitude: 10 },
        Ночь: { sky: .45, sun: .35, 'sun.color': 0x9ac4ff, 'sky.color': 0x6897d2, azimuth: -120, altitude: 46 },
      }
      for (const [label, preset] of Object.entries(presets)) {
        const button = document.createElement('button')
        button.textContent = label
        button.disabled = !!after
        button.onclick = () => {
          const next = { ...settings.values }
          for (const key of Object.keys(presets.Утро)) next[key] = preset[key]
          change(next)
        }
        strip.append(button)
      }
      controls.append(strip)
    }
    if (tab === 3) {
      const select = document.createElement('select')
      select.setAttribute('aria-label', 'Предмет или персонаж')
      for (const item of items) select.add(new Option(item.name, item.id, false, selected === item))
      select.onchange = () => { selected = items[select.selectedIndex]; render() }
      const hint = document.createElement('small')
      hint.textContent = 'Выберите в списке или нажмите на предмет в сцене.'
      controls.append(select, hint)
    }
    active.forEach(control)
    if (tab === 3) {
      const restore = document.createElement('button')
      restore.textContent = 'Сбросить предмет'
      restore.disabled = !!after
      restore.onclick = () => change({ ...settings.values, ...Object.fromEntries(active.map(f => [f.key, f.initial])) })
      controls.append(restore)
    }
  }
  tabs.forEach(([label, path], i) => {
    if (!fields[i].length && i !== 5) return
    const button = document.createElement('button')
    button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + path + '"/></svg>' + label
    button.onclick = () => { tab = i; render(); get('.me-body').scrollTop = 0 }
    get('.me-tabs').append(button)
  })
  function compareToggle() {
    const before = settings.values
    if (!apply(after ?? settings.defaults)) return
    after = after ? undefined : before
    if (after) status('Показана исходная сцена')
    render()
  }
  compare.onclick = compareToggle
  reset.onclick = () => change(settings.defaults)
  undo.onclick = () => { status(settings.undo() ? '' : 'Отойдите от занятого места'); render() }
  function serialize() {
    return JSON.stringify({ version: 1, id, name, view: capture(), item: selected?.id,
      values: settings.values, note: note.value }, null, 2)
  }
  save.onclick = () => {
    try {
      localStorage.setItem(key, serialize())
      status('Сохранено в этом браузере')
    } catch { status('Хранилище недоступно. Экспортируйте JSON') }
  }
  note.oninput = () => status('')
  download.onclick = () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([serialize()], { type: 'application/json' }))
    link.download = id + '-scene.json'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 10000)
  }
  function toggle() {
    const showing = !!panel.hidden
    if (showing && !ports.canOpen()) return
    if (after) compareToggle()
    ports.stop()
    panel.hidden = !showing
    open.hidden = showing
    open.setAttribute('aria-expanded', String(showing))
    document.body.classList.toggle('mill-editing', showing)
    marker.hidden = true
    if (showing) {
      settings.apply({ ...settings.values, ...cameraValues() })
      render()
      started = performance.now()
      frames = 0
      get('.me-fps').textContent = ''
      close.focus()
    } else open.focus()
    window.dispatchEvent(new Event('resize'))
  }
  open.onclick = close.onclick = toggle
  window.addEventListener('keydown', e => {
    if (e.code === 'F8' || (!panel.hidden && e.code === 'Escape')) {
      e.stopImmediatePropagation()
      e.preventDefault()
      if (!e.repeat) toggle()
    } else if (!panel.hidden) {
      e.stopImmediatePropagation()
      if (e.code === 'KeyZ' && (e.ctrlKey || e.metaKey) && e.target !== note) {
        e.preventDefault()
        undo.click()
      }
    }
  }, { capture: true, signal })
  canvas.addEventListener('click', e => {
    if (panel.hidden || after || !items.length) return
    const box = canvas.getBoundingClientRect()
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2((e.clientX - box.left) * 2 / box.width - 1,
      1 - (e.clientY - box.top) * 2 / box.height), camera)
    const hit = ray.intersectObjects(items.map(item => item.object), true)[0]
    for (let node: THREE.Object3D | null = hit?.object; node; node = node.parent) {
      const match = items.find(item => item.object === node)
      if (!match) continue
      selected = match
      tab = 3
      render()
      get('.me-body').scrollTop = 0
      return
    }
  }, { signal })
  const point = new THREE.Vector3()
  return {
    isOpen: () => !panel.hidden,
    update(_dt: number) {
      if (camera.fov !== settings.values.fov) setFov(settings.values.fov)
      if (panel.hidden) return
      const now = performance.now()
      frames++
      if (now - started >= 750) {
        const ms = (now - started) / frames
        get('.me-fps').textContent = Math.round(1000 / ms) + ' FPS'
        get('.me-stats').textContent = canvas.width + ' × ' + canvas.height + ' · ' + ms.toLocaleString('ru', { maximumFractionDigits: 1 }) + ' мс на кадр'
        started = now
        frames = 0
      }
      if (tab === 3 && selected) {
        selected.object.getWorldPosition(point).project(camera)
        marker.hidden = Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1
        if (marker.textContent !== selected.name) marker.textContent = selected.name
        marker.style.left = (point.x + 1) * canvas.clientWidth / 2 + 'px'
        marker.style.top = (1 - point.y) * canvas.clientHeight / 2 + 'px'
      }
    },
    dispose() {
      controller.abort()
      document.body.classList.remove('mill-editing')
      root.remove()
      renderer.toneMappingExposure = exposure
      renderer.shadowMap.enabled = shadows
      if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio)
    },
  }
}
