import { CampFire, type CampHandler } from './CampFire'
import { useState } from 'react'
import { GuestRecovery } from './GuestRecovery'
import { TableParty } from './GameTable'
import { Crown, HeartCrack, Link2, LockKeyhole, Moon, Target } from 'lucide-react'
import { ClassEmblem } from './character-creation/emblems'
import { PartyPurse } from './PartyPurse'
import type { GameState, Player } from './types'
import type { CommandOutcome } from './useGameSession'
import { ABILITY_LABELS, ABILITY_SHORT_LABELS, SKILL_LABELS, HeroFaceInitials, hasHeroPortrait, heroFaceMode, heroFaceStyle } from './app-shared'
import { heroResourceLabel, heroResourceRank, heroResourceTitle, heroStatusSummary, type HeroStatus } from './dungeon-map-parts'
import { localizedQuestClockLabel } from './desktop-ui.mjs'
import { playerRoleLabel } from './player-experience'
import { hudMeasurements } from './world-combat-measures'
import { spellLevelLabel } from './SpellDetail'
import './party-comparison.css'

const { distance, describeDistances } = hudMeasurements(true)
const sections = { overview: 'Сводка', talents: 'Навыки и умения', spells: 'Заклинания', reactions: 'Реакции', items: 'Вещи' }
type Section = keyof typeof sections

function Talents({ player }: { player: Player }) {
  const skills = [...new Set([
    ...player.classSkillProficiencies ?? [], ...player.backgroundSkillProficiencies ?? [],
    ...player.speciesSkillProficiencies ?? [], ...player.creationSkillProficiencies ?? [],
  ].map(id => SKILL_LABELS[id.replaceAll('-', '_')]).filter(Boolean))]
  const actions = player.combatActions?.filter(action => action.category === 'class') ?? []
  return <div className="party-notes">
    {skills.length > 0 && <p><strong>Навыки</strong> {skills.join(', ')}</p>}
    {player.features && <p>{player.features}</p>}
    {actions.map(action => <details key={action.id}>
      <summary>{action.name}</summary>
      <p>{describeDistances(action.description)} {action.supportNote}</p>
    </details>)}
    {!skills.length && !actions.length && !player.features && <p>Нет открытых сведений об умениях.</p>}
  </div>
}

function Magic({ player }: { player: Player }) {
  const caster = player.characterSheet?.spellcaster
  const spells = player.combatSpells ?? []
  const levels = [...new Set(spells.map(spell => spell.level))].sort((a, b) => a - b)
  return <div className="party-notes">
    {caster && <p>{ABILITY_LABELS[caster.ability]} · Сл {caster.save_dc} · Атака {caster.attack_bonus >= 0 ? '+' : ''}{caster.attack_bonus}</p>}
    {levels.map(level => <section key={level}>
      <strong>{spellLevelLabel(level)}</strong>
      {spells.filter(spell => spell.level === level).map(spell => <details key={spell.id}>
        <summary>{spell.name}{spell.actionType === 'reaction' && ' · реакция'}</summary>
        {player.preparedSpellIds?.includes(spell.id) && <small>Подготовлено</small>}
        {spell.description && <p>{describeDistances(spell.description)}</p>}
        {spell.range > 0 && <small>Дальность {distance(spell.range)}</small>}
      </details>)}
    </section>)}
    {!levels.length && <p>Нет открытых сведений о заклинаниях.</p>}
  </div>
}

const modes = { ask: 'Спрашивать', auto: 'Автоматически', never: 'Не применять' }

function Reactions({ player, available }: { player: Player; available?: boolean }) {
  return <div className="party-notes">
    {typeof available === 'boolean' && <strong>{available ? 'Реакция доступна' : 'Реакция недоступна'}</strong>}
    {player.reactionModes?.length
      ? player.reactionModes.map(reaction => <p key={reaction.id}>{reaction.name} · {modes[reaction.mode]}</p>)
      : available === undefined && <p>Нет открытых сведений о реакциях.</p>}
  </div>
}

const ABILITY_ORDER = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const

