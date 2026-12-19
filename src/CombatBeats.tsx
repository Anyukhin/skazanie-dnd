import { Dices } from 'lucide-react'
import type { ReactNode } from 'react'
import { useRef, useState } from 'react'
import './chronicle-reading.css'
import { battleEventText, damageAmountText } from './app-shared'
import { battleRollPlate, combatBeatGroups, type BattleRollPlate } from './combat-readability'
import type { BattleEvent, GameState } from './types'

const MODE_LABELS = { advantage: 'преимущество', disadvantage: 'помеха' } as const

function focusStrike(node: HTMLDivElement | null) {
  node?.focus({ preventScroll: true })
}

/** Расчёт занимает место списка и не закрывает дополнительную часть карты. */
export function MiniBattleLog({ events, nameOf, onOpenChat }: {
  events: readonly BattleEvent[]
  nameOf: (id?: string) => string | undefined | null
  onOpenChat: () => void
}) {
  const [selectedId, select] = useState<string>()
  const opener = useRef<HTMLButtonElement | null>(null)
  const recent = events.filter(event => event.type === 'attack' && event.roll).slice(-3)
  if (!recent.length) return null
  const selected = recent.find(event => event.id === selectedId)
  const plate = selected && battleRollPlate(selected)
  const participant = (id?: string) => {
    const name = nameOf(id)
    return name && name !== id ? name : 'Участник'
  }
  const who = (event: BattleEvent) => `${participant(event.actorId)} → ${participant(event.targetId)}`
  function back() {
    select(undefined)
    requestAnimationFrame(() => opener.current?.focus())
  }
  return <section className="board-mini-log chronicle-strikes" aria-label="Журнал боя"
    onKeyDown={event => {
      if (selected && event.key === 'Escape') {
        event.stopPropagation()
        back()
      }
    }}>
    <header><b title={selected && who(selected)}>{selected ? who(selected) : 'Журнал боя'}</b>{selected
      ? <button type="button" className="game-action is-compact" onClick={back}>К списку</button>
      : <button type="button" className="game-action is-compact" onClick={onOpenChat}>Открыть чат</button>}</header>
    <div className="chronicle-strikes-body">
      {recent.map(event => {
        const roll = event.roll!
        const tone = !roll.hit ? 'miss' : event.critical ? 'crit' : 'hit'
        return <button type="button" key={event.id} className="board-mini-log-row" style={selected ? { visibility: 'hidden' } : undefined}
          title={`Разобрать удар · ${who(event)}`} onClick={e => { opener.current = e.currentTarget; select(event.id) }}>
          <span>{who(event)}</span><small>{roll.total}{roll.difficulty != null && ` против КД ${roll.difficulty}`}</small>
          <em className={tone}>{!roll.hit ? 'промах' : event.critical ? 'крит' : !event.damage ? 'попадание' : ''}{roll.hit && event.damage ? ` −${event.damage}` : ''}</em>
        </button>
      })}
      {selected && plate && <div className="chronicle-strike-detail" role="group" aria-label={who(selected)} tabIndex={0} ref={focusStrike}>
        <BattleRollPlateView plate={plate} />
        <span>{selected.itemName || selected.actionName || selected.spellName}</span>
        {!!selected.preventedDamage && <span>Предотвращено урона · {selected.preventedDamage}</span>}
      </div>}
    </div>
  </section>
}

/** Плашка броска текстом — для `aria-label` и для тестов раскладки. */
export function battleRollPlateText(plate: BattleRollPlate): string {
  const parts: string[] = []
  if (plate.dice.length) {
    const dice = plate.dice.map((die) => String(die.value)).join(' / ')
    const modifier = plate.modifier ? ` ${plate.modifier > 0 ? '+' : '−'} ${Math.abs(plate.modifier)}` : ''
    parts.push(`d20 ${dice}${modifier}${plate.total != null ? ` = ${plate.total}` : ''}`)
  } else if (plate.total != null) parts.push(`итог ${plate.total}`)
  if (plate.mode) parts.push(`${MODE_LABELS[plate.mode]}${plate.reasons.length ? `: ${plate.reasons.join(', ')}` : ''}`)
  if (plate.against) parts.push(`против ${plate.against.label} ${plate.against.value}`)
  if (plate.outcome) parts.push(plate.outcome.label)
  if (plate.damage) parts.push(damageAmountText(plate.damage.amount, plate.damage.type))
  if (plate.healing != null) parts.push(`+${plate.healing} ОЗ`)
  return parts.join(' · ')
}

/**
 * Плашка броска под строкой боя: «d20 14 + 8 = 22 против КД 16 — попадание».
 * Всё взято из записи боя, как её отдал сервер этому зрителю; чего в записи
 * нет (кость врага, закрытая КД), того нет и на плашке.
 */
