import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RibbonGlyph, RibbonItemArt } from './RibbonGlyph'
import type { RibbonItemContext } from './ribbon-items'
import type { RibbonItemHandlers } from './RibbonItems'

export function useWeaponDip({ state, hero, combatActive, bonusReady, enabled, onUseItem }: RibbonItemContext & RibbonItemHandlers) {
  const [owner, setOwner] = useState<string>()
  const [weaponId, setWeapon] = useState<string>()
  const ref = useRef<HTMLDialogElement>(null)
  const source = state.mechanics?.weapon_dip
  const modes = source?.actor_id === hero?.id ? source?.modes ?? [] : []
  const weapons = (hero?.inventory ?? []).filter(item => item.type === 'weapon' && item.quantity > 0 && item.combat)
  const selected = weapons.find(item => item.id === weaponId)
  const ready = enabled && (!combatActive || bonusReady)
  const available = Boolean(modes.length && weapons.length)
  const open = Boolean(owner && owner === hero?.id && ready && available)
  useEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) {
      setOwner(undefined)
      return
    }
    dialog.showModal()
    return () => dialog.close()
  }, [open])
  const label = 'Обмакнуть оружие'
  const cost = combatActive ? 'bonus_action' as const : 'free' as const
  const detail = 'До первого попадания, максимум 3 раунда. Новое покрытие заменяет прежнее.'
  const tile = <button type="button" className="action-tile item" key="weapon:dip" disabled={!ready}
    aria-label={label} aria-haspopup="dialog" title={label + ' · до 5 футов. ' + detail}
    onClick={() => {
      setWeapon((weapons.find(item => item.equipped) ?? weapons[0]).id)
      setOwner(hero?.id)
    }}>
    <RibbonGlyph id="weapon:dip" kind="action" source="equipment" hint={label} />
    <strong>{label}</strong><small>+1к4 · 5 футов</small>
    {combatActive && <i className="action-cost bonus_action">Бонусное действие</i>}
  </button>
  const close = () => setOwner(undefined)
  return {
    tiles: available ? [{ id: 'weapon:dip', cost, node: tile }] : [],
    dialog: open && hero ? createPortal(<dialog ref={ref} className="ribbon-item-choice" aria-label={label}
      onCancel={close} onKeyDown={event => event.stopPropagation()}>
      <form onSubmit={event => event.preventDefault()}>
        <strong className="ribbon-item-heading">{selected && <RibbonItemArt item={selected} size={48} />}{label}</strong>
        <small>{detail}</small>
        <label>Оружие<select value={selected?.id ?? ''} onChange={event => setWeapon(event.target.value)}>
          {!selected && <option value="">Выберите оружие</option>}
          {weapons.map(item => <option key={item.id} value={item.id}>{item.name}{item.equipped && ' · в руках'}</option>)}
        </select></label>
        <div>
          <button type="button" className="game-action" onClick={close}>Отмена</button>
          {modes.map(useMode => <button key={useMode} type="button" disabled={!selected} className="game-action is-primary" onClick={() => {
            if (!selected) return
            close()
            onUseItem(hero.id, selected.id, { targetId: hero.id, useMode })
          }}>{useMode === 'dip_fire' ? 'Огонь +1к4' : 'Яд +1к4'}</button>)}
        </div>
      </form>
    </dialog>, document.body) : null,
  }
}
