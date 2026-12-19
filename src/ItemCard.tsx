import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowRight, BadgeCheck, CircleAlert, Coins, Crosshair, Dices, Feather, HeartPulse, Hourglass, RotateCcw, Shield, Sparkles, Sword, Swords, Timer, WandSparkles, Weight, ZoomIn, ZoomOut } from 'lucide-react'
import { DND_CLASS_OPTIONS } from './combat-actions'
import { itemCardText } from './item-card-text'
import { starterItemPresentationFor } from './item-images'
import { itemCardStats } from './item-stats'
import { RibbonGlyph, RibbonItemArt } from './RibbonGlyph'
import type { InventoryItem, Player } from './types'
import { itemVisualForCatalogId } from '../server/equipment-visuals.mjs'
import './item-card.css'

const types: Record<InventoryItem['type'], string> = {
  weapon: 'Оружие', armor: 'Доспех', consumable: 'Расходник', tool: 'Инструмент',
  quest: 'Задание', treasure: 'Сокровище', document: 'Документ', other: 'Прочее',
}

// Старые записи каталога могут описывать цену действия из другой редакции.
export function displayItemText(item: InventoryItem) {
  const text = itemCardText(item, starterItemPresentationFor(item)?.description, DND_CLASS_OPTIONS)
  const correct = (line: string) => item.capabilities?.use?.action_type === 'action'
    ? line.replace(/Бонусным действием вы выпиваете флакон\./gu, 'Выпейте содержимое флакона.').replace(/расход бонусного действия и одной порции/gu, 'расход действия и одной порции') : line
  return {
    ...text, description: correct(text.description),
    catalogDescription: text.catalogDescription && correct(text.catalogDescription),
    properties: text.properties && correct(text.properties),
    limitation: item.capabilities?.limitation && correct(item.capabilities.limitation),
  }
}

function RuleLine({ label, value }: { label: string; value: string }) {
  const Icon = /Атака|Метание|Боеприпас|Выстрел/u.test(label) ? Crosshair
    : /Защита|Иммунитет|Сопротивление|Спасброски/u.test(label) ? Shield
    : /попадании|руками|оружия/u.test(label) ? Swords
    : /восстановление|рассвете/iu.test(label) ? RotateCcw : Sparkles
  return <div className="item-card-rule"><Icon size={19} aria-hidden /><div><b>{label}</b> {value}</div></div>
}

type CardProps = { item: InventoryItem; player?: Player; mark?: ReactNode }

