import { useEffect, useRef, useState } from 'react'
import { coordinate, sharedAnswers, streetAnswers, type AdviceRequest, type Answer } from './dialogue-advice'
import type { GameState } from './types'
import './dialogue-advice.css'

type Companion = { id: string; character?: string; name?: string; online?: boolean }
type Props = { campaign: string; actor: string; players: readonly Companion[] }

function heroName(hero: Companion) {
  return hero.character || hero.name || 'Спутник'
}

function useAdvice(campaign: string, actor: string, polling: boolean | string) {
  const [requests, setRequests] = useState<AdviceRequest[]>([])
  const [closedId, setClosedId] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const serial = useRef(0)
  useEffect(() => {
    if (!polling || pending || closedId === polling) return
    let stopped = false
    let timer: number
    async function read() {
      const current = ++serial.current
      try {
        const list = await coordinate(campaign, actor, { action: 'dialogue' })
        if (!stopped && current === serial.current) {
          setRequests(list)
          if (typeof polling === 'string' && !list.some(r => r.id === polling)) setClosedId(polling)
        }
      } catch {
        if (!stopped && current === serial.current) setRequests([])
      }
      if (!stopped) timer = window.setTimeout(read, 3000)
    }
    void read()
    return () => { stopped = true; clearTimeout(timer) }
  }, [campaign, actor, polling, pending, closedId])

  async function send(command: Parameters<typeof coordinate>[2]) {
    const current = ++serial.current
    setPending(true)
    setError('')
    try {
      const list = await coordinate(campaign, actor, command)
      if (current === serial.current) setRequests(list)
      return list
    } catch {
      setError('Совет недоступен. Проверьте связь и доступ к общим ответам.')
    } finally {
      setPending(false)
    }
  }
  return { requests, pending, send, error, closedId }
}

// Уличный разговор живёт в iframe. Оба вида беседы используют тот же протокол.
type DialogueProps = Props & { npc: string; world?: boolean; options?: Answer[]; disabled?: boolean }

export function DialogueAdvice(props: DialogueProps) {
  const { campaign, actor, npc, players, world, options, disabled } = props
  const companions = players.filter(p => p.id !== actor && p.online !== false)
  const answers = world ? streetAnswers : options ?? []
  if (!companions.length || !answers.length || disabled) return null
  return <AskAdvice key={JSON.stringify([campaign, actor, npc])} campaign={campaign} actor={actor}
    npc={npc} players={companions} options={answers} />
}

function showReply(button: HTMLButtonElement, optionId: string) {
  const panel = button.closest('.cinematic-actions')
  const target = Array.from(panel?.querySelectorAll<HTMLButtonElement>('button[data-dialogue-option]') ?? [])
    .find(reply => reply.dataset.dialogueOption === optionId && !reply.disabled && reply.getClientRects().length > 0)
  if (!target || target.closest('[inert], [hidden], [aria-hidden="true"]')) return
  target.focus({ preventScroll: true })
  if (target.matches(':focus')) target.scrollIntoView({ block: 'center', inline: 'nearest' })
}

function AskAdvice({ campaign, actor, npc, players: companions, options: answers }: Props & { npc: string; options: Answer[] }) {
  const [id, setId] = useState('')
  const { requests, pending, send, error, closedId } = useAdvice(campaign, actor, id)
  const session = useRef<{ id?: string }>({})
  useEffect(() => {
    const current = session.current
    return () => {
      session.current = {}
      if (current.id) void coordinate(campaign, actor, { action: 'dismiss', id: current.id }).catch(() => {})
    }
  }, [campaign, actor, npc])
  useEffect(() => {
    if (closedId === session.current.id) session.current.id = undefined
  }, [closedId])
  const request = requests.find(r => r.id === id && r.actor_id === actor && r.npc_id === npc)
  const helper = companions.find(p => p.id === request?.helper_id)
  const choice = request && sharedAnswers(request, answers).find(o => o.id === request.option_id)
  async function ask(helper_id: string) {
    const current = session.current
    const list = await send({ action: 'ask', npc_id: npc, helper_id })
    const created = list?.find(r => r.actor_id === actor && r.npc_id === npc && r.helper_id === helper_id)
    if (!created) return
    if (session.current !== current) {
      void coordinate(campaign, actor, { action: 'dismiss', id: created.id }).catch(() => {})
      return
    }
    current.id = created.id
    setId(created.id)
  }
  return <section className="dialogue-advice" aria-label="Совет спутника">
    {request && helper ? <>
      <span role="status">{choice ? `${heroName(helper)} советует ответить «${choice.label}»` : `Ждём совета · ${heroName(helper)}`}</span>
      {choice && <button type="button" className="advice-show" onClick={event => showReply(event.currentTarget, choice.id)}>
        Показать реплику
      </button>}
      <button type="button" disabled={pending} onClick={async () => {
        if (await send({ action: 'dismiss', id })) {
          session.current.id = undefined
          setId('')
        }
      }}>{choice ? 'Отклонить совет' : 'Отменить просьбу'}</button>
    </> : <>
      {id && id === closedId && <small role="status">Просьба о совете закрыта.</small>}
      {companions.map(p => <button key={p.id} type="button" disabled={pending} onClick={() => void ask(p.id)}>
        Спросить совета · {heroName(p)}
      </button>)}
      <small>Спутник увидит только общие ответы. Решаете вы.</small>
    </>}
    {error && <small role="alert">{error}</small>}
  </section>
}

export function AdviceInbox({ campaign, actor, players, state }: Props & { state: GameState }) {
  const { requests, pending, send, error } = useAdvice(campaign, actor, true)
  const incoming = requests.filter(r => r.helper_id === actor)
  if (!incoming.length) return null
  return <div className="advice-stack">{incoming.map(r => {
    const speaker = players.find(p => p.id === r.actor_id)
    const npc = state.scene_npcs?.find(p => p.id === r.npc_id)
    const options = sharedAnswers(r, state.scene_dialogues?.[r.npc_id]?.options ?? streetAnswers)
    if (!speaker || !options.length) return null
    return <aside key={r.id} className="advice-inbox" aria-label="Просьба о совете">
      <strong>{heroName(speaker)} просит совета</strong>
      <small>{npc?.name ?? 'Разговор с жителем'} · Вы только подсказываете</small>
      <div className="advice-options" role="group" aria-label="Общие ответы">
        {options.map(o => <button type="button" key={o.id} disabled={pending} data-option-id={o.id}
          aria-pressed={r.option_id === o.id} onClick={() => void send({ action: 'suggest', id: r.id, option_id: o.id })}>{o.label}</button>)}
      </div>
      <div className="advice-controls">
        {r.option_id && <button type="button" disabled={pending} onClick={() => void send({ action: 'suggest', id: r.id, option_id: null })}>Отозвать совет</button>}
        <button type="button" disabled={pending} onClick={() => void send({ action: 'dismiss', id: r.id })}>Отказаться</button>
      </div>
      {error && <small role="alert">{error}</small>}
    </aside>
  })}</div>
}
