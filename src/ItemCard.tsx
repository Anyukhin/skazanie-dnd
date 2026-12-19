import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Coins, Dices, Feather, HeartPulse, Shield, Sword, Weight } from 'lucide-react'
import { DND_CLASS_OPTIONS } from './combat-actions'
import { itemCardText } from './item-card-text'
import { starterItemPresentationFor } from './item-images'
import { itemCardStats } from './item-stats'
import { RibbonGlyph, RibbonItemArt } from './RibbonGlyph'
import type { InventoryItem, Player } from './types'
import './item-card.css'

const types: Record<InventoryItem['type'], string> = {
  weapon: 'Оружие', armor: 'Доспех', consumable: 'Расходник', tool: 'Инструмент',
  quest: 'Задание', treasure: 'Сокровище', document: 'Документ', other: 'Прочее',
}

type CardProps = { item: InventoryItem; player?: Player; mark?: ReactNode }

export function ItemCard({ item, player, mark }: CardProps) {
  const { primary, traits, effects, spells, status, weight, price } = itemCardStats(item, player)
  const { description, properties, focus } = itemCardText(item, starterItemPresentationFor(item)?.description, DND_CLASS_OPTIONS)
  const MainIcon = primary?.kind === 'armor' ? Shield : primary?.kind === 'healing' ? HeartPulse : Sword
  const lines = new Set([...effects.map(effect => effect.value), ...traits, ...status])
  const extra = [properties, focus].filter(line => line && !lines.has(line))
  const flavor = description !== 'Описание не указано.' && !lines.has(description) && description
  return <div className="item-card item-rarity" data-rarity={item.rarity}>
    <div className="item-card-head">
      <div className="item-card-picture"><RibbonItemArt item={item} />{mark}</div>
      <h3 className="item-card-name">{item.name}</h3>
      <div className="item-card-kind">{item.rarity && <span>{item.rarity} · </span>}{types[item.type]}</div>
      {primary && <div className="item-card-main" data-kind={primary.kind}>
        <MainIcon size={24} aria-hidden /><strong>{primary.value}</strong> {primary.label}
      </div>}
      {primary && (primary.formula || primary.detail) && <div className="item-card-roll">
        {primary.formula && <><Dices size={17} aria-hidden />{primary.formula}</>} {primary.detail}
      </div>}
    </div>
    {!!(effects.length || spells.length || extra.length) && <div className="item-card-rules">
      {effects.map(({ label, value }, i) => <div key={i}><b>{label}</b> {value}</div>)}
      {extra.map(line => <div key={line}>{line}</div>)}
      {spells.map(spell => <div className="item-card-spell" key={spell.id}>
        <RibbonGlyph kind="spell" id={spell.id} hint={spell.name} size={38} />
        <div><b>{spell.name}</b>{spell.rank && <small>{spell.rank}</small>}{spell.detail && <div>{spell.detail}</div>}</div>
      </div>)}
    </div>}
    {!!status.length && <div className="item-card-status">{status.map(line => <div key={line}>{line}</div>)}</div>}
    {flavor && <div className="item-card-story"><Feather size={15} aria-hidden />{flavor}</div>}
    {!!traits.length && <div className="item-card-traits">{traits.join(' · ')}</div>}
    {(weight || price) && <div className="item-card-foot">
      {item.quantity > 1 && <small>За штуку</small>}
      {weight && <span><Weight size={15} aria-hidden />{weight}</span>}
      {price && <span><Coins size={16} aria-hidden />{price}</span>}
    </div>}
  </div>
}

type Target = { anchor: HTMLElement; item: InventoryItem }

export function useItemTooltip(player?: Player) {
  const id = useId()
  const [target, setTarget] = useState<Target>()
  const panel = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const cancel = () => window.clearTimeout(timer.current)
  const close = () => { cancel(); setTarget(undefined) }
  const leave = () => { cancel(); timer.current = window.setTimeout(close, 130) }
  useEffect(() => close, [player?.id])

  useLayoutEffect(() => {
    const node = panel.current
    if (!target || !node) return
    const { anchor } = target
    const place = () => {
      if (!anchor.isConnected) return close()
      const box = anchor.getBoundingClientRect()
      const right = box.right + 8
      const limit = document.documentElement.clientWidth - node.offsetWidth - 10
      const left = right <= limit ? right : box.left - node.offsetWidth - 8
      node.style.left = Math.max(10, Math.min(left, limit)) + 'px'
      node.style.top = Math.max(10, Math.min(box.top, window.innerHeight - node.offsetHeight - 10)) + 'px'
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      } else if (event.key === 'Enter' || event.key === ' ') close()
      else if (event.key === 'PageDown' || event.key === 'PageUp') {
        event.preventDefault()
        node.scrollBy(0, node.clientHeight * (event.key === 'PageDown' ? 1 : -1))
      }
    }
    const scroll = (event: Event) => { if (event.target !== node) close() }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(node)
    observer.observe(anchor)
    window.addEventListener('keydown', key, true)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', place)
    }
  }, [target])

  const bind = (item: InventoryItem) => ({
    'aria-describedby': target?.item === item ? id : undefined,
    onPointerEnter(event: PointerEvent<HTMLElement>) {
      if (event.pointerType === 'touch' || event.buttons) return
      const anchor = event.currentTarget
      cancel()
      timer.current = window.setTimeout(() => {
        if (anchor.isConnected) setTarget({ anchor, item })
      }, 240)
    },
    onPointerLeave: leave,
    onPointerDown: close,
    onFocus(event: FocusEvent<HTMLElement>) {
      if (event.currentTarget.matches(':focus-visible')) {
        cancel()
        setTarget({ anchor: event.currentTarget, item })
      }
    },
    onBlur: close,
  })
  const tooltip = target && createPortal(
    <div ref={panel} className="item-card-tooltip" role="tooltip" id={id} onPointerEnter={cancel} onPointerLeave={leave}>
      <ItemCard item={target.item} player={player} />
    </div>, target.anchor.closest('dialog[open]') ?? document.body,
  )
  return { bind, tooltip, close }
}
