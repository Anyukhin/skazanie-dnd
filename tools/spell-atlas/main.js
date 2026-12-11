import * as before from 'atlas-before'
import * as after from './version.js'
import { render } from './stage.js'

const $ = (id) => document.getElementById(id)
const audio = JSON.parse($('audio').textContent)
$('audio').remove()
const examples = ['control-water', 'circle-of-death', 'aura-of-life', 'aura-of-purity', 'fly', 'barkskin',
  'summon-fey', 'summon-beast', 'ice-knife', 'chain-lightning', 'mirror-image', 'teleportation-circle']
const still = .745
const schools = {
  'Воплощение': '#ef9d76', 'Вызов': '#bd9ada', 'Ограждение': '#88bfe1', 'Прорицание': '#e5c178',
  'Иллюзия': '#98a3f6', 'Преобразование': '#83c894', 'Очарование': '#e092b9', 'Некромантия': '#a5b2aa',
}
const phases = { start: 'Подготовка', launch: 'Выпуск', contact: 'Контакт', complete: 'Затухание' }
const catalog = [...after.entries.values()].map(({ spell }) => spell)
  .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
const tracks = [before, after].map((client, index) => {
  const panel = $('stage').content.firstElementChild.cloneNode(true)
  const label = index ? 'После' : 'До'
  panel.querySelector('h3').textContent = label
  panel.querySelector('canvas').setAttribute('aria-label', 'Эффект «' + label + '»')
  const listen = panel.querySelector('button')
  listen.setAttribute('aria-label', 'Слушать «' + label + '»')
  listen.onclick = () => play([index])
  $('stages').append(panel)
  const { manifest, assets } = audio.tracks[index]
  const player = client.createCombatAudio({
    manifest,
    async loader(url, ctx) {
      try {
        const bytes = Uint8Array.from(atob(audio.clips[assets[url]]), c => c.charCodeAt(0))
        return await ctx.decodeAudioData(bytes.buffer)
      } catch (error) {
        $('message').textContent = 'Не удалось прочитать запись Ogg. Попробуйте открыть файл в Chrome.'
        throw error
      }
    },
  })
  return { client, context: panel.querySelector('canvas').getContext('2d'), panel, player, manifest }
})
let selected, duration, visible, request, wait, generation = 0, volume = false
const starts = []
function stop() {
  generation++
  clearTimeout(wait)
  for (const handle of starts.splice(0)) clearTimeout(handle)
  cancelAnimationFrame(request)
  for (const track of tracks) {
    track.player.cancel()
    track.panel.classList.remove('active')
  }
  $('compare').querySelector('span').textContent = Number($('gain').value) ? 'Сравнить по очереди' : 'Без звука'
  $('compare').querySelector('use').setAttribute('href', '#play')
  $('compare').dataset.playing = ''
}
function draw(fraction) {
  $('frame').value = fraction * 1000
  $('percent').value = Math.round(fraction * 100) + '%'
  const elapsed = fraction * duration
  for (const track of tracks) {
    const segment = track.segments.findLast(item => item.start <= elapsed)
    render(segment, Math.min(1, (elapsed - segment.start) / segment.cue.durationMs), volume)
    const active = track.plan.findLast(step => elapsed + .001 >= step.atMs)
    for (const step of track.plan) step.button.classList.toggle('current', step.atMs === active?.atMs)
  }
}
function setFocus(zoom) {
  // Единый центр для двух версий, даже когда лаборатория раньше указывала
  // лишнего получателя или показывала только одного из двух.
  const points = tracks.flatMap(track => track.segments.flatMap(({ cue, actors }) => {
    const position = cue.center ?? cue.position ?? cue.to
    if (position) return [position]
    const ids = cue.targetIds?.length ? cue.targetIds : [cue.targetId ?? cue.actorId]
    return actors.filter(actor => ids.includes(actor.id))
  }))
  const middle = axis => {
    const values = points.map(point => point[axis])
    return (Math.min(...values) + Math.max(...values)) / 2
  }
  const point = points.length ? { x: middle('x'), y: middle('y') } : undefined
  for (const track of tracks) for (const segment of track.segments) segment.focus = zoom ? point : undefined
  $('zoom').setAttribute('aria-pressed', String(zoom))
}
function select(id, options = {}) {
  stop()
  selected = id
  const { spell, support } = after.entries.get(id)
  $('name').textContent = spell.name
  const status = spell.mechanics2014?.mechanicsSupport ?? support
  const label = status === 'verified' ? 'Проверено' : status === 'partial' ? 'Частично' : 'Только показ'
  $('meta').textContent = [spell.level ? spell.level + '-й круг' : 'Заговор', spell.school, label + ' · D&D 2014'].join(' · ')
  for (const track of tracks) {
    for (const segment of track.segments ?? []) segment.effect?.dispose()
    const { client, panel, manifest, context } = track
    const { cues, actors, sound } = client.preview(id)
    // У массового лечения несколько событий на одну команду. Как и на доске,
    // все реплики идут по очереди, каждая со своим звуком и получателем.
    track.duration = 0
    track.segments = cues.map(cue => {
      const start = track.duration
      track.duration += cue.durationMs
      return { cue, actors, client, context, start }
    })
    track.plan = track.segments.flatMap(({ cue, start }) => client.resolveCombatAudioPlan(cue, manifest, { castGesture: volume })
      .filter(step => !step.duplicateOf && step.clipIds.length)
      .map(step => ({ ...step, atMs: step.atMs + start })))
    panel.querySelector('strong').textContent = 'Звук — ' + sound
    panel.querySelector('span').textContent = (track.duration / 1000).toLocaleString('ru') + ' с'
    const row = panel.querySelector('.phases')
    row.replaceChildren()
    for (const step of track.plan) {
      const button = document.createElement('button')
      button.textContent = phases[step.phase] + (step.layerClipIds?.length ? ' ×2' : '')
      button.title = 'Перейти к фазе — ' + Math.round(step.atMs) + ' мс'
      button.onclick = () => { stop(); draw(step.atMs / duration) }
      step.button = button
      row.append(button)
    }
  }
  duration = Math.max(...tracks.map(track => track.duration))
  for (const button of $('list').querySelectorAll('button')) {
    if (button.dataset.id === id) button.setAttribute('aria-current', 'true')
    else button.removeAttribute('aria-current')
  }
  setFocus(options.zoom ?? tracks.every(track => track.segments.every(({ cue }) => cue.kind === 'channel' && cue.channelType !== 'teleport')))
  if (options.fraction != null) draw(options.fraction)
  else drawStill()
}
function drawStill() {
  draw(still * Math.min(...tracks.map(track => track.segments[0].cue.durationMs)) / duration)
}

