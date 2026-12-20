import { useLayoutEffect, useRef, useState } from 'react'
import { Backpack, Check, Minus, Plus, PackageOpen, X } from 'lucide-react'
import type { LootItemCard, Player, WorldChestCard } from './types'
import type { CommandOutcome } from './useGameSession'
import { lootPickedWeight, lootWeightForecast, LOOT_ITEM_TYPE_LABELS } from './loot-panel-rules.mjs'
import { itemImageFor } from './item-images'
import { LootItemButton } from './LootItemButton'
import { useSaleMarks } from './SaleMarksProvider'
import './world-chest.css'

type Line = { item_instance_id: string; quantity: number }
export type TakeChest = (containerId: string, lines: Line[]) => Promise<CommandOutcome>
const amount = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 })

export function WorldChest({ chest, player, onClose, onTake }: {
  chest: WorldChestCard
  player: Player
  onClose: () => void
  onTake: TakeChest
}) {
  const sale = useSaleMarks()
  const panel = useRef<HTMLDialogElement>(null)
  const pending = useRef(false)
  const [choices, setChoices] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error,setError] = useState('')
  const items = chest.items ?? []
  const all = items.map(item => ({ item, quantity: item.quantity }))
  const picks = all.map(({ item, quantity }) => ({
    item, quantity: Math.min(quantity, choices[item.item_instance_id] ?? 0),
  }))
  const selected = picks.filter(line => line.quantity > 0)
  const weight = lootPickedWeight(selected)
  const forecast = lootWeightForecast(player, weight)
  const whole = lootWeightForecast(player, lootPickedWeight(all))
  useLayoutEffect(() => {
    const node = panel.current!
    node.showModal()
    return () => node.close()
  }, [])
  function select(item: LootItemCard, value:number) {
    if (pending.current) return
    const n = Math.min(item.quantity, Math.max(0, value))
    setChoices(old => ({ ...old, [item.item_instance_id]: n }))
    setError(''); setNotice('')
  }
  async function take(lines: typeof all, forSale = false) {
    if (pending.current || !lines.length) return
    if (lootWeightForecast(player,lootPickedWeight(lines)).overloaded) {
      setError('Недостаточно места в рюкзаке.')
      return
    }
    pending.current = true
    setBusy(true); setNotice(''); setError('')
    try {
      const result = await onTake(chest.id, lines.map(({item,quantity}) => ({item_instance_id:item.item_instance_id,quantity})))
      if (!result.ok) {
        setError(result.error)
        return
      }
      if (forSale) sale?.picked(result.lootInventory, lines)
      setChoices(old=>{
        const next={...old}
        for (const {item} of lines) delete next[item.item_instance_id]
        return next
      })
      setNotice('В рюкзаке · ' + lines.map(({item,quantity}) => item.name + (quantity>1?' × '+quantity:'')).join(', '))
    } catch {
      setError('Ответ не пришёл. Проверьте содержимое сундука перед повтором.')
    } finally { pending.current=false; setBusy(false) }
  }
  return <dialog ref={panel} data-world-chest={chest.id} role="dialog" className="world-chest"
      aria-labelledby="chest-name" aria-busy={busy}
      onCancel={event=>{event.preventDefault();if(!pending.current)onClose()}}>
    <header>
      <PackageOpen aria-hidden size={27}/>
      <h2 id="chest-name">{chest.name}</h2>
      <button type="button" className="world-chest-close" disabled={busy} onClick={onClose} aria-label="Закрыть сундук" title="Закрыть · Esc"><X size={20}/></button>
    </header>
    {items.length > 0 ? <ul>
      {picks.map(({ item,quantity }) => {
        const image = itemImageFor(item)
        return <li key={item.item_instance_id} data-chest-item={item.item_instance_id} data-quantity={item.quantity} data-picked={quantity > 0}>
          <LootItemButton disabled={busy} className="world-chest-select" aria-description={item.rarity} title={[item.rarity, item.description].filter(Boolean).join(' · ')}
            available={item.quantity} quantity={quantity} select={n=>select(item,n)}
            takeOne={()=>void take([{item,quantity:1}])}>
            <span className="world-chest-icon item-rarity-art" data-rarity={item.rarity}>{image ? <img src={image} alt="" /> : <Backpack size={23}/>}
              {quantity>0 && <Check size={17} aria-label="Выбрано"/>}</span>
            <span><b>{item.name}{item.quantity > 1 && ' × '+item.quantity}</b>
              <small>{LOOT_ITEM_TYPE_LABELS[item.type ?? 'other'] ?? 'Предмет'} · {amount(item.weight)} фнт{item.quantity>1?' за шт.':''}</small></span>
          </LootItemButton>
          <div className="world-chest-count" role="group" aria-label={item.name}>
            <button type="button" disabled={busy || !quantity} aria-label="Уменьшить" onClick={()=>select(item,quantity-1)}><Minus size={15}/></button>
            <output aria-label="Выбрано">{quantity}</output>
            <button type="button" disabled={busy || quantity===item.quantity} aria-label="Увеличить" onClick={()=>select(item,quantity+1)}><Plus size={15}/></button>
          </div>
        </li>
      })}
    </ul> : <p className="world-chest-empty">В сундуке ничего не осталось.</p>}
    <footer>
      <div className="world-chest-load"><Backpack size={17}/><b>{player.character}</b>
        {forecast.known ? <span>{amount(forecast.carried)}{weight>0?' → '+amount(forecast.after):''} / {amount(forecast.capacity)} фнт</span>
        : weight>0 ? <span>+{amount(weight)} фнт</span> : null}
      </div>
      {items.length>0 && !error && !notice && !whole.overloaded && <small className="world-chest-quick">Двойной щелчок по вещи — забрать одну</small>}
      {(error || notice || whole.overloaded) && <p role={error?'alert':'status'}>{error || notice || (forecast.overloaded?'Уменьшите количество. Столько не унести.':'Всё не поместится. Возьмите часть.')}</p>}
      {items.length>0 ? <div className="world-chest-actions">
        <button type="button" className="game-action" disabled={busy||!selected.length||forecast.overloaded} onClick={()=>void take(selected)}>Забрать выбранное</button>
        {sale && <button type="button" className="game-action" disabled={busy||!selected.length||forecast.overloaded}
          title="Отметить подходящие вещи в своей сумке" onClick={()=>void take(selected,true)}>Взять на продажу</button>}
        <button type="button" className="game-action is-primary" disabled={busy||whole.overloaded} onClick={()=>void take(all)}>Забрать всё</button>
      </div> : <button type="button" className="game-action" onClick={onClose} disabled={busy}>Вернуться к герою</button>}
    </footer>
  </dialog>
}
