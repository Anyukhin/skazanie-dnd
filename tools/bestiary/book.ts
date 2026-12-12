import { get, esc, number, edition, type Book, type Card, type Skill, type Monster } from './types'
import { ability, stats, sections, raw, line } from './sheet'
import { release, show } from './studio'
import { preview, note, selection, saved, counter } from './notes'

const query = get<HTMLInputElement>('query')
const chapter = get<HTMLSelectElement>('chapter')
const where = get<HTMLSelectElement>('where')
const reveal = get<HTMLInputElement>('reveal')
const list = get('list'), spread = get('spread'), sheet = get('sheet'), index = get('index')
const option = (value: string, label = value) => '<option value="' + esc(value) + '">' + esc(label) + '</option>'
const normal = (text: string) => text.toLowerCase().replaceAll('ё', 'е')
const link = (card: Card, text = card.name) => '<a href="#' + esc(card.id) + '">' + esc(text) + '</a>'
const editionLink = (m: Monster) => '<a href="#' + esc(m.id) + '">' + esc(m.name) + '</a>'
const unique = (values: string[]) => [...new Set(values)]
const variants = (skill: Skill) => unique(skill.variants.map(v => v.monsterId)).length
const badge = (s: string) => '<i>' + esc(s) + '</i>'
const bandits = ['srd-tough-boss', 'srd-bandit-captain', 'srd-bandit']
const chapters = ['Сюжет', 'Торговцы', 'Встречи в кампании', 'Другие существа', 'Классы', 'Формы', 'Призывы']