export function ItemCard({ item, player, mark }: CardProps) {
  const { primary, traits, effects, spells, status, weight, price, subtype, action, duration } = itemCardStats(item, player)
  const { description, properties, focus } = displayItemText(item)
  const MainIcon = primary?.kind === 'armor' ? Shield : primary?.kind === 'healing' ? HeartPulse : Sword
  const normalize = (line: string) => line.toLowerCase().replace(/[.\s·,;:]+/gu, ' ').trim()
  const lines = new Set([...effects.flatMap(({ label, value }) => [value, label + ' ' + value]), ...traits, ...status,
    traits.join(' '), action ?? '', duration ?? '', primary?.formula ?? ''].map(normalize))
  const extra = [properties, focus].filter(line => line && !lines.has(normalize(line)))
  const story = duration && item.capabilities?.use?.kind === 'antitoxin' && effects.some(effect => effect.label === 'Преимущество')
    ? description.replace(/^(?:Бонусным действием вы выпиваете флакон|Выпейте содержимое флакона)\. В течение часа вы совершаете с преимуществом спасброски для избежания или прекращения состояния «Отравленный»\.\s*/u, '')
    : description
  const flavor = story !== 'Описание не указано.' && !lines.has(normalize(story)) && story
  return <div className="item-card item-rarity" data-rarity={item.rarity}>
    <div className="item-card-head">
      <div className="item-card-picture"><RibbonItemArt item={item} />{mark}</div>
      <h3 className="item-card-name">{item.name}</h3>
      <div className="item-card-kind">{item.rarity && <span>{item.rarity} · </span>}{subtype || types[item.type]}</div>
      {primary && <div className="item-card-main" data-kind={primary.kind}>
        <MainIcon size={27} aria-hidden /><strong>{primary.value}</strong> <span>{primary.label}</span>
      </div>}
      {primary && (primary.formula || primary.detail) && <div className="item-card-roll">
        {primary.formula && <><Dices size={17} aria-hidden />{primary.formula}</>} {primary.detail}
      </div>}
    </div>
    {!!(effects.length || spells.length || extra.length || duration) && <div className="item-card-rules">
      {effects.map(({ label, value }, i) => <RuleLine key={i} label={label} value={value} />)}
      {extra.map(line => line && <RuleLine key={line} label={line === focus ? '' : 'Свойства'} value={line} />)}
      {duration && <div className="item-card-rule"><Hourglass size={19} aria-hidden /><div><b>Длительность</b> {duration}</div></div>}
      {spells.map(spell => <div className="item-card-spell" key={spell.id}>
        <RibbonGlyph kind="spell" id={spell.id} hint={spell.name} size={38} />
        <div><b>{spell.name}</b>{spell.rank && <small>{spell.rank}</small>}{spell.detail && <div>{spell.detail}</div>}</div>
      </div>)}
    </div>}
    {!!status.length && <div className="item-card-status">{status.map(line => {
      const Icon = /недоступно|не автоматизирована|Требуется|Недостаточно/u.test(line) ? CircleAlert : /заряд/iu.test(line) ? WandSparkles : BadgeCheck
      return <div className="item-card-rule" key={line}><Icon size={17} aria-hidden />{line}</div>
    })}</div>}
    {flavor && <div className="item-card-story"><Feather size={15} aria-hidden />{flavor}</div>}
    {!!traits.length && <div className="item-card-traits">{[...new Set(traits)].map(line => <span key={line}>{line}</span>)}</div>}
    <div className="item-card-foot">
      {action && <span className="item-card-cost"><Timer size={17} aria-hidden />{action}</span>}
      {(weight || price) && item.quantity > 1 && <small>За штуку</small>}
      {weight && <span><Weight size={15} aria-hidden />{weight}</span>}
      {price && <span title="Базовая стоимость"><Coins size={16} aria-hidden />{price}</span>}
    </div>
  </div>
}

type Target = { anchor: HTMLElement; item: InventoryItem }

export function useItemTooltip(player?: Player, inspect?: (item: InventoryItem) => void) {
  const onInspect = useRef(inspect)
  useLayoutEffect(() => { onInspect.current = inspect })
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
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]'))) return
      if (event.code === 'KeyT' && onInspect.current && !event.repeat && anchor.isConnected) {
        event.preventDefault()
        event.stopPropagation()
        close()
        onInspect.current(target.item)
      } else if (event.key === 'Escape') {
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
        if (anchor.isConnected && anchor.matches(':hover')) setTarget({ anchor, item })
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
      {inspect && <div className="item-card-key"><kbd>T</kbd> Осмотреть</div>}
      <ItemCard item={target.item} player={player} />
    </div>, target.anchor.closest('dialog[open]') ?? document.body,
  )
  return { bind, tooltip, close }
}