/** Модификатор характеристики — та же формула, что в листе героя (`InventoryViews`). */
function abilityModifier(score: number) {
  const value = Math.floor((score - 10) / 2)
  return value >= 0 ? `+${value}` : `−${Math.abs(value)}`
}


function plural(count: number, one: string, few: string, many: string) {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few
  return many
}

/**
 * Запасы героя одной строкой на запас. Двойники под разными ключами (рукописный
 * и каталожный) схлопываются так же, как в ресурсном кластере панели хода
 * (`DungeonMap.tsx`, `heroResourceRows`): только при совпадении подписи и счёта.
 */
function resourceRows(state: GameState, player: Player) {
  return Object.entries(state.mechanics?.resources?.[player.id] ?? {})
    .map(([key, pool]) => ({ key, current: Math.max(0, Number(pool?.current ?? 0)), max: Math.max(0, Number(pool?.max ?? 0)) }))
    .filter((entry) => entry.max > 0)
    .sort((left, right) => heroResourceRank(left.key) - heroResourceRank(right.key) || left.key.localeCompare(right.key, 'ru'))
    .reduce<Array<{ keys: string[]; current: number; max: number }>>((rows, entry) => {
      const twin = rows.find((row) => row.current === entry.current && row.max === entry.max
        && heroResourceLabel(row.keys[0]) === heroResourceLabel(entry.key))
      if (twin) twin.keys.push(entry.key)
      else rows.push({ keys: [entry.key], current: entry.current, max: entry.max })
      return rows
    }, [])
}

function Pips({ current, max, kind }: { current: number; max: number; kind: string }) {
  if (max > 6) return null
  return <span className="party-pips" aria-hidden="true">
    {Array.from({ length: max }, (_, index) => <i key={index} className={`${kind} ${index < current ? '' : 'spent'}`} />)}
  </span>
}

type HeroCardProps = {
  section: Section
  combatActive: boolean
  state: GameState
  player: Player
  selected: boolean
  turn: boolean
  accessible: boolean
  owned: boolean
  status?: HeroStatus
  onSelect: () => void
  onEdit: () => void
  onOpenInventory: () => void
}