export function BattleRollPlateView({ plate }: { plate: BattleRollPlate }) {
  const tone = plate.outcome?.tone ?? (plate.healing != null ? 'success' : 'hit')
  return <div className={`battle-roll ${tone}`} role="note" aria-label={`Бросок: ${battleRollPlateText(plate)}`}>
    {(plate.dice.length > 0 || plate.total != null) && <span className="battle-roll-formula">
      <Dices size={13} aria-hidden="true" />
      {plate.dice.length > 0
        ? <>
          <span className="battle-roll-die">d20</span>
          {plate.dice.map((die, index) => <b key={index} className={die.kept ? 'kept' : 'dropped'}>{die.value}</b>)}
          {plate.modifier ? <span>{plate.modifier > 0 ? '+' : '−'} {Math.abs(plate.modifier)}</span> : null}
          {plate.total != null && <strong>= {plate.total}</strong>}
        </>
        : <><span className="battle-roll-die">итог</span><strong>{plate.total}</strong></>}
    </span>}
    {plate.against && <span className="battle-roll-against">против {plate.against.label} {plate.against.value}</span>}
    {plate.outcome && <em>{plate.outcome.label}</em>}
    {plate.damage && <span className="battle-roll-damage">{damageAmountText(plate.damage.amount, plate.damage.type)}</span>}
    {plate.healing != null && <span className="battle-roll-damage">+{plate.healing} ОЗ</span>}
    {plate.mode && <small className="battle-roll-mode">{MODE_LABELS[plate.mode]}{plate.reasons.length ? `: ${plate.reasons.join(', ')}` : ''}</small>}
  </div>
}

const ATTACK_VERBS: Record<string, string> = { melee: 'бьёт', ranged: 'стреляет', thrown: 'метает' }

/** Короткая строка поступка без имени деятеля — имя стоит в начале строки существа. */
function beatText(state: GameState, event: BattleEvent, nameOf: (id?: string) => string): string {
  if (event.type === 'attack') {
    const weapon = String(event.itemName || event.actionName || event.spellName || '').trim()
    const verb = ATTACK_VERBS[String(event.attackKind)] ?? 'атакует'
    return `${verb} → ${nameOf(event.targetId)}${weapon ? ` · «${weapon}»` : ''}`
  }
  if (event.type === 'move') return `перемещается на ${event.distanceFeet ?? 0} фт`
  if (event.type === 'spell-save') return `спасбросок от «${event.spellName ?? event.spellId ?? 'заклинания'}»`
  const text = battleEventText(state, event)
  const name = nameOf(event.actorId)
  return text.startsWith(`${name} `) ? text.slice(name.length + 1) : text
}

export type CombatBeatsView = { replacesText: boolean; node: ReactNode }

/**
 * Записи боя одной строки летописи. Один деятель — текст сервера остаётся, под
 * ним только плашки бросков. Несколько деятелей (ход врагов) — по строке на
 * существо с его именем: «Багбир 3 · стреляет → Брам · итог 14 · промах».
 */
export function combatBeatsView(state: GameState, events: readonly BattleEvent[]): CombatBeatsView | null {
  const groups = combatBeatGroups(events)
  if (!groups.length) return null
  const nameOf = (id?: string) => state.players.find((player) => player.id === id)?.character
    ?? state.actors?.find((actor) => actor.id === id)?.name
    ?? state.enemies?.find((enemy) => enemy.id === id)?.name
    ?? state.scene_npcs?.find((npc) => npc.id === id)?.name
    ?? 'Участник'
  const teamOf = (id: string | null) => state.players.some((player) => player.id === id) ? 'ally'
    : state.actors?.some((actor) => actor.id === id) ? 'ally'
    : state.enemies?.some((enemy) => enemy.id === id) ? 'enemy' : 'neutral'
  if (new Set(groups.map((group) => group.actorId)).size < 2) {
    const plates = groups.flatMap((group) => group.events).map((event) => ({ event, plate: battleRollPlate(event) })).filter((entry) => entry.plate)
    if (!plates.length) return null
    return { replacesText: false, node: <div className="combat-beat-plates">{plates.map(({ event, plate }) => <BattleRollPlateView key={event.id} plate={plate as BattleRollPlate} />)}</div> }
  }
  return {
    replacesText: true,
    node: <ol className="combat-beats" aria-label="Ход по существам">
      {groups.map((group, index) => <li key={`${group.actorId ?? 'none'}:${index}`} className={`combat-beat ${teamOf(group.actorId)}`}>
        <strong className="combat-beat-name">{nameOf(group.actorId ?? undefined)}</strong>
        <ul>{group.events.map((event) => {
          const plate = battleRollPlate(event)
          return <li key={event.id}><span>{beatText(state, event, nameOf)}</span>{plate && <BattleRollPlateView plate={plate} />}</li>
        })}</ul>
      </li>)}
    </ol>,
  }
}