async function play(sequence) {
  stop()
  const run = generation
  $('message').textContent = ''
  $('compare').dataset.playing = 'yes'
  $('compare').querySelector('span').textContent = 'Остановить'
  $('compare').querySelector('use').setAttribute('href', '#stop')
  const audible = Number($('gain').value) > 0
  if (audible) {
    // Обе дорожки разблокируются в обработчике жеста, до первого await.
    await Promise.all(sequence.map(async index => {
      const { player, segments } = tracks[index]
      if (await player.unlock()) await player.preload(segments.map(segment => segment.cue))
      else $('message').textContent = 'Браузер заблокировал звук. Разрешите воспроизведение и попробуйте ещё раз.'
    }))
  }
  function next() {
    if (run !== generation) return
    const track = tracks[sequence.shift()]
    for (const item of tracks) item.panel.classList.toggle('active', audible && item === track)
    draw(0)
    const start = performance.now()
    if (audible) for (const segment of track.segments) {
      const schedule = () => track.player.schedule(segment.cue, { preview: true, castGesture: volume })
      if (segment.start) starts.push(setTimeout(schedule, segment.start))
      else schedule()
    }
    // Удар может длиться дольше анимации. Даём прозвучать всему окну
    // последней фазы до старта другой версии.
    const end = audible ? Math.max(duration, ...track.plan.map(step => step.atMs + step.windowMs)) : duration
    function tick() {
      if (run !== generation) return
      const progress = Math.min(1, (performance.now() - start) / duration)
      draw(progress)
      if (progress < 1) request = requestAnimationFrame(tick)
      else wait = setTimeout(sequence.length ? next : () => { stop(); drawStill() }, end - duration + 180)
    }
    request = requestAnimationFrame(tick)
  }
  next()
}
$('compare').onclick = () => $('compare').dataset.playing ? stop() : play(Number($('gain').value) ? [0, 1] : [1])
$('frame').oninput = () => { stop(); draw($('frame').value / 1000) }
let gain = 25
function setGain(value) {
  if (value) gain = value
  $('gain').value = value
  $('mute').setAttribute('aria-pressed', String(!value))
  $('mute').setAttribute('aria-label', value ? 'Выключить звук' : 'Включить звук')
  for (const { player, panel } of tracks) {
    player.setVolume(value / 100)
    panel.querySelector('.listen').disabled = !value
  }
  if (!$('compare').dataset.playing) $('compare').querySelector('span').textContent = value ? 'Сравнить по очереди' : 'Без звука'
}
$('gain').oninput = () => setGain(Number($('gain').value))
$('mute').onclick = () => setGain(Number($('gain').value) ? 0 : gain)
document.addEventListener('visibilitychange', () => { if (document.hidden) stop() })