function HeroCard({ section, combatActive, state, player, selected, turn, accessible, owned, status, onSelect, onEdit, onOpenInventory }: HeroCardProps) {
  const hpPercent = Math.max(0, Math.min(100, Math.max(0, player.hp) / Math.max(1, player.maxHp) * 100))
  const tempPercent = status && status.temporaryHp > 0 ? Math.min(100 - hpPercent, status.temporaryHp / Math.max(1, player.maxHp) * 100) : 0
  const deathSaves = state.mechanics?.death?.saving_throws?.[player.id]
  const dead = status?.conditions.some((condition) => condition.id === 'dead') ?? false
  const hitDice = state.mechanics?.hit_point_dice?.[player.id]
  const resources = resourceRows(state, player).filter(row => section === 'overview'
    || section === 'spells' && row.keys.some(key => /^(spell_slots_|pact_slots|mystic_arcanum_|species_spell_)/u.test(key)))
  const armor = player.armor ?? ('ac' in player && typeof player.ac === 'number' ? player.ac : undefined)
  const passivePerception = player.characterSheet?.passive_perception
  const statusLine = status ? heroStatusSummary(status) : ''
  return <article
    className={`party-hero-card ${selected ? 'selected' : ''} ${accessible ? '' : 'locked'} ${player.hp <= 0 ? 'downed' : ''}`}
    aria-label={`${player.character}, ${playerRoleLabel(player)}`}
  >
    <header className="party-hero-head">
      <div className="party-likeness">
        <span className="party-hero-face" data-face={heroFaceMode(player)} style={heroFaceStyle(player)}>{!hasHeroPortrait(player) && <HeroFaceInitials hero={player} />}</span>
        {player.characterClass && <ClassEmblem classId={player.characterClass} />}
      </div>
      <div>
        <h2>{player.character}{turn && <Crown size={16} aria-label="Сейчас ходит" />}</h2>
        <p>{[player.species, playerRoleLabel(player)].filter(Boolean).join(' · ')}</p>
        <span className={`party-presence ${player.online ? 'online' : ''}`}><i aria-hidden="true" />{player.name}{owned ? ' · вы' : ''} · {player.online ? 'в сети' : 'не в сети'}</span>
      </div>
    </header>

    <PartyPurse player={player} state={state} owned={owned} />
    <div className="party-hp">
      <div><span>Здоровье</span><b>{player.hp} / {player.maxHp}{status && status.temporaryHp > 0 && <em> +{status.temporaryHp}</em>}</b></div>
      <div className="party-hp-track" role="meter" aria-label="Здоровье" aria-valuemin={0} aria-valuemax={player.maxHp} aria-valuenow={Math.max(0, player.hp)}>
        <i style={{ width: `${hpPercent}%` }} />
        {tempPercent > 0 && <i className="temp" style={{ left: `${hpPercent}%`, width: `${tempPercent}%` }} />}
      </div>
      {player.hp <= 0 && <p className="party-downed"><HeartCrack size={14} />{dead ? 'Погиб' : deathSaves?.stable ? 'Стабилизирован' : 'Без сознания'}
        {deathSaves && !deathSaves.stable && !dead && <em>{deathSaves.successes}✓ · {deathSaves.failures}✕</em>}</p>}
    </div>

    {section === 'overview' && <>
      <dl className="party-stats">
        <div><dt>КД</dt><dd>{armor ?? '—'}</dd></div>
        {typeof player.speed === 'number'
          ? <div title={player.speed + ' фт'}><dt>Скорость</dt><dd>{distance(player.speed)}</dd></div>
          : <div><dt>Скорость</dt><dd>—</dd></div>}
        <div><dt>Мастерство</dt><dd>{typeof player.proficiency === 'number' ? '+' + player.proficiency : '—'}</dd></div>
        <div title="Пассивная внимательность"><dt>Внимат.</dt><dd>{passivePerception ?? '—'}</dd></div>
      </dl>

      <dl className="party-abilities" aria-label="Характеристики">
        {ABILITY_ORDER.map((key) => {
          const score = player.abilities?.[key]
          if (typeof score !== 'number') return null
          return <div key={key} title={ABILITY_LABELS[key]}><dt>{ABILITY_SHORT_LABELS[key]}</dt><dd>{abilityModifier(score)}</dd><small>{score}</small></div>
        })}
      </dl>
    </>}
    {(section === 'overview' || resources.length > 0) && <ul className="party-resources" aria-label="Запасы">
      {resources.map((row) => <li key={row.keys.join('|')} title={heroResourceTitle(row.keys, row.current, row.max)}>
        <span>{heroResourceLabel(row.keys[0])}</span>
        <Pips current={row.current} max={row.max} kind={/^spell_slots_/u.test(row.keys[0]) || row.keys[0] === 'pact_slots' ? 'slot' : 'feature'} />
        <b>{row.current}/{row.max}</b>
      </li>)}
      {section === 'overview' && hitDice && hitDice.maximum > 0 && <li title="Кости хитов тратятся на коротком отдыхе">
        <span>Кости хитов (d{hitDice.die_size})</span>
        <Pips current={Math.max(0, hitDice.maximum - hitDice.spent)} max={hitDice.maximum} kind="die" />
        <b>{Math.max(0, hitDice.maximum - hitDice.spent)}/{hitDice.maximum}</b>
      </li>}
      {section === 'overview' && <li><span>Состояния</span>{statusLine ? <b className="party-conditions" title={statusLine}>{statusLine}</b> : <em>нет</em>}</li>}
    </ul>}
    {section === 'talents' && <Talents player={player} />}
    {section === 'spells' && <Magic player={player} />}
    {section === 'reactions' && <Reactions player={player} available={combatActive ? state.mechanics?.combat?.action_economy?.[player.id]?.reaction : undefined} />}
    {section === 'items' && !owned && <p className="party-notes">Вещи видны только владельцу героя.</p>}
    {section === 'items' && owned && player.inventory && <div className="party-notes">
      {player.inventory.map((item, index) => <p key={index}>{item.name}{Number(item.quantity) > 1 && ' × ' + item.quantity}{item.equipped && ' · Надето'}</p>)}
      {!player.inventory.length && <p>Инвентарь пуст.</p>}
    </div>}

    <footer className="party-hero-actions">
      {accessible
        ? <>
            <button type="button" className={`game-action is-compact${selected ? ' primary is-primary' : ''}`} onClick={() => { onSelect(); onEdit() }}>{player.characterSetupStage === 'leveling' ? 'Продолжить подготовку' : player.characterSetupRequired ? 'Создать героя' : 'Лист героя'}</button>
            {owned && <button className="game-action is-compact" type="button" onClick={() => { onSelect(); onOpenInventory() }}>Вещи</button>}
            {!selected && <button type="button" className="quiet game-action is-compact" onClick={onSelect} title="Действовать от имени этого героя">Выбрать</button>}
          </>
        : <span className="party-locked"><LockKeyhole size={14} />Героя ведёт другой игрок</span>}
    </footer>
  </article>
}

