import { useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import type { GuardCase, GuardCaseOption, GuardInquiry } from './types'
import type { CommandOutcome } from './useGameSession'
import { guardLabels, guardOptionAvailable, optionPrice, type InquiryAnswer } from './guard-inquiry'
import { lootPriceLabel } from './loot-panel-rules.mjs'
import { SituationalSlot } from './dungeon-map-parts'
import './guard-inquiry.css'

const coins = (cp: number) => lootPriceLabel(cp) || '0 мм'
function term(minutes: number) {
  const hours = Math.floor(minutes / 60)
  return [hours && hours + ' ч', minutes % 60 && minutes % 60 + ' мин'].filter(Boolean).join(' ') || '0 мин'
}

function optionAnswer(card: GuardCase, option: GuardCaseOption): InquiryAnswer | undefined {
  const resolution = option.id
  if (resolution === 'explain' || !guardOptionAvailable(card, option)) return
  if (resolution === 'fine' || resolution === 'bribe') return { resolution, cost: optionPrice(card, option)! }
  return { resolution }
}

function warning(answer: InquiryAnswer, card?: GuardCase) {
  switch (answer.resolution) {
    case 'fine': return 'Из вашего кошелька спишут ' + coins(answer.cost) + '.'
    case 'bribe': return 'Если страж примет взятку, вы заплатите ' + coins(answer.cost) + '. При отказе деньги останутся у вас, но розыск усилится.'
    case 'surrender': return 'Вас заключат под стражу на ' + term(card!.custody_minutes) + '. До освобождения обычные действия недоступны.'
    case 'escape': return 'Нужна проверка Атлетики. Попытка одна. При неудаче вы останетесь в камере, при успехе розыск усилится.'
    case 'withdraw': return 'Вы покинете место опроса. Стража объявит вас в розыск за побег.'
  }
}

export function GuardInquiryPanel({ inquiry, guard, witness, additional, card, open, onToggle, onClose, busy, onAnswer, outcome, embedded }: {
  embedded?: boolean
  inquiry?: GuardInquiry
  guard?: string
  witness?: string
  additional?: { name: string; testimony: string }
  card?: GuardCase
  outcome?: string
  open: boolean
  onToggle: (id: string) => void
  onClose: () => void
  busy: boolean
  onAnswer: (key: string, answer: InquiryAnswer) => Promise<CommandOutcome>
}) {
  const [draft, setDraft] = useState('')
  const [confirm, setConfirm] = useState<InquiryAnswer>()
  const [error, setError] = useState('')
  const key = card?.key ?? inquiry?.key
  if (!key) return null
  const custody = card?.phase === 'custody'
  const explanation = card?.options.find(o => o.id === 'explain')
  const allowExplain = !card || (explanation && guardOptionAvailable(card, explanation))
  const canAnswer = /\p{L}/u.test(draft) && !confirm && !busy
  const send = async (answer: InquiryAnswer) => {
    if (busy) return
    setError('')
    setConfirm(undefined)
    const result = await onAnswer(key, answer)
    if (!result.ok) setError(result.error)
  }
  const options = card?.options.filter(o => o.id !== 'explain' && Object.hasOwn(guardLabels, o.id)) ?? []
  const hearing = card?.venue === 'court'
  const label = custody ? 'В камере' : hearing ? 'Заседание суда' : inquiry ? 'Опрос стражи' : 'Личный розыск'
  const testimony = inquiry && <div className="guard-testimony">
    <p>{inquiry.question}</p>
    <blockquote><strong>{witness}</strong><p>{inquiry.testimony}</p></blockquote>
    {additional && <blockquote><strong>{additional.name}</strong><p>{additional.testimony}</p></blockquote>}
  </div>
  const remaining = card?.remaining_minutes ?? card?.custody_minutes ?? 0
  const panel = <section className="guard-panel guard-inquiry" data-phase={card?.phase} aria-label={label} aria-live="polite">
      {custody ? <>
        <header><span><small>Под стражей</small><strong>{remaining ? 'Осталось ' + term(remaining) : 'Срок истёк'}</strong></span></header>
        <p>Пока вы в камере, ходить по карте нельзя. Остальные герои продолжают игру. Если отбыть срок, время для отряда не изменится.</p>
      </> : inquiry ? <>
        <header><span><small>{inquiry.kind === 'theft' ? 'Подозрение в краже' : 'Нападение'}</small><strong>{hearing ? 'Заседание суда' : guard}</strong></span></header>
        {testimony}
      </> : <><header><strong>{label}</strong></header><p>{card?.guard_name ? 'На посту — ' + card.guard_name + '.' : 'В этом крае вас разыскивает стража.'}</p></>}
      {card?.searched && !custody && <div className="guard-evidence">
        <strong>Результат обыска</strong>
        {card.evidence.length ? <ul>{card.evidence.map((line, i) => <li key={i}>{line}</li>)}</ul> : <p>Краденых вещей не нашли.</p>}
      </div>}
      {card && <div className="guard-terms">
        <span>В кошельке <b>{coins(card.balance_cp)}</b></span>
        {card.level > 0 && <span>Ваш розыск <b>{card.level}</b></span>}
      </div>}
      {outcome && <p className="guard-result" role="status">{outcome}</p>}
      {confirm ? <div className="guard-confirm">
        <p>{warning(confirm, card)}</p>
        <div className="guard-actions">
          <button type="button" className="game-action is-compact" disabled={busy} onClick={() => setConfirm(undefined)}>Отмена</button>
          <button type="button" className="game-action is-primary is-compact" disabled={busy} onClick={() => void send(confirm)}>
            {confirm.resolution === 'withdraw' || confirm.resolution === 'escape' ? 'Подтвердить побег'
              : confirm.resolution === 'surrender' ? 'Подтвердить арест' : 'Подтвердить сумму'}
          </button>
        </div>
      </div> : <>
        {inquiry && allowExplain && <form onSubmit={event => {
          event.preventDefault()
          if (canAnswer) void send({ resolution: 'explain', explanation: draft })
        }}>
          <label>Ваше объяснение (до 500 знаков)
            <textarea rows={2} maxLength={500} placeholder="Расскажите, что произошло" value={draft} disabled={busy}
              onChange={event => setDraft(event.target.value)} />
          </label>
          <button type="submit" className="game-action is-primary is-compact" disabled={!canAnswer}>Объясниться</button>
        </form>}
        {card && options.length > 0 && <div className="guard-actions" role="group" aria-label="Решение по делу">
          {options.map(option => {
            const answer = optionAnswer(card, option)
            if (!answer) {
              const price = optionPrice(card, option)
              if (option.id === 'search' && card.searched) return null
              if (!option.reason) return null
              return <small key={option.id}>{price && price > card.balance_cp ? option.summary + ' · ' + coins(price) + '. ' : ''}{option.reason}.</small>
            }
            return <button key={option.id} type="button" data-resolution={option.id}
              className="game-action is-compact" disabled={busy} title={option.summary}
              onClick={() => warning(answer, card) ? setConfirm(answer) : void send(answer)}>
              {option.id === 'bribe' ? 'Взятка' : guardLabels[option.id]}{'cost' in answer ? ' · ' + coins(answer.cost) : ''}
            </button>
          })}
        </div>}
        {inquiry && !hearing && <div className="guard-inquiry-flight">
          <p id="guard-flight-warning">Отход дальше трёх клеток от стража считается побегом и может усилить ваш розыск.</p>
          {inquiry.escape_to ? <button type="button" className="game-action is-compact" disabled={busy}
            aria-describedby="guard-flight-warning" onClick={() => setConfirm({ resolution: 'withdraw' })}>Сбежать</button>
            : <strong>Сейчас пути для побега нет.</strong>}
        </div>}
      </>}
      {error && <p role="alert">{error}</p>}
    </section>
  if (embedded) return panel
  return <SituationalSlot id="inquiry" label={label} icon={<ShieldAlert size={14} />} open={open}
    onToggle={id => { setConfirm(undefined); onToggle(id) }} onClose={() => { setConfirm(undefined); onClose() }}>
    {panel}
  </SituationalSlot>
}