function view(useVolume) {
  const fraction = $('frame').value / 1000
  const zoom = $('zoom').getAttribute('aria-pressed') === 'true'
  volume = useVolume
  $('message').textContent = ''
  try { select(selected, { zoom, fraction }) }
  catch (error) {
    if (!volume) throw error
    console.error(error)
    volume = false
    $('message').textContent = 'Не удалось показать 3D. Проверьте поддержку WebGL 2 в браузере.'
    select(selected, { zoom, fraction })
  }
  $('flat').setAttribute('aria-pressed', String(!volume))
  $('volume').setAttribute('aria-pressed', String(volume))
}
$('flat').onclick = () => view(false)
$('volume').onclick = () => view(true)
$('zoom').onclick = () => {
  stop()
  setFocus($('zoom').getAttribute('aria-pressed') !== 'true')
  draw($('frame').value / 1000)
}
function normalize(text) { return text.trim().toLowerCase().replaceAll('ё', 'е') }
function filter() {
  const query = normalize($('query').value)
  const circle = $('circle').value
  const list = $('list')
  list.replaceChildren()
  visible = []
  function group(label, spells) {
    if (!spells.length) return
    const heading = document.createElement('h3')
    heading.textContent = label
    list.append(heading)
    for (const spell of spells) {
      visible.push(spell.id)
      const button = document.createElement('button')
      button.style.setProperty('--school', schools[spell.school])
      button.textContent = spell.name
      button.title = spell.school
      button.dataset.id = spell.id
      if (spell.id === selected) button.setAttribute('aria-current', 'true')
      button.onclick = () => {
        select(spell.id)
        if (matchMedia('(max-width: 1000px)').matches) window.scrollTo(0, 0)
      }
      list.append(button)
    }
  }
  if (!query && !circle) group('Примеры', examples.map(id => after.entries.get(id).spell))
  group('По алфавиту', catalog.filter(spell => !visible.includes(spell.id) && (!circle || Number(circle) === spell.level)
    && normalize([spell.name, spell.id, spell.englishName].join(' ')).includes(query)))
  if (!visible.length) {
    const empty = document.createElement('p')
    empty.textContent = 'Ничего не найдено. Измените запрос или выберите другой круг.'
    list.append(empty)
  }
  $('count').textContent = visible.length + ' из ' + catalog.length
  $('next').disabled = $('back').disabled = !visible.length
  list.scrollTop = 0
}
function step(delta) {
  const index = visible.indexOf(selected)
  select(visible[index < 0 ? 0 : (index + delta + visible.length) % visible.length])
  if (!matchMedia('(max-width: 1000px)').matches) $('list').querySelector('[aria-current]').scrollIntoView({ block: 'nearest' })
}
$('next').onclick = () => step(1)
$('back').onclick = () => step(-1)
for (let i = 1; i <= 6; i++) $('circle').add(new Option(i + '-й круг', String(i)))
$('circle').onchange = $('query').oninput = filter
filter()
select(examples[0])
