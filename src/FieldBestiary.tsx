import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, Footprints, Library, Search, X } from 'lucide-react'
import { BookAccessError, bookWriter, readBestiary, visiblePages, type Bestiary, type BestiaryEntry, type BookAction, type PageFilter, type Reader } from './field-bestiary'
import './field-bestiary.css'

type Props = {
  reader: Reader
  library?: boolean
  hint?: string
  trigger?: React.RefObject<HTMLButtonElement | null>
  approach?: { costFeet: number; walk: () => Promise<{ ok: boolean }> }
}

export function BestiaryButton(props: Props) {
  const { reader, library } = props
  // Смена читателя размонтирует и книгу, и все её частные черновики.
  return <ReaderButton key={JSON.stringify([reader.accountId, reader.campaignId, reader.actorId, library])} {...props} />
}

function ReaderButton(props: Props) {
  const [open, setOpen] = useState(false)
  return <>
    <button ref={props.trigger} title={props.hint} className="bestiary-open game-action is-primary is-compact" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {props.library ? <><Library size={17} />Библиотека</> : <><BookOpen size={17} />Открыть бестиарий</>}
    </button>
    {open && createPortal(<FieldBestiary {...props} close={() => setOpen(false)} />, document.body)}
  </>
}

function FieldBestiary({ reader, library = false, approach, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [write] = useState(() => bookWriter(reader))
  const [refresh, setRefresh] = useState(0)
  const [page, setPage] = useState<{ version: number; book: Bestiary }>()
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [personal, setPersonal] = useState(!library)
  const [filter, setFilter] = useState<PageFilter>('all')
  const [selected, setSelected] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [drafts, setDrafts] = useState(new Map<string, string>())
  const { version } = reader
  const book = page?.version === version ? page.book : undefined
  const archive = library ? book?.library : null
  const browsing = Boolean(archive?.accessible && (!personal || !book?.owned))
  const pages = book ? visiblePages(book, browsing, search, book.owned ? filter : 'all') : []
  const entry = pages.find(item => item.id === selected) ?? pages[0]
  const known = Boolean(entry?.encountered || entry?.sources?.length)
  const draft = entry && drafts.get(entry.id)
  const note = draft ?? entry?.note ?? ''

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    // Во время перезагрузки страницы кнопка под фокусом может исчезнуть.
    // Тогда клавиши получает body, а под книгой ещё открыт разговор с NPC.
    const isolate = (event: KeyboardEvent) => {
      if (event.target === document.body && element.matches(':modal')) event.stopPropagation()
    }
    document.addEventListener('keydown', isolate)
    return () => {
      document.removeEventListener('keydown', isolate)
      element.close()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setError('')
    readBestiary(reader, controller.signal).then(result => {
      if (controller.signal.aborted) return
      setPage({ version, book: result })
      if (!result.library?.canBuy) setConfirm(false)
    }).catch(reason => {
      if (!controller.signal.aborted) {
        setPage(undefined)
        setConfirm(false)
        if (reason instanceof BookAccessError) {
          setDrafts(new Map())
          setMessage('')
          setError('Нет доступа к этой книге. Проверьте аккаунт и выбранного героя.')
        } else setError('Не удалось открыть книгу этого героя.')
      }
    })
    return () => controller.abort()
  }, [version, refresh])

  const run = async (action: BookAction | 'walk') => {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      if (action === 'walk') {
        if (!(await approach?.walk())?.ok) setMessage('Путь закрыт. Выберите другую клетку на карте.')
      } else {
        await write(action)
        if (action.action === 'buy') {
          setConfirm(false)
          setMessage('Полевой бестиарий в рюкзаке. Открывайте его через «Вещи».')
        } else if (action.action === 'read') {
          setMessage('Выписка сохранена в полевом бестиарии.')
        } else {
          setDrafts(current => {
            const next = new Map(current)
            next.delete(action.entryId)
            return next
          })
          setMessage(action.note ? 'Заметка сохранена.' : 'Заметка удалена.')
        }
      }
    } catch {
      setMessage('Нет подтверждения. Проверьте обновлённую страницу книги и при необходимости повторите действие.')
    } finally {
      setRefresh(count => count + 1)
      setBusy(false)
    }
  }

  const choosePage = (id: string) => {
    if (busy) return
    setSelected(id)
    setMessage('')
  }

  return <dialog ref={dialog} className="bestiary" aria-labelledby="book-title"
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); close() }}>
    <header className="bestiary-title">
      <BookOpen size={29} strokeWidth={1.5} />
      <div>
        <h2 id="book-title">{library ? archive?.name ?? 'Библиотека' : 'Полевой бестиарий'}</h2>
        <span>{reader.character}{archive?.contact && archive.contact !== 'библиотекарь' && ` · Хранитель — ${archive.contact}`}</span>
      </div>
      <button type="button" onClick={close} aria-label="Закрыть бестиарий"><X size={21} /></button>
    </header>
    {message && <p className="bestiary-message" role="status">{message}</p>}
    {!book ? <div className="bestiary-empty" role="status">
      {error ? <>{error}
        <button type="button" className="game-action" onClick={() => setRefresh(count => count + 1)}>Проверить доступ</button>
      </> : 'Открываем бестиарий…'}
    </div> : <>
      {archive && !book.owned && <div className="bestiary-offer">
        <img alt="" src="/assets/items/starter-2014/reference-book.png" />
        <div><strong>Полевой бестиарий{!archive.canBuy && ` · ${archive.priceCp / 100} зм`}</strong>
          <p>{confirm ? `Списать ${archive.priceCp / 100} зм из кошеля героя «${reader.character}»?` : 'Сохраняет прочитанные статьи, рассказы, встречи и личные заметки. Можно читать в пути.'}</p>
          <p>{archive.hint}</p>
        </div>
        {archive.canBuy && <div className="bestiary-confirm">
          <button type="button" disabled={busy} className="game-action is-primary"
            onClick={() => confirm ? void run({ action: 'buy' }) : setConfirm(true)}>
            {confirm ? 'Заплатить' : 'Купить за'} {archive.priceCp / 100} зм
          </button>
          {confirm && <button className="game-action" type="button" disabled={busy} onClick={() => setConfirm(false)}>Отмена</button>}
        </div>}
      </div>}
      {archive && !archive.accessible && <div className="bestiary-access">
        {book.owned && <p>{archive.hint}</p>}
        {approach && <button type="button" disabled={busy} className="game-action" onClick={() => void run('walk')}>
          <Footprints size={18} />Подойти · {approach.costFeet} фт.
        </button>}
      </div>}
      {pages.length > 0 || search || filter !== 'all' || (archive?.accessible && book.owned) ? <div className="bestiary-spread">
        <nav aria-label="Указатель существ">
          {archive?.accessible && book.owned && <div className="bestiary-tabs">
            {['Моя книга', 'Библиотека'].map((name, i) =>
              <button type="button" key={name} disabled={busy} aria-pressed={browsing === Boolean(i)}
                onClick={() => { setPersonal(!i); setMessage(''); setFilter('all') }}>{name}</button>)}
          </div>}
          <label><Search size={16} /><input type="search" aria-label="Поиск по названию" placeholder="Найти существо" value={search}
            onChange={event => { setSearch(event.target.value); setMessage('') }} /></label>
          {book.owned && <select className="bestiary-filter" aria-label="Отбор записей" value={filter}
            onChange={event => { setFilter(event.target.value as PageFilter); setMessage('') }}>
            <option value="all">Все записи</option>
            <option value="met">Личные встречи</option>
            <option value="sources">Из других источников</option>
            <option value="notes">С заметками</option>
          </select>}
          {pages.length > 0 && <>
            <div className="bestiary-index">{pages.map(item =>
              <button type="button" key={item.id} aria-current={entry.id === item.id || undefined}
                disabled={busy} onClick={() => choosePage(item.id)}>
                <Portrait entry={item} />
                <span>{item.name}<small>{origin(item)}</small></span>
              </button>)}</div>
            <select aria-label="Страница бестиария" value={entry.id}
              disabled={busy} onChange={event => choosePage(event.target.value)}>
              {pages.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </>}
        </nav>
        {entry ? <article key={entry.id} className="bestiary-page">
          <div className="bestiary-creature">
            <Portrait entry={entry} />
            <h3>{entry.name}</h3>
          </div>
          <div className="bestiary-facts">
            <small>{entry.encountered || !entry.sources?.length ? origin(entry) : 'Запись в полевом бестиарии'}</small>
            {entry.habits && <section><h4>Повадки</h4><p>{entry.habits}</p></section>}
            {browsing && book.owned && entry.canRead && <button className="bestiary-read game-action is-primary" type="button" disabled={busy}
              onClick={() => void run({ action: 'read', entryId: entry.id })}><BookOpen size={16} /> Прочесть и записать</button>}
            {book.owned && known && <>
              {entry.sources?.length ? <section>
                <h4>Источники</h4>
                {entry.sources.map(source => <p key={source}>{source}</p>)}
              </section> : null}
              {entry.encountered ? <section><h4>Наблюдения героя</h4>
                <p>Побед — {entry.victories}</p>
                {entry.observations.map((text, i) => <p key={i}>{text}</p>)}
              </section> : <p className="bestiary-aside">Пока без личных встреч и побед.</p>}
              <section className="bestiary-note">
                <label htmlFor="private-note">Личная заметка</label>
                <textarea id="private-note" autoComplete="off" disabled={busy} rows={3}
                  placeholder="Видна только вам" value={note} onChange={event => {
                    const value = Array.from(event.target.value.replace(/\p{Cc}/gu, c => c === '\n' ? c : ' ')).slice(0, 240).join('')
                    setDrafts(current => new Map(current).set(entry.id, value))
                    setMessage('')
                  }} />
                {draft !== undefined && note.trim() !== entry.note && <p className="bestiary-aside">Черновик исчезнет при закрытии книги.</p>}
                <div><small>{Array.from(note).length} / 240</small>
                  <button className="game-action is-primary is-compact" type="button" disabled={busy || note.trim() === entry.note}
                    onClick={() => void run({ action: 'note', entryId: entry.id, note: note.trim() })}>
                    {!note.trim() && entry.note ? 'Удалить заметку' : 'Сохранить заметку'}
                  </button>
                </div>
              </section>
            </>}
            {book.owned && !known && archive && <p className="bestiary-aside">Встречи и победы отмечаются отдельно.</p>}
          </div>
        </article> : <p className="bestiary-empty" role="status">{search || filter !== 'all'
          ? 'Совпадений нет. Измените запрос или отбор записей.'
          : 'Пока записей нет. Сделайте выписку в библиотеке или узнайте о существе у собеседника.'}</p>}
      </div> : book.owned ? <p className="bestiary-empty">Пока записей нет. Прочитайте статью в библиотеке или узнайте о существе у собеседника. В бою книга запомнит тех, кого увидит герой.</p>
        : !archive && <p className="bestiary-empty">Книга недоступна. Проверьте вещи выбранного героя.</p>}
    </>}
  </dialog>
}

function origin(entry: BestiaryEntry) {
  return entry.encountered ? 'Личная встреча' : entry.sources?.join(' · ') || 'В библиотеке'
}

function Portrait({ entry }: { entry: BestiaryEntry }) {
  const image = entry.image && /^\/assets\/enemies\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.png$/i.test(entry.image) ? entry.image : ''
  return image ? <img key={image} alt="" src={image} loading="lazy"
    onError={event => { event.currentTarget.hidden = true }} /> : null
}
