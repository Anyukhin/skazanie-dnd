import { useEffect, useMemo, useRef, useState } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import type { InventoryItem, Player } from './types'
import { moveStack, pouchKey, reconcilePouches, type Pouch } from './inventory-pouches'
import './inventory-pouches.css'

function read(key: string) {
  try { return key ? JSON.parse(localStorage.getItem(key) ?? '[]') as unknown : [] }
  catch { return [] }
}

export function usePouches(user: string, campaign: string, hero?: Player) {
  const key = hero ? pouchKey(user, campaign, hero.id) : ''
  const [stored, setStored] = useState(() => ({ key, data: read(key) }))
  const [temporary, setTemporary] = useState(false)
  if (stored.key !== key) setStored({ key, data: read(key) })
  const inventory = hero?.inventory
  const bags = useMemo(() => reconcilePouches(stored.data, inventory ?? []), [stored, inventory])
  useEffect(() => {
    if (!key) return
    const refresh = (event: StorageEvent) => {
      if (!event.key || event.key === key) setStored({ key, data: read(key) })
    }
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [key])
  function save(next: Pouch[]) {
    setStored({ key, data: next })
    try {
      localStorage.setItem(key, JSON.stringify(next))
      setTemporary(false)
    } catch { setTemporary(true) }
  }
  useEffect(() => {
    if (key && stored.key === key && inventory && JSON.stringify(stored.data) !== JSON.stringify(bags)) save(bags)
  }, [key, stored, inventory, bags])
  return key ? { key, bags, temporary, save } : null
}

type Organizer = NonNullable<ReturnType<typeof usePouches>>

export function PouchBar({ organizer, active, selected, drag, open, endDrag }: {
  organizer: Organizer; active?: Pouch; selected: InventoryItem | null; drag: InventoryItem | null
  open: (id: string) => void; endDrag: () => void
}) {
  const { bags, save, temporary } = organizer
  const [mode, edit] = useState<'new' | 'rename' | 'delete' | null>(null)
  const [name, setName] = useState('')
  const [hover, setHover] = useState<string | null>(null)
  const nav = useRef<HTMLElement>(null)
  const close = () => {
    edit(null)
    requestAnimationFrame(() => nav.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus())
  }
  const current = bags.find(bag => bag.items.includes(selected?.id ?? ''))
  const targets = [{ id: '', name: 'Вся сумка', items: [] }, ...bags]
  return <div className="inv-pouches">
    <nav ref={nav} aria-label="Личные мешочки">
      {targets.map(bag => <button type="button" key={bag.id} aria-pressed={(active?.id ?? '') === bag.id}
        title={bag.id ? bag.name : 'Перетащите сюда вещь, чтобы вынуть из мешочка'}
        className={drag && hover === bag.id ? 'is-over' : ''}
        onDragOver={event => { if (drag) { event.preventDefault(); setHover(bag.id) } }}
        onDragLeave={() => setHover(null)}
        onDrop={event => {
          if (!drag) return
          event.preventDefault()
          save(moveStack(bags, drag.id, bag.id))
          setHover(null)
          endDrag()
        }}
        onClick={() => { edit(null); open(bag.id) }}>
        {bag.id && <img src="/assets/items/item-srd-5-2-1-component-pouch.png" alt="" draggable={false}/>}
        <span>{bag.name}</span>{bag.id && <b>{bag.items.length}</b>}
      </button>)}
      <button type="button" onClick={() => { edit('new'); setName('') }}>+ Мешочек</button>
    </nav>
    {mode === 'delete' && active ? <div>
      <span>Удалить «{active.name}»? Все вещи останутся в сумке.</span>
      <button type="button" onClick={() => { save(bags.filter(b => b.id !== active.id)); open(''); close() }}>Удалить</button>
      <button type="button" onClick={close}>Отмена</button>
    </div> : mode === 'new' || (mode === 'rename' && active) ? <form onSubmit={event => {
      event.preventDefault()
      if (!name.trim()) return
      if (mode === 'new') save([...bags, { id: globalThis.crypto?.randomUUID?.() ?? String(Date.now()), name: name.trim(), items: [] }])
      else save(bags.map(bag => bag.id === active?.id ? { ...bag, name: name.trim() } : bag))
      close()
    }}>
      <input autoFocus aria-label="Подпись мешочка" placeholder="Например, свитки" maxLength={40} value={name}
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close() } }}
        onChange={event => setName(event.target.value)} />
      <button disabled={!name.trim()}>{mode === 'new' ? 'Создать' : 'Сохранить'}</button>
      <button type="button" onClick={close}>Отмена</button>
    </form> : bags.length > 0 && <div>
      {selected && <label><span>{selected.name}</span>
        <select aria-label="Переместить стопку" value={current?.id ?? ''}
          onChange={event => save(moveStack(bags, selected.id, event.target.value))}>
          <option value="">{current ? 'Вынуть в сумку' : 'В мешочек…'}</option>
          {bags.map(bag => <option key={bag.id} value={bag.id}>{bag.name}</option>)}
        </select></label>}
      {active && <>
        <button type="button" aria-label="Переименовать мешочек" onClick={() => { setName(active.name); edit('rename') }}><Pencil size={15}/></button>
        <button type="button" aria-label="Удалить мешочек" onClick={() => edit('delete')}><Trash2 size={15}/></button>
      </>}
    </div>}
    {temporary && <span role="alert">Браузер не сохранил мешочки. Они доступны до перезагрузки.</span>}
  </div>
}
