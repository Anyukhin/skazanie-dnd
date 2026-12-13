import { useEffect, useRef, useState } from 'react'
import type { CombatSpell, Player } from './types'
import { readySpellOptions, readyWeaponRange } from './ready-action'
import type { CommandOutcome } from './useGameSession'
import './ready-action.css'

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
    <h2 id="ready-title">Подготовить действие</h2>
    <fieldset disabled={busy}>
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
          Атака · {item.name}<span>{readyWeaponRange(item).label}</span>
        </label>)}
        {choices.map(({ spell }) => <label key={spell.id}>
          <input type="radio" name="ready-choice" checked={magic?.spell === spell} onChange={() => setChoice('spell:' + spell.id)} />
          {spell.name}<span>{spell.level ? circle(spell.level) + ' круг' : 'Заговор'}</span>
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
      <strong>Сейчас</strong> · 1 действие{cost && ' и ' + cost}
      {magic && '. Удержание требует концентрации и заменит прежнюю.'}
      {magic?.spell.components?.material?.consumed && ' Расходуется материал — ' + magic.spell.components.material.description}
      <br /><strong>При ответе</strong> · 1 реакция{cost && ', без повторной оплаты'}
      {weapon && ' · ' + readyWeaponRange(weapon).detail}
    </div>
    <small>Если до начала вашего следующего хода вы не ответите, подготовка пропадёт. Расходы не вернутся.</small>
    {!reactionReady && <strong>Реакция уже потрачена.</strong>}
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" disabled={busy} onClick={onCancel}>Отмена</button>
      <button type="button" disabled={busy || !valid} onClick={submit}>Подготовить</button>
    </footer>
  </dialog>
}
