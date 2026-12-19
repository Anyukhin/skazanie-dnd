import './mill-dialog.css'
import { createMillChat } from './mill-ai-client'
import { act, eventFocus, greeting, loadStory, millView, pages, question, road, saveStory, silver, type Action, type Speaker, type Story } from './mill-dialog-story'

const names = { fema: 'Фема, кухарка', jost: 'Йост, плотогон', book: 'Книга ночной смены' }

export function createMillDialog(onClose?: () => void) {
  const panel = document.createElement('dialog')
  panel.id = 'mill-dialog'
  panel.setAttribute('aria-labelledby', 'mill-name')
  panel.innerHTML = `
    <div class="mill-bar"><h2 id="mill-name"></h2><button type="button">Уйти · Esc</button></div>
    <p aria-live="polite" tabindex="-1"></p>
    <div class="mill-options"></div>
    <form>
      <div class="mill-ask"><input maxlength="240" required aria-label="Спросить своими словами" placeholder="Спросить своими словами…" autocomplete="off"><button>Спросить</button></div>
      <div class="mill-mode"><label><input type="checkbox"> GPT-6 Luna · платно</label><small role="status"></small></div>
    </form>
    <div class="mill-bar mill-info"><span></span><button type="button">Сбросить историю демо</button></div>`
  document.body.append(panel)
  const title = panel.querySelector('h2')!
  const line = panel.querySelector('p')!
  const form = panel.querySelector('form')!
  const input = panel.querySelector('input')!
  const toggle = form.querySelector<HTMLInputElement>('[type=checkbox]')!
  const status = form.querySelector('small')!
  const send = form.querySelector('button')!
  const mode = document.querySelector<HTMLMetaElement>('meta[name=mill-ai]')?.content
  const chat = createMillChat()
  const drafts = { fema: '', jost: '' }
  let pending: AbortController | undefined
  toggle.disabled = mode !== 'ready'
  toggle.parentElement!.hidden = !mode
  const preference = 'skazanie.walk.mittlayd.luna.enabled'
  toggle.checked = mode === 'ready'
  try { if (sessionStorage.getItem(preference) === 'off') toggle.checked = false } catch { /* Выбор останется до смены карты. */ }
  const options = panel.querySelector<HTMLDivElement>('.mill-options')!
  const info = panel.querySelector('span')!
  const [leave, , reset] = panel.querySelectorAll('button')
  let story: Story = {}
  let local = true
  try { story = loadStory(window.localStorage) } catch { local = false }
  let target: Speaker | 'book' = 'book'
  let page = 0
  let previous: Action | undefined
  let focus: string | undefined

  function showMode() {
    send.textContent = toggle.checked ? 'Спросить платно' : 'Спросить'
    status.textContent = toggle.checked ? 'Текст и последние реплики уйдут в RouterAI. Сделки только кнопками.'
      : mode === 'missing' ? 'Нет ключа RouterAI. Доступны местные реплики.' : 'Без ИИ · бесплатно'
  }
  function rememberMode() {
    try { sessionStorage.setItem(preference, toggle.checked ? 'on' : 'off') } catch { /* Выбор останется до смены карты. */ }
    showMode()
  }
  toggle.onchange = rememberMode

  function finish() {
    pending?.abort()
    pending = undefined
    options.inert = input.disabled = send.disabled = false
    toggle.disabled = mode !== 'ready'
  }

  function save() {
    try { saveStory(window.localStorage, story) } catch { local = false }
  }
  function show(text: string) {
    title.textContent = target === 'book' ? names.book + ' · ' + (page + 1) + '/' + pages.length : names[target]
    line.textContent = text
    options.replaceChildren()
    form.hidden = target === 'book'
    reset.hidden = false
    info.textContent = [
      silver(story) + ' сер.', story.meal && 'Похлёбка', story.map && 'Карта перевала',
      story.map === 'promise' && 'У моста на рассвете', story.clue && 'Три весла',
      story.knowsRoad && 'Путь известен', !local && 'История не сохраняется',
    ].filter(Boolean).join(' · ')
    line.focus({ preventScroll: true })
    panel.scrollTop = 0
  }

  function choice(label: string, select: () => void) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.onclick = select
    options.append(button)
  }

  function read(index: number) {
    page = index
    if (page === pages.length - 1 && !story.clue) {
      act(story, 'fema', 'read')
      save()
    }
    show(pages[page])
    if (page > 0) choice('← Назад', () => read(page - 1))
    if (page < pages.length - 1) choice('Далее →', () => read(page + 1))
    else choice('Запомнить знак и закрыть', close)
  }

  function talk(action?: Action) {
    if (target === 'book') return
    const before = { ...story }
    const text = action ? act(story, target, action, previous) : greeting(target, story)
    focus = eventFocus(before, story)
    if (!action) previous = target === 'jost' ? story.map : 'meal'
    else if (!['why', 'where', 'unknown'].includes(action)) previous = action
    if (action) save()
    show(text)
    const ask = (label: string, next: Action) => choice(label, () => talk(next))
    if (target === 'jost' && !story.map && action === 'deal') {
      ask('Купить карту за 5 сер.', 'paid')
      if (!story.caught) ask('Обещаю проводить тебя на рассвете', 'promise')
      ask('Обменять похлёбку на карту', 'trade')
      ask('Нет, пока откажусь', 'refuse')
      return
    }
    if (story.map || story.knowsRoad) choice(story.map ? 'Развернуть карту' : 'Вспомнить путь', () => {
      show(road)
      choice('Вернуться к разговору', () => talk())
    })
    else ask('Как пройти через перевал?', 'road')
    if (target === 'jost' && !story.map) {
      ask('Договориться о карте', 'deal')
      if (!story.caught) ask('Попробовать стащить карту', 'steal')
    }
    if (target === 'fema' && !story.meal && story.map !== 'trade') ask('Купить похлёбку за 2 сер.', 'buyMeal')
    if (story.clue && !story.knowsRoad) ask('Что значат три весла в книге?', 'clue')
    ask(target === 'jost' ? 'Кого ты ждёшь?' : 'Давно здесь готовишь?', 'work')
  }
  function start() {
    showMode()
    input.value = target === 'book' ? '' : drafts[target]
    if (target === 'book') read(0)
    else talk()
  }
  function close() {
    if (!panel.open) return
    if (target !== 'book') drafts[target] = input.value
    finish()
    panel.close()
    onClose?.()
  }
  leave.onclick = close
  panel.oncancel = event => { event.preventDefault(); close() }
  panel.onkeydown = event => {
    event.stopPropagation()
    if (target !== 'book' || reset.hidden) return
    if (event.key === 'ArrowRight' && page < pages.length - 1) read(page + 1)
    if (event.key === 'ArrowLeft' && page > 0) read(page - 1)
  }
  form.onsubmit = async event => {
    event.preventDefault()
    const prompt = input.value.trim()
    if (!prompt || pending || target === 'book' || form.hidden || !panel.open) return
    if (!toggle.checked || mode !== 'ready') {
      input.value = ''
      showMode()
      talk(question(prompt))
      return
    }
    // Улику открывает локальное правило по намерению игрока. Ответ модели
    // не меняет ни журнал, ни доступные варианты, даже при ошибке сети.
    if (story.clue && !story.knowsRoad && question(prompt) === 'clue') talk('clue')
    pending = new AbortController()
    const { signal } = pending
    options.inert = input.disabled = send.disabled = toggle.disabled = true
    status.textContent = 'GPT-6 Luna отвечает…'
    try {
      const { text, cost, corrected } = await chat.ask(target, prompt, line.textContent!, millView(target, story, focus), signal)
      if (signal.aborted) return
      input.value = drafts[target] = ''
      focus = undefined
      line.textContent = text
      status.textContent = cost === null ? 'GPT-6 Luna · стоимость не указана' :
        'GPT-6 Luna · ' + cost.toLocaleString('ru-RU', { maximumFractionDigits: 6 }) + ' ₽'
      if (corrected) status.textContent += ' · вместо противоречивого ответа показана местная реплика'
    } catch (error) {
      if (signal.aborted) return
      toggle.checked = false
      rememberMode()
      const reason = error instanceof Error && error.message === '429' ? 'Слишком частые запросы.' : 'Ответ Luna не получен.'
      status.textContent = reason + ' Включён бесплатный режим. Вопрос сохранён в поле.'
      input.value = prompt
    } finally {
      if (!signal.aborted) { finish(); input.focus() }
    }
  }
  reset.onclick = () => {
    if (target !== 'book') drafts[target] = input.value
    finish()
    show('Забыть разговоры и находки в «Жерновах и вёслах»? В кошельке снова будет пять серебряных.')
    reset.hidden = true
    form.hidden = true
    choice('Отмена', start)
    choice('Сбросить историю', () => { story = {}; drafts.fema = drafts.jost = ''; chat.reset(); save(); start() })
  }

  return {
    open(id: string) {
      if (panel.open || (id !== 'fema' && id !== 'jost' && id !== 'book')) return
      target = id
      panel.showModal()
      start()
    },
    close,
    isOpen: () => panel.open,
    dispose() { close(); panel.remove() },
  }
}