// Отдельные модели берём из того же каталога, что и снаряжение героя.
// Общие мешочки для наземной добычи здесь не заменяют иллюстрацию вещи.
export function ItemInspection({ item }: { item: InventoryItem }) {
  const surface = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const [zoom, setZoom] = useState(1)
  const rotate = useRef<((angle: number) => void) | null>(null)
  const start = useRef<number | null>(null)
  const catalog = !item.imageCustom && item.catalog_id
  useEffect(() => {
    setReady(false)
    const host = surface.current
    if (!host || !catalog || !itemVisualForCatalogId(catalog)) return
    const request = new AbortController()
    const { signal } = request
    let dispose: (() => void) | undefined
    async function setup(node: HTMLElement, id: string) {
      const [T, { loadLooseItem, disposeLooseItem }] = await Promise.all([import('three'), import('./equipment-models')])
      if (signal.aborted) return
      const model = await loadLooseItem(id, signal)
      dispose = () => disposeLooseItem(model)
      if (signal.aborted || !model.userData.equipmentKey) { dispose(); dispose = undefined; return }
      const renderer = new T.WebGLRenderer({ alpha: true, antialias: true })
      const camera = new T.OrthographicCamera(-1, 1, 1, -1, .01, 20)
      const scene = new T.Scene()
      const pivot = new T.Group()
      const bounds = new T.Box3().setFromObject(model)
      const size = bounds.getSize(new T.Vector3())
      // Разворачиваем длинную ось клинка вверх.
      if (size.x > size.y && size.x > size.z) model.rotation.z = Math.PI / 2
      else if (size.z > size.y) model.rotation.x = -Math.PI / 2
      model.position.copy(bounds.getCenter(new T.Vector3()).negate().applyQuaternion(model.quaternion))
      pivot.add(model)
      pivot.scale.setScalar(1.75 / size.length())
      pivot.rotation.set(.08, -.4, -.16)
      const key = new T.DirectionalLight(0xffe6bf, 2.4)
      key.position.set(3, 5, 5)
      const rim = new T.DirectionalLight(0xb7d8ff, 2.6)
      rim.position.set(-5, 1, -3)
      scene.add(pivot, new T.HemisphereLight(0xfff5dc, 0x887777, 1.65), key, rim)
      camera.position.z = 4
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      const render = () => {
        const { clientWidth: w, clientHeight: h } = node
        if (!w || !h) return
        camera.right = Math.max(1, w / h)
        camera.top = Math.max(1, h / w)
        camera.left = -camera.right
        camera.bottom = -camera.top
        camera.updateProjectionMatrix()
        renderer.setSize(w, h, false)
        renderer.render(scene, camera)
      }
      const observer = new ResizeObserver(render)
      dispose = () => {
        observer.disconnect()
        rotate.current = null
        renderer.domElement.remove()
        renderer.dispose()
        disposeLooseItem(model)
      }
      rotate.current = angle => { pivot.rotation.y += angle; renderer.render(scene, camera) }
      node.append(renderer.domElement)
      observer.observe(node)
      render()
      setReady(true)
    }
    void setup(host, catalog).catch(() => { dispose?.(); dispose = undefined })
    return () => { request.abort(); dispose?.() }
  }, [catalog])

  return <section className="item-inspection item-rarity" data-rarity={item.rarity} aria-label={`Осмотр: ${item.name}`}>
    <div className="item-inspection-surface" ref={surface} data-model={ready}
      onPointerDown={event => {
        if (!ready) return
        start.current = event.clientX
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => {
        if (!ready || start.current === null) return
        rotate.current?.((event.clientX - start.current) * .018)
        start.current = event.clientX
      }}
      onLostPointerCapture={() => { start.current = null }}>
      {!ready && <div className="item-inspection-art" data-custom={item.imageCustom} style={{ transform: `scale(${zoom})` }}><RibbonItemArt item={item} /></div>}
    </div>
    <div className="item-inspection-controls">
      {ready ? <>
        <button type="button" className="game-action" aria-label="Повернуть влево" onClick={() => rotate.current?.(-Math.PI / 6)}><ArrowLeft size={20} /></button>
        <span>Повернуть</span>
        <button type="button" className="game-action" aria-label="Повернуть вправо" onClick={() => rotate.current?.(Math.PI / 6)}><ArrowRight size={20} /></button>
      </> : <>
        <button type="button" className="game-action" aria-label="Уменьшить рисунок" disabled={zoom <= 1} onClick={() => setZoom(zoom - .25)}><ZoomOut size={20} /></button>
        <span>{zoom * 100}%</span>
        <button type="button" className="game-action" aria-label="Увеличить рисунок" disabled={zoom >= 2} onClick={() => setZoom(zoom + .25)}><ZoomIn size={20} /></button>
      </>}
    </div>
  </section>
}
