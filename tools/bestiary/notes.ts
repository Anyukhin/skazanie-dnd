import { get, esc, number, type Card } from './types'

const dialog = get<HTMLDialogElement>('modal')
const content = get('content')
const key = 'skazanie-bestiary-1'
let notes: Record<string, string> = {}
let persistent = true
try {
  const saved = JSON.parse(localStorage.getItem(key) ?? '{}')
  if (saved && typeof saved === 'object') notes = saved
} catch { persistent = false }

export function saved(card: Card) { return Object.hasOwn(notes, card.id) }
export function counter(visible: Card[]) {
  get('counter').textContent = String(visible.filter(saved).length)
}

function open(html: string) {
  content.innerHTML = html
  dialog.showModal()
  dialog.scrollTop = 0
}

export function preview(card: Card, url: string) {
  open('<img id="portrait" src="' + esc(url) + '" alt="' + esc(card.name) + '"><h2>' + esc(card.name) + '</h2>')
}

export function note(card: Card, refresh: () => void) {
  open('<h2>' + number(card) + ' · ' + esc(card.name) + '</h2><label for="draft">Замечание к модели или листу</label>' +
    '<textarea id="draft" rows="5" placeholder="Напишите, что стоит изменить…">' + esc(notes[card.id]) +
    '</textarea><p id="feedback" aria-live="polite"></p><button class="solid" id="mark"></button>')
  const field = get<HTMLTextAreaElement>('draft')
  const mark = get('mark')
  function status() {
    mark.textContent = saved(card) ? 'Убрать из выбора и удалить заметку' : 'Выбрать для доработки'
    get('feedback').textContent = !persistent ? 'Память браузера недоступна. Скопируйте выбор до закрытия страницы.'
      : saved(card) ? 'Сохранено в этом браузере.' : 'При вводе заметки карточка попадёт в «Мой выбор».'
  }
  function save() {
    try { localStorage.setItem(key, JSON.stringify(notes)) } catch { persistent = false }
    status()
    refresh()
  }
  status()
  field.oninput = () => { notes[card.id] = field.value; save() }
  mark.onclick = () => {
    if (saved(card)) {
      if (field.value && !confirm('Удалить заметку и убрать карточку из выбора?')) return
      delete notes[card.id]
      field.value = ''
    } else notes[card.id] = field.value
    save()
  }
  field.focus()
}

export function selection(visible: Card[]) {
  const list = visible.filter(saved)
  const text = list.map(c => number(c) + ' ' + c.name + (notes[c.id] ? ' — ' + notes[c.id] : '')).join('\n')
  open('<h2>Мой выбор</h2>' + (list.length ? list.map(c => '<p><a href="#' + esc(c.id) + '">' + number(c) + ' ' + esc(c.name) +
    '</a> ' + esc(notes[c.id]) + '</p>').join('') + '<button id="copy" class="solid">Скопировать список</button> <a id="download" download="Сказание — замечания.txt">Скачать .txt</a><p id="feedback" role="status"></p>'
    : '<p>На странице персонажа нажмите «Заметка», чтобы выбрать его или записать пожелание.</p>') +
    (Object.keys(notes).length > list.length ? '<p>Заметки к скрытым сюжетным карточкам доступны при включённых спойлерах.</p>' : ''))
  if (!list.length) return
  get<HTMLAnchorElement>('download').href = 'data:text/plain;charset=utf-8,' + encodeURIComponent(text)
  get('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(text)
      get('feedback').textContent = 'Список скопирован.'
    } catch {
      get('feedback').innerHTML = 'Выделите и скопируйте список вручную.<textarea readonly>' + esc(text) + '</textarea>'
    }
  }
}

get('dismiss').onclick = () => dialog.close()
dialog.onclick = e => {
  if (e.target === dialog || (e.target as Element).closest('a[href^="#"]')) dialog.close()
}
