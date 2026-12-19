import { useEffect, useRef, useState } from 'react'
import type { CombatSpell, Player } from './types'
import { readySpellOptions, readyWeaponRange } from './ready-action'
import type { CommandOutcome } from './useGameSession'
import './ready-action.css'
import { RibbonGlyph } from './RibbonGlyph'
import { CombatIcon } from './CombatIcon'
import { hudMeasurements } from './world-combat-measures'
import './action-moments.css'

const { distance, describeDistances } = hudMeasurements(true)
const triggers = [
  ['enemy-approaches', 'Враг подойдёт вплотную'],
  ['enemy-casts-spell', 'Враг начнёт колдовать'],
] as const
type Trigger = typeof triggers[number][0]

type Props = {
  weapons: Player['inventory']
  spells: CombatSpell[]
  cantripsOnly: boolean
  resources: Record<string, { current: number }>
  reactionReady: boolean
  busy: boolean
  onCancel: () => void
  onPrepare: (trigger: Trigger, itemId?: string, spellId?: string, slotLevel?: number) => Promise<CommandOutcome>
}

const circle = (level: number) => ['Заговор', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'][level]

export function ReadyActionDialog({ weapons, spells, resources, cantripsOnly, reactionReady, busy, onCancel, onPrepare }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [trigger, setTrigger] = useState<Trigger>('enemy-approaches')
  const [choice, setChoice] = useState('')
  const [level, setLevel] = useState<number>()
  const [error, setError] = useState('')
  const choices = readySpellOptions(spells, resources, cantripsOnly)
  const current = choice || (weapons.length ? 'item:' + weapons[0].id : 'spell:' + choices[0]?.spell.id)
  const weapon = weapons.find(item => current === 'item:' + item.id)
  const magic = choices.find(entry => current === 'spell:' + entry.spell.id)
  const slot = magic?.slot
  const castLevel = level ?? slot?.levels[0] ?? slot?.fixedLevel ?? magic?.spell.level
  const valid = reactionReady && (weapon || (magic && (!level || slot?.levels.includes(level))))
  const resource = slot?.resource
  const cost = !resource ? '' : resource.startsWith('species_spell_') ? 'врождённая магия'
    : resource === 'mystic_arcanum_6' ? 'Таинственный арканум'
    : resource === 'pact_slots' ? 'ячейка магии договора' : 'ячейка ' + circle(castLevel!) + ' круга'

  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])

  const submit = async () => {
    if (!valid || busy) return
    const result = await onPrepare(trigger, weapon?.id, magic?.spell.id, slot?.levels.length ? castLevel : undefined)
    if (result.ok) onCancel()
    else setError(result.error)
  }

  return <dialog ref={dialog} className="ready-action" aria-labelledby="ready-title"
    onCancel={event => { event.preventDefault(); if (!busy) onCancel() }}
    onKeyDown={event => event.stopPropagation()}>
    <h2 id="ready-title"><CombatIcon id="ready-action" kind="action" size={40} compact />Подготовить действие</h2>
    <fieldset className="moment-triggers" disabled={busy}>
      <legend>Когда среагировать?</legend>
      {triggers.map(([id, label]) => <label key={id}>
        <input type="radio" name="ready-trigger" value={id} checked={trigger === id} onChange={() => setTrigger(id)} />
        {label}
      </label>)}
    </fieldset>
    <fieldset disabled={busy}>
      <legend>Что подготовить?</legend>
      <div className="ready-choices" onChange={() => { setLevel(undefined); setError('') }}>
        {weapons.map(item => <label key={item.id}>
          <input type="radio" name="ready-choice" checked={weapon === item} onChange={() => setChoice('item:' + item.id)} />
          <CombatIcon id={item.id} kind="weapon" hint={item.name} size={34} compact />
          <b>{item.name}</b><span>{describeDistances(readyWeaponRange(item).label)}</span>
        </label>)}
        {choices.map(({ spell }) => <label key={spell.id}>
          <input type="radio" name="ready-choice" checked={magic?.spell === spell} onChange={() => setChoice('spell:' + spell.id)} />
          <RibbonGlyph id={spell.id} kind="spell" detailKind={spell.kind} damageType={spell.damageType} hint={spell.name} size={34} compact />
          <b>{spell.name}<small>{spell.level ? circle(spell.level) + ' круг' : 'Заговор'}
            {spell.target === 'self' ? ' · На себя' : spell.range > 0 ? ' · ' + distance(spell.range) : ''}</small></b>
          {spell.damage && <span>База · {spell.damage}</span>}
        </label>)}
      </div>
      {!weapons.length && !choices.length && <small>Нужно экипированное оружие с боеприпасами или доступное заклинание за действие.</small>}
      {slot && slot.levels.length > 1 && <label>Ячейка
        <select value={castLevel} onChange={event => setLevel(Number(event.target.value))}>
          {slot.levels.map(n => <option key={n} value={n}>{circle(n)} круг · осталось {resources['spell_slots_' + n]?.current}</option>)}
        </select>
      </label>}
    </fieldset>
    <div className="ready-cost" aria-live="polite">
      <div><strong>Сейчас</strong><span>1 действие{cost && ' и ' + cost}</span></div>
      <div><strong>При ответе</strong><span>1 реакция{cost && ', без повторной оплаты'}
        {weapon && ' · ' + describeDistances(readyWeaponRange(weapon).detail)}</span></div>
      {magic && <small>Удержание требует концентрации и заменит прежнюю.
        {magic.spell.components?.material?.consumed && ' Расходуется материал — ' + magic.spell.components.material.description}</small>}
    </div>
    <small>Если до начала вашего следующего хода вы не ответите, подготовка пропадёт. Расходы не вернутся.</small>
    {!reactionReady && <strong>Реакция уже потрачена.</strong>}
    {error && <p role="alert">{error}</p>}
    <footer>
      <button className="game-action" type="button" disabled={busy} onClick={onCancel}>Отмена</button>
      <button className="game-action is-primary" type="button" disabled={busy || !valid} onClick={submit}>Подготовить</button>
    </footer>
  </dialog>
}