async function start() {
  const data: Book = await fetch('/book.json').then(r => r.json())
  const thumbs: Record<string, string> = await fetch('/thumbnails.json').then(r => r.json())
  const monsters = new Map(data.monsters.map(m => [m.id, m]))
  const cards = new Map(data.cards.map(c => [c.id, c]))
  const byStat = (id: string) => cards.get(id) ?? data.cards.find(c => c.statIds.includes(id))
  const visible = (card: Card | Monster) => !card.spoiler || reveal.checked
  const sheets = (c: Card) => c.statIds.map(id => monsters.get(id)!).filter(visible)
  const places = (c: Card, m?: Monster) => (m && c.locationsByStatId?.[m.id]) ?? c.locations
  const available = () => data.cards.filter(visible)
  const comparisons = new Map<string, [string,string]>()
  let skills: Skill[] = [], selected: Card = cards.get('chuul')!, current: Monster | undefined
  let page = '', filtered: Card[] = [], skill: Skill | undefined
  let hidden = false, previousSkill = ''
  const updateCounter = () => {
    counter(available())
    get('note').classList.toggle('marked', saved(selected))
    get('note').lastChild!.textContent = saved(selected) ? 'Выбрано' : 'Заметка'
    for (const el of document.querySelectorAll<HTMLElement>('[data-card]')) {
      el.classList.toggle('marked', saved(cards.get(el.dataset.card!)!))
    }
  }

  function filters(reset = false) {
    const old = reset ? '' : chapter.value, place = reset ? '' : where.value
    if (reset) query.value = ''
    const glossary = page === 'skills'
    const all = available()
    skills = data.abilities.map(s => ({ ...s, variants: s.variants.filter(v => visible(monsters.get(v.monsterId)!)) })).filter(s => s.variants.length)
    const groupOptions = chapters.map(g => option(g, (g === 'Сюжет' ? 'Персонажи сюжета' : g) + ' (' + all.filter(c => c.group === g).length + ')')).join('')
    const editionOptions = Object.entries(edition).map(([k, v]) => option(k, v + ' (' + data.monsters.filter(m => visible(m) && m.edition === k).length + ')')).join('')
    chapter.innerHTML = glossary
      ? option('', 'Все умения (' + skills.length + ')') + option('shared', 'Общие умения (' + skills.filter(s => variants(s) > 1).length + ')') +
        option('unique', 'У одного существа') + Object.entries(sections).map(([k,v]) => option(k,v)).join('')
      : option('', 'Вся книга (' + all.length + (reveal.checked ? '' : ' из ' + data.cards.length) + ')') + groupOptions + '<optgroup label="Боевые листы">' + editionOptions + '</optgroup>'
    where.innerHTML = option('', 'Все места и встречи') + unique(all.flatMap(c => c.locations)).sort((a,b) => a.localeCompare(b, 'ru')).map(l => option(l)).join('')
    where.hidden = glossary
    if (old) chapter.value = old
    if (place) where.value = place
    query.placeholder = glossary ? 'Умение или носитель' : 'Имя, номер или умение'
  }
  function matches(c: Card) {
    const group = chapter.value
    if (group && c.group !== group && !sheets(c).some(m => m.edition === group && byStat(m.id) === c)) return false
    const location = where.value
    if (location && !(sheets(c).find(m => m.edition === group) ? places(c, sheets(c).find(m => m.edition === group)) : c.locations).includes(location)) return false
    const text = normal(query.value.trim().replace(/^№\s*/, ''))
    if (/^\d+$/.test(text)) return c.number === Number(text)
    return !text || normal([c.name, c.id, c.role, c.group, ...c.locations, ...c.traits.map(t => t.name + ' ' + t.summary),
      ...sheets(c).flatMap(m => [m.id, m.name, line(m), ...m.abilities.map(a => a.name)])].join(' ')).includes(text)
  }

  function results() {
    const glossary = page === 'skills'
    const term = normal(query.value.trim())
    const matchesSkill = skills.filter(s => {
      const ms = s.variants.map(v => monsters.get(v.monsterId)!)
      if (chapter.value === 'shared' && variants(s) < 2 || chapter.value === 'unique' && variants(s) > 1) return false
      if (Object.hasOwn(sections, chapter.value) && !s.variants.some((v,i) =>
        ms[i].abilities.some(a => a.entryId === v.entryId && a.section === chapter.value))) return false
      return !term || normal([s.name, s.id, ...ms.map(m => m.name)].join(' ')).includes(term)
    })
    filtered = glossary ? [] : available().filter(matches)
    const n = glossary ? matchesSkill.length : filtered.length
    get('found').firstElementChild!.textContent = 'Найдено ' + n
    get('clear').hidden = !(query.value || where.value || chapter.value)
    const empty = '<p class="empty">Ничего не нашлось. Измените запрос или сбросьте фильтры.</p>'
    const href = (c: Card) => sheets(c).find(m => m.edition === chapter.value)?.id ?? c.id
    list.innerHTML = !n ? empty : glossary ? matchesSkill.map(s => '<a href="#ability/' + esc(s.id) + '" aria-current="' + (s === skill) + '"><span>' + esc(s.name) +
      '</span><i>' + variants(s) + '</i></a>').join('') :
      filtered.map(c => '<a data-card="' + esc(c.id) + '" href="#' + esc(href(c)) + '" aria-current="' + (c === selected && !hidden) + '"><i>' +
        String(c.number).padStart(2, '0') + '</i>' + (thumbs[c.id] ? '<img loading="lazy" src="' + thumbs[c.id] + '" alt="">' : '') +
        '<span>' + esc(c.name) + '<small>' + esc(c.group === 'Сюжет' ? 'Персонаж сюжета' : c.group) + '</small></span></a>').join('')
    if (page === 'gallery') {
      spread.innerHTML = '<div class="gallery">' + (filtered.map(c => {
        const image = thumbs[c.id] || c.portrait
        return '<a data-card="' + esc(c.id) + '" href="#' + esc(href(c)) + '">' + badge(number(c)) +
          (image ? '<img loading="lazy" src="' + esc(image) + '" alt="">' : '<svg><use href="#star"/></svg>') +
          '<b>' + esc(c.name) + '</b><small>' + esc(c.group) + '</small></a>'
      }).join('') || empty) + '</div>'
      spread.scrollTop = 0
    }
    updateCounter()
  }

  function readCard() {
    const c = selected, m = current
    const editions = sheets(c)
    const art = c.portrait && (m?.image ?? c.portrait)
    get('name').textContent = c.name
    get('folio').textContent = number(c) + ' · ' + c.group
    const group = bandits.includes(c.id) ? '<div class="trio">' + bandits.map(id => {
      const b = cards.get(id)!
      return b === c ? '<b>' + esc(b.name) + '</b>' : link(b)
    }).join('') + '</div>' : ''
    const intro = m && m.description !== c.role && m.name === c.name
      ? m.description.replace(/^[^.]+\. Приёмы — /u, 'Приёмы — ') : ''
    const traits = c.traits.map(t => '<p><b>' + esc(t.name) + '.</b> ' + esc(t.summary) + '</p>').join('')
    const related = available().filter(row => row !== c && (row.statIds.some(id => c.statIds.includes(id)) ||
      (row.name === c.name && row.group !== 'Призывы') || (row.sourceSpellId && row.sourceSpellId === c.sourceSpellId)))
    const rows = m ? Object.entries(sections).map(([k,v]) => {
      const a = m.abilities.filter(item => item.section === k)
      return a.length ? '<h3>' + v + '</h3>' + a.map(item => ability(item, m, variants(skills.find(s => s.id === item.id)!))).join('') : ''
    }).join('') : ''
    const sheetLinks = editions.map(item => item === m ? '<b>' + edition[item.edition] + '</b>' :
      '<a href="#' + esc(item.id) + '">' + edition[item.edition] + '</a>').join('')
    sheet.innerHTML = group + '<div class="intro">' +
      (art ? '<button id="art" title="Открыть иллюстрацию"><img src="' + esc(art) + '" alt="Иллюстрация — ' + esc(c.name) + '"></button>' : '') +
      '<div class="editions">' + sheetLinks + '</div>' +
      '<h2>' + esc(m ? line(m) : c.name) + '</h2>' +
      (c.role ? '<p class="role">' + esc(c.role) + '</p>' : '') + (intro ? '<p>' + esc(intro) + '</p>' : '') +
      (places(c, m).length ? '<div class="places">' + places(c, m).map(place => '<button data-place="' + esc(place) + '">' + esc(place) + '</button>').join('') + '</div>' : '') +
      '</div>' + (c.group === 'Другие существа' ? '<p class="hint">В таблицах встреч кампании этот облик не указан.</p>' : '') +
      (traits ? '<div class="traits">' + traits + '</div>' : '') +
      (m ? stats(m) + rows + raw('Исходный боевой лист', m.statBlock) : '') +
      (related.length ? '<h3>Связанные образы</h3>' + related.map(r => link(r, number(r) + ' ' + r.name)).join(' · ') : '') +
      '<div class="foot"><span id="model-info"></span><p>Поза показывает движение модели. Наличие позы не гарантирует доступность приёма в игре.</p></div>'
    if (art) get('art').onclick = () => preview(c, art)
    sheet.scrollTop = 0
    void show(c)
  }

  function readSkill(s: Skill) {
    const names = new Map<string,string>()
    const items = s.variants.map(v => {
      const m = monsters.get(v.monsterId)!
      const a = m.abilities.find(item => item.entryId === v.entryId)!
      names.set(m.id, m.name + ' · ' + edition[m.edition])
      const thumb = thumbs[byStat(m.id)!.id]
      return '<section><div class="carrier">' + (thumb ? '<img src="' + esc(thumb) + '" alt="">' : '') + editionLink(m) +
        badge(edition[m.edition]) + '</div>' + ability(a, m, undefined, s.summary) + '</section>'
    })
    const options = option('', 'Любой носитель') + [...names].sort((a,b) => a[1].localeCompare(b[1], 'ru')).map(([id,name]) => option(id,name)).join('')
    const compare = names.size > 2 ? '<div class="compare"><b>Сравнить</b><select id="first" aria-label="Первый носитель">' + options +
      '</select><select id="second" aria-label="Второй носитель">' + options + '</select><button id="everyone">Все</button></div>' : ''
    spread.innerHTML = '<div class="glossary"><h2>' + esc(s.name) + '</h2><p>' + esc(s.summary) + '</p>' +
      '<p class="hint">Боевых листов — ' + variants(s) + '. Нажмите на имя, чтобы открыть модель и все умения.</p>' +
      compare + '<div class="variants">' + items.join('') + '</div></div>'
    if (compare) {
      const first = get<HTMLSelectElement>('first'), second = get<HTMLSelectElement>('second')
      const rows = spread.querySelectorAll<HTMLElement>('.variants section')
      function select() {
        comparisons.set(s.id, [first.value, second.value])
        const ids = [first.value, second.value].filter(Boolean)
        rows.forEach((row,i) => {
          const position = ids.indexOf(s.variants[i].monsterId)
          row.hidden = !!ids.length && position < 0
          row.style.order = String(Math.max(0, position))
        })
      }
      const previous = comparisons.get(s.id)
      if (previous) { first.value = previous[0]; second.value = previous[1]; select() }
      first.onchange = second.onchange = select
      get('everyone').onclick = () => { first.value = second.value = ''; select() }
    }
  }

  function route() {
    const hash = location.hash.slice(1) || 'chuul'
    const old = page
    page = hash === 'gallery' ? 'gallery' : hash === 'ability' || hash.startsWith('ability/') ? 'skills' : 'browse'
    filters((old === 'skills') !== (page === 'skills'))
    hidden = false
    for (const id of ['gallery', 'skills', 'browse']) get(id).setAttribute('aria-current', String(page === id))
    index.classList.remove('open')
    if (page === 'skills') {
      skill = skills.find(s => s.id === (hash.split('/')[1] || previousSkill || 'multiattack'))
      previousSkill = skill?.id ?? ''
      hidden = !skill
      if (skill) readSkill(skill)
    } else if (page === 'browse') {
      const card = byStat(hash) ?? data.cards.find(c => c.number === Number(hash))
      hidden = !card || !visible(card)
      if (!hidden && card) {
        selected = card
        const options = sheets(selected)
        current = options.find(m => m.id === hash) ?? options.find(m => m.edition === chapter.value) ??
          options.find(m => where.value && places(selected, m).includes(where.value)) ?? options[0]
        if (!matches(selected)) filters(true)
        readCard()
      }
    }
    const display = page === 'browse' && !hidden
    get('studio').hidden = sheet.hidden = !display
    spread.hidden = display
    if (!display) {
      release()
      sheet.replaceChildren()
      get('name').textContent = ''
      get('folio').textContent = ''
    } else spread.replaceChildren()
    if (hidden) spread.innerHTML = '<p class="empty">Страница скрыта или не найдена. Проверьте адрес или включите спойлеры.</p>'
    const bookmark = selected.statIds.length > 1 && current ? current.id : selected.id
    get<HTMLAnchorElement>('browse').href = '#' + (visible(selected) ? bookmark : 'chuul')
    get<HTMLAnchorElement>('skills').href = '#ability/' + (skills.some(s => s.id === previousSkill) ? previousSkill : 'multiattack')
    results()
    const active = list.querySelector<HTMLElement>('[aria-current=true]')
    if (active) list.scrollTop = active.offsetTop - list.clientHeight / 2 + active.offsetHeight / 2
    spread.scrollTop = 0
    window.scrollTo(0, 0)
    document.title = (display ? selected.name : page === 'skills' && skill ? skill.name : 'Сказание') + ' · Бестиарий'
  }

  function step(direction: number) {
    const rows = filtered.length ? filtered : available()
    const i = rows.indexOf(selected)
    location.hash = rows[(i < 0 ? 0 : (i + direction + rows.length) % rows.length)].id
  }
  get('prev').onclick = () => step(-1)
  get('forward').onclick = () => step(1)
  get('note').onclick = () => note(selected, updateCounter)
  get('saved').onclick = () => selection(available())
  get('menu').onclick = () => { index.classList.add('open'); query.focus() }
  get('close').onclick = () => index.classList.remove('open')
  get('clear').onclick = () => { filters(true); results() }
  query.oninput = results
  where.onchange = results
  chapter.onchange = results
  reveal.onchange = route
  document.addEventListener('click', e => {
    const target = e.target as Element
    if (target.closest('a')) index.classList.remove('open')
    if (target.closest('a')?.hash === location.hash) route()
    const place = target.closest<HTMLElement>('[data-place]')?.dataset.place
    if (place) {
      filters(true)
      where.value = place
      results()
      if (matchMedia('(max-width: 980px)').matches) index.classList.add('open')
    }
  })
  document.addEventListener('keydown', e => {
    if (get<HTMLDialogElement>('modal').open) return
    if (e.key === 'Escape') index.classList.remove('open')
    if (e.key === 'Enter' && e.target === query) list.querySelector('a')?.click()
    if (['INPUT','SELECT','TEXTAREA'].includes((e.target as Element).tagName) || page !== 'browse' || hidden) return
    const id = ({ ArrowLeft: 'left', ArrowRight: 'right', PageDown: 'forward', PageUp: 'prev' } as Record<string, string>)[e.key]
    if (id) { e.preventDefault(); get(id).click() }
  })
  window.addEventListener('hashchange', route)
  route()
}

start().catch(error => {
  get('message').textContent = 'Не удалось прочитать книгу. Проверьте сборку и перезапустите просмотрщик.'
  console.error(error)
})