export type PartyPageProps = {
  account: import('./types').Account
  state: GameState
  players: Player[]
  selectedId: string
  turnId: string
  combatActive: boolean
  accessibleHeroIds: string[]
  ownedHeroIds: string[]
  statusByHero: Record<string, HeroStatus>
  /** Владелец кампании или администратор при активной кампании — как кнопка в шапке комнаты. */
  canInvite: boolean
  /** Те же условия, что у кнопок отдыха в комнате (`canAct` стола). */
  canAct: boolean
  onInvite: () => void
  onSelect: (id: string) => void
  onEdit: (id: string) => void
  onOpenInventory: () => void
  onOpenJournal: () => void
  onOpenRoom: () => void
  onCamp?: CampHandler
  onStartRest: (kind: 'short' | 'long') => Promise<CommandOutcome>
}

export function PartyPage({ account, state, players, selectedId, turnId, combatActive, accessibleHeroIds, ownedHeroIds, statusByHero, canInvite, canAct, onInvite, onSelect, onEdit, onOpenInventory, onOpenJournal, onOpenRoom, onCamp, onStartRest }: PartyPageProps) {
  const [section, setSection] = useState<Section>('overview')
  const [restError, setRestError] = useState<{ hero: string; message: string }>()
  const [restBusy, setRestBusy] = useState(false)
  const selected = players.find((player) => player.id === selectedId) ?? players[0]
  const online = players.filter((player) => player.online).length
  const activeRest = selected ? state.mechanics?.resting?.[selected.id] : undefined
  const quests = (state.worldMemory?.quests ?? []).filter((quest) => quest.status === 'active')
  const offers = (state.worldMemory?.quests ?? []).filter((quest) => quest.status === 'offered')
  const leadQuest = quests[0]
  const restReason = combatActive ? 'Во время боя отдых недоступен.'
    : !selected || !accessibleHeroIds.includes(selected.id) ? 'Выберите героя, которым можете управлять.'
      : state.pendingCheck ? 'Сначала завершите проверку.'
        : state.isNarrating ? 'Дождитесь окончания рассказа.'
          : !canAct ? 'Сейчас вы не можете действовать.' : ''
  const restBlocked = Boolean(restReason || activeRest || restBusy)
  const startRest = async (kind: 'short' | 'long') => {
    if (restBlocked || !selected) return
    setRestBusy(true)
    setRestError(undefined)
    try {
      const outcome = await onStartRest(kind)
      if (!outcome.ok) setRestError({ hero: selected.id, message: outcome.error })
    } catch {
      setRestError({ hero: selected.id, message: 'Не удалось подтвердить начало отдыха. Проверьте соединение и состояние героя.' })
    } finally {
      setRestBusy(false)
    }
  }

  return <section className="section-page party-page" aria-labelledby="party-page-title">
    <header className="party-page-header">
      <div>
        {state.partyName && <span className="party-eyebrow">{state.partyName}</span>}
        <h1 id="party-page-title">Отряд</h1>
        <p>{players.length} {plural(players.length, 'герой', 'героя', 'героев')} · {online} в сети · сцена «{state.scene.title || state.scene.location}»</p>
      </div>
      {canInvite && <button type="button" className="party-button game-action" onClick={onInvite}><Link2 size={17} />Ссылка-приглашение</button>}
      {canInvite && players.length > 1 && <GuestRecovery account={account} code={state.sessionCode} heroes={players} appearances={state.actor_appearances} />}
    </header>

    <section className="party-camp" aria-label="Отдых">
      <Moon size={24} aria-hidden="true" />
      <div>
        <strong>{activeRest
          ? activeRest.reason === 'knockout' ? `${selected?.character ?? 'Герой'} приходит в себя` : `${selected?.character ?? 'Герой'}: ${activeRest.kind === 'short' ? 'короткий' : 'долгий'} отдых`
          : `Отдых · ${selected?.character ?? 'герой'}`}</strong>
        {activeRest
          ? <p>Длительность и завершение считает сервер.{activeRest.kind === 'short' && activeRest.reason !== 'knockout' ? ' Кости хитов тратятся в комнате.' : ''} <button type="button" className="party-link game-action is-compact" onClick={onOpenRoom}>В комнату</button></p>
          : state.mechanics?.party_camp?.active ? null : <div className="party-rest-actions">
              <button className="game-action is-compact" type="button" disabled={restBlocked} onClick={() => { void startRest('short') }}>Короткий отдых · 1 час</button>
              <button className="game-action is-compact" type="button" disabled={restBlocked} onClick={() => { void startRest('long') }}>Долгий отдых · 8 часов</button>
            </div>}
        {selected && onCamp && !combatActive && <CampFire key={selected.id} state={state} actor={selected.id} onCamp={onCamp} disabled={Boolean(restReason || restBusy)} />}
        {restReason && !activeRest && <p role="status">{restReason}</p>}
        {restError && restError.hero === selected?.id && !activeRest && <p className="error-text" role="alert">{restError.message}</p>}
      </div>
    </section>
    <div className="party-sections" role="group" aria-label="Сравнить героев">
      {(Object.keys(sections) as Section[]).map(key => <label key={key}>
        <input type="radio" name="party-section" checked={section === key} onChange={() => setSection(key)} />
        {sections[key]}
      </label>)}
    </div>
    {section === 'items' && state.partyTable?.met
      ? <TableParty state={state} account={account} onInventory={onOpenInventory}>{null}</TableParty>
      : <div className="party-grid">
        {players.map((player) => <HeroCard
          key={player.id}
          section={section}
          combatActive={combatActive}
          state={state}
          player={player}
          selected={player.id === selected?.id}
          turn={combatActive && turnId === player.id}
          accessible={accessibleHeroIds.includes(player.id)}
          owned={ownedHeroIds.includes(player.id)}
          status={statusByHero[player.id]}
          onSelect={() => { if (accessibleHeroIds.includes(player.id)) onSelect(player.id) }}
          onEdit={() => onEdit(player.id)}
          onOpenInventory={onOpenInventory}
        />)}
      </div>}
    <div className="party-summary">
      <section className="party-summary-card" aria-label="Задачи">
        <Target size={24} aria-hidden="true" />
        <div>
          <strong>{quests.length ? `${quests.length} ${plural(quests.length, 'задача', 'задачи', 'задач')}` : 'Задач нет'}{offers.length ? ` · ${offers.length} ${plural(offers.length, 'предложение', 'предложения', 'предложений')}` : ''}</strong>
          {leadQuest
            ? <p>{leadQuest.title}{leadQuest.clock && leadQuest.clock.max > 0 ? ` · ${localizedQuestClockLabel(leadQuest.clock.label).toLocaleLowerCase('ru')}: ${leadQuest.clock.current} из ${leadQuest.clock.max}` : ''}</p>
            : <p>Отряд ещё не взял ни одной задачи.</p>}
          <button type="button" className="party-link game-action is-primary is-next is-compact" onClick={onOpenJournal}>Открыть задачи</button>
        </div>
      </section>
    </div>
  </section>
}
