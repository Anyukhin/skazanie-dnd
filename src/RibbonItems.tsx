import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RibbonGlyph, RibbonItemArt } from './RibbonGlyph'
import { ribbonItems, scrollCast, type RibbonItem, type RibbonItemContext } from './ribbon-items'
import type { ItemUseOptions, Player } from './types'
import './ribbon-items.css'
import { useWeaponDip } from './WeaponDip'

export type RibbonItemHandlers = {
  onUseItem: (playerId: string, itemId: string, options: ItemUseOptions) => void
  onActivateItem: (playerId: string, itemId: string, activated: boolean) => void
}

type Handlers = RibbonItemHandlers & {
  onCastSpell: (playerId: string, spellId: string, target: NonNullable<ReturnType<typeof scrollCast>>['target']) => void
}

function ItemChoice({ entry, hero, close, onUseItem, onActivateItem, onCastSpell }: Handlers & {
  entry: RibbonItem; hero: Player; close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const { item, use, activate, targets, weapons, chargeChoices, canSpill } = entry
  const [spill, setSpill] = useState(!targets.length && canSpill)
  const [targetId, setTarget] = useState(targets[0]?.id)
  const [weaponId, setWeapon] = useState((weapons.find(weapon => weapon.equipped) ?? weapons[0])?.id)
  const [charges, setCharges] = useState(use?.default_charges_to_spend ?? chargeChoices[0])
  const point = spill || use?.kind === 'spill_zone' || use?.target === 'point'
  const valid = (point || targets.some(target => target.id === targetId))
    && (!use?.requires_weapon || weapons.some(weapon => weapon.id === weaponId))
    && (!chargeChoices.length || chargeChoices.includes(charges))
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return createPortal(<dialog ref={ref} className="ribbon-item-choice" aria-label={entry.label}
    onCancel={close} onKeyDown={event => event.stopPropagation()}>
    <form onSubmit={event => {
      event.preventDefault()
      if (!valid || entry.disabledReason) return
      const data = new FormData(event.currentTarget)
      const options: ItemUseOptions = {
        targetId: point ? hero.id : targetId,
        ...(point ? { to: { x: Number(data.get('x')), y: Number(data.get('y')) } } : {}),
        ...(spill ? { useMode: 'spill' } : {}),
        ...(use?.requires_weapon ? { weaponId } : {}),
        ...(chargeChoices.length ? { chargesToSpend: charges } : {}),
      }
      close()
      if (activate !== undefined) onActivateItem(hero.id, item.id, activate)
      else if (use?.kind === 'spell_scroll') {
        const cast = scrollCast(entry, options)
        if (cast) onCastSpell(hero.id, cast.spellId, cast.target)
      } else onUseItem(hero.id, item.id, options)
    }}>
      <strong className="ribbon-item-heading"><RibbonItemArt item={item} size={48} />{entry.label}</strong>
      <small>{entry.details}</small>
      {entry.description && <p>{entry.description}</p>}
      {item.capabilities?.limitation && <small>{item.capabilities.limitation}</small>}
      {canSpill && <label>Способ<select value={spill ? 'spill' : 'target'} onChange={event => setSpill(event.target.value === 'spill')}>
        <option value="target" disabled={!targets.length}>Бросить в цель</option><option value="spill">Разлить</option>
      </select></label>}
      {point ? <div>{(['x', 'y'] as const).map(axis => <label key={axis}>{axis.toUpperCase()}
        <input required type="number" name={axis} defaultValue={hero[axis]} /></label>)}</div>
        : use && use.target !== 'self' && <label>Цель<select value={targetId} onChange={event => setTarget(event.target.value)}>
          {targets.map(target => <option key={target.id} value={target.id}>{target.label}</option>)}
        </select></label>}
      {use?.requires_weapon && <label>Оружие<select value={weaponId} onChange={event => setWeapon(event.target.value)}>
        {weapons.map(weapon => <option key={weapon.id} value={weapon.id}>{weapon.name}{weapon.equipped && ' · в руках'}</option>)}
      </select></label>}
      {chargeChoices.length > 0 && <label>Потратить зарядов<select value={charges} onChange={event => setCharges(Number(event.target.value))}>
        {chargeChoices.map(count => <option key={count} value={count}>{count}</option>)}
      </select></label>}
      <div>
        <button type="button" className="game-action" onClick={close}>Отмена</button>
        <button type="submit" className="game-action is-primary" disabled={!valid}>
          {activate === undefined ? 'Применить' : activate ? 'Зажечь' : 'Погасить'}
        </button>
      </div>
    </form>
  </dialog>, document.body)
}

export function useRibbonItems(context: RibbonItemContext & Handlers) {
  const [choice, setChoice] = useState<string>()
  const entries = ribbonItems(context)
  const dip = useWeaponDip(context)
  const { hero, onUseItem, onActivateItem, onCastSpell } = context
  const keyOf = (entry: RibbonItem) => JSON.stringify([hero?.id, entry.id, entry.item.catalog_id, entry.activate, context.combatActive])
  const selected = choice && entries.find(entry => !entry.disabledReason && keyOf(entry) === choice)
  useEffect(() => {
    if (choice && !selected) setChoice(undefined)
  }, [choice, selected])
  const tile = (entry: RibbonItem) => {
    const { id, item, cost, use } = entry
    return { id, cost, node: <button key={id} type="button" className="action-tile item"
      aria-haspopup="dialog" aria-label={entry.label} title={entry.tooltip} disabled={Boolean(entry.disabledReason)}
      onClick={() => setChoice(keyOf(entry))}>
      {entry.ability && use?.spell_id
        ? <RibbonGlyph id={use.spell_id} kind="spell" source="equipment" hint={entry.label} />
        : entry.activate !== undefined
          ? <RibbonGlyph id="item:activate" kind="action" source="equipment" hint={entry.label} />
          : <RibbonItemArt item={item} />}
      <strong>{entry.label}</strong><small>{entry.details}</small>
      {entry.count != null && <em>{entry.count}</em>}
      {entry.costLabel && <i className={'action-cost ' + cost}>{entry.costLabel}</i>}
    </button> }
  }
  return {
    itemIds: new Set(entries.map(entry => entry.item.id)),
    consumables: entries.filter(entry => !entry.ability).map(tile),
    abilities: [...dip.tiles, ...entries.filter(entry => entry.ability).map(tile)],
    dialog: hero && selected ? <ItemChoice key={choice} entry={selected} hero={hero} close={() => setChoice(undefined)}
      onUseItem={onUseItem} onActivateItem={onActivateItem} onCastSpell={onCastSpell} /> : dip.dialog,
  }
}
