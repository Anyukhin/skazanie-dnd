import { coordinates, illustrated, markdown, openJournal, type Note, type View } from './notes-data'
import './notes.css'

export type { View }
type Ports = {
  capture: () => View
  go: (view: View) => Promise<void>
  snapshot: () => Promise<string>
  pause: (paused: boolean) => void
}

function place(view: View, image: string) {
  const block = document.createElement('div')
  block.className = 'ws-place'
  if (image) {
    const img = new Image()
    img.src = image
    img.alt = 'Вид с места заметки'
    block.append(img)
  }
  const caption = document.createElement('div')
  const name = document.createElement('h3')
  name.textContent = view.name
  caption.append(name, ...coordinates(view).map(line => {
    const p = document.createElement('p')
    p.textContent = line
    return p
  }))
  block.append(caption)
  return block
}

function download(kind: 'json' | 'html', data: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data], { type: kind === 'json' ? 'application/json' : 'text/html;charset=utf-8' }))
  a.download = `astohan-notes-${new Date().toISOString().slice(0, 10)}.${kind}`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}

export function createNotes(ports: Ports) {
  const panel = document.createElement('dialog')
  panel.id = 'ws-notes'
  panel.setAttribute('aria-labelledby', 'ws-title')
  panel.innerHTML = `
    <div class="ws-line">
      <h2 id="ws-title">Заметки</h2>
      <button id="ws-close" class="game-action is-compact">Закрыть <kbd>Esc</kbd></button>
    </div>
    <p id="ws-warning" role="alert"></p>
    <div id="ws-scroll">
      <form>
        <div id="ws-current"></div>
        <textarea id="ws-text" rows="3" placeholder="Что здесь стоит изменить?" aria-label="Замечание" autofocus required></textarea>
        <div class="ws-line">
          <button id="ws-save" class="game-action is-primary" title="Ctrl + Enter">Сохранить</button>
          <button id="ws-cancel" class="game-action is-compact" type="button" hidden>Отменить</button>
        </div>
      </form>
      <div class="ws-line" id="ws-filter">
        <h3 id="ws-count"></h3>
        <input type="search" id="ws-search" placeholder="Поиск" title="Поиск по карте или тексту" aria-label="Поиск по карте или тексту">
      </div>
      <div id="ws-list"></div>
    </div>
    <p id="ws-status" role="status"></p>
    <div id="ws-export">
      <button id="ws-copy" class="game-action is-compact">Копировать всё</button>
      <button id="ws-json" class="game-action is-compact" title="Скачать точные координаты и текст">JSON</button>
      <button id="ws-html" class="game-action is-compact" title="Скачать все заметки со снимками">HTML со снимками</button>
    </div>`
  document.body.append(panel)
  const get = <T extends HTMLElement = HTMLElement>(id: string) => panel.querySelector<T>('#ws-' + id)!
  const input = get<HTMLTextAreaElement>('text')
  const search = get<HTMLInputElement>('search')
  const save = get<HTMLButtonElement>('save')
  const status = get('status')
  const list = get('list')
  const storage = openJournal().catch(() => null)
  let journal: Awaited<typeof storage> | undefined
  let notes: Note[] = []
  let current: View
  let image = ''
  let editing: Note | undefined
  let busy = false
  let session = 0

  function updateSave() {
    save.disabled = busy || input.readOnly || !input.value.trim()
  }

  function editor(note?: Note) {
    status.textContent = ''
    editing = note
    get('current').replaceChildren(place(note?.view ?? current, note?.image ?? image))
    input.value = note?.text ?? ''
    get('cancel').hidden = !note
    save.textContent = note ? 'Сохранить правку' : 'Сохранить'
    get('scroll').scrollTop = 0
    updateSave()
    input.focus({ preventScroll: true })
  }

  function canLeave() {
    return input.value.trim() === (editing?.text ?? '') || confirm('Отменить несохранённые изменения?')
  }

  function close() {
    session++
    panel.close()
    ports.pause(false)
  }

  async function run(action: () => Promise<void>, error: string) {
    if (busy) return
    busy = true
    panel.inert = true
    status.textContent = ''
    try {
      await action()
    } catch {
      status.textContent = error
    } finally {
      busy = false
      panel.inert = false
      updateSave()
      if (panel.open && !panel.contains(document.activeElement)) input.focus({ preventScroll: true })
    }
  }

  function render() {
    const query = search.value.toLowerCase().trim()
    const matches = notes.filter(({ view, text }) => [view.name, view.id, text].some(s => s.toLowerCase().includes(query)))
    get('count').textContent = query ? `Найдено ${matches.length}` : `Все заметки (${notes.length})`
    get('filter').hidden = get('export').hidden = !notes.length
    list.replaceChildren()
    if (!matches.length && notes.length) list.textContent = 'Попробуйте другое название или слово.'
    for (const note of matches) {
      const row = document.createElement('article')
      const body = document.createElement('p')
      body.textContent = note.text
      const actions = document.createElement('div')
      actions.className = 'ws-line'
      function add(name: string, label: string, click: () => void) {
        const button = document.createElement('button')
        button.className = 'ws-' + name
        button.textContent = label
        button.onclick = click
        actions.append(button)
      }
      add('go', 'Вернуться к точке', () => {
        if (canLeave()) void run(async () => {
          await ports.go({ ...note.view })
          close()
        }, 'Не удалось вернуться к точке. Заметка сохранена. Повторите переход.')
      })
      add('edit', 'Изменить', () => {
        if (canLeave()) editor(note)
      })
      add('delete', 'Удалить', () => {
        if (!confirm('Удалить заметку вместе со снимком?')) return
        void run(async () => {
          await journal?.remove(note.key)
          notes = notes.filter(n => n.key !== note.key)
          if (editing === note) editor()
          render()
        }, 'Не удалось удалить заметку. Проверьте доступ к хранилищу браузера.')
      })
      row.append(place(note.view, note.image), body, actions)
      list.append(row)
    }
  }

  panel.querySelector('form')!.onsubmit = event => {
    event.preventDefault()
    if (save.disabled) return
    void run(async () => {
      const note = {
        ...(editing ?? { key: crypto.randomUUID(), created: new Date().toISOString(), view: current, image }),
        text: input.value.trim(),
      }
      await journal?.save(note)
      notes = [note, ...notes.filter(n => n.key !== note.key)]
      search.value = ''
      editor()
      render()
      status.textContent = journal ? 'Сохранено в этом браузере.' : 'Добавлено на время вкладки.'
    }, 'Запись не удалась. Скопируйте текст и проверьте свободное место в браузере.')
  }
  input.oninput = () => { status.textContent = ''; updateSave() }
  search.oninput = render
  get('cancel').onclick = () => editor()
  get('copy').onclick = () => void run(async () => {
    await navigator.clipboard.writeText(markdown(notes))
    status.textContent = 'Все заметки скопированы в Markdown.'
  }, 'Браузер запретил копирование. Скачайте JSON или HTML.')
  get('json').onclick = () => download('json', JSON.stringify(notes.map(({ key, created, text, view }) =>
    ({ key, created, text, view })), null, 2))
  get('html').onclick = () => download('html', illustrated(notes))

  async function open() {
    const token = ++session
    current = { ...ports.capture() }
    ports.pause(true)
    image = ''
    search.value = ''
    list.replaceChildren()
    get('filter').hidden = get('export').hidden = true
    panel.showModal()
    editor()
    status.textContent = 'Открываем заметки…'
    save.disabled = true
    input.readOnly = true
    const [db, shot] = await Promise.all([
      journal === undefined ? storage : journal,
      Promise.resolve().then(() => ports.snapshot()).catch(() => ''),
    ])
    const rows = await db?.all().catch(() => null)
    if (session !== token) return
    journal = rows ? db : null
    if (rows) notes = rows.sort((a, b) => b.created.localeCompare(a.created))
    get('warning').textContent = journal ? '' : 'Хранилище недоступно. Новые записи исчезнут при перезагрузке. Скачайте их до закрытия вкладки.'
    image = shot
    input.readOnly = false
    editor()
    status.textContent = image ? '' : 'Снимок недоступен. Координаты и ракурс сохранятся.'
    render()
  }

  function toggle() {
    if (busy) return
    if (!panel.open) void open()
    else if (canLeave()) close()
  }
  panel.oncancel = event => { event.preventDefault(); toggle() }
  get('close').onclick = toggle
  panel.onkeydown = event => {
    event.stopPropagation()
    if (event.target === input && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      save.click()
    }
  }
  return { toggle, isOpen: () => panel.open }
}
