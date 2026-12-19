import { Fragment, useSyncExternalStore } from 'react'
import type { GameState, SceneDialogueOption } from './types'
import { bookmarkKey, citedOptions, readBookmark, saveBookmark, subscribeBookmarks } from './dialogue-evidence'
import { difficultyText } from './dialogue-check'
import { DIALOGUE_SKILL_LABELS } from './dialogue-roll'
import { DialogueEstimate } from './DialogueCheck'
import { ABILITY_LABELS } from './app-shared'
import './dialogue-evidence.css'

export function DialogueEvidence({ state, heroId, options, disabled, onChoose, compact }: {
  state: GameState
  heroId?: string
  options: SceneDialogueOption[]
  disabled: boolean
  onChoose: (option: SceneDialogueOption) => void
  compact?: boolean
}) {
  const key = bookmarkKey(state.sessionCode, heroId ?? '')
  const saved = useSyncExternalStore(subscribeBookmarks, () => readBookmark(key), () => null)
  const records = state.dialogue_evidence
  if (!heroId || !records?.length) return null
  const { pinned, replies } = citedOptions(records, saved, options)
  return <details className="dialogue-evidence">
    <summary>{replies.length && !compact ? 'Сослаться на свидетельство' : 'Свидетельства'} · {pinned?.topic ?? records.length}</summary>
    {pinned && !compact && <section aria-label="Закреплённое свидетельство">
      <p>{pinned.text}</p>
      {replies.length === 0 && <small>Здесь пока нет связанной реплики.</small>}
      {replies.map(option => <Fragment key={option.id}>
        <button type="button" disabled={disabled}
          onClick={() => onChoose(option)}>
          {option.check && <small>[{DIALOGUE_SKILL_LABELS[option.check.skill] ?? 'Проверка'} · {difficultyText(option.check.dc)}] </small>}
          {option.label}
        </button>
        {option.check && <DialogueEstimate preview={option.check.preview} dc={option.check.dc}
          index={options.indexOf(option)} abilities={ABILITY_LABELS} />}
      </Fragment>)}
    </section>}
    {records.map(record => <div key={record.id}>
      <strong>{record.topic}</strong>
      {(compact || record !== pinned) && <p>{record.text}</p>}
      <button type="button" aria-pressed={record === pinned}
        onClick={() => saveBookmark(key, record === pinned ? null : record.id)}>
        {record === pinned ? 'Открепить' : 'Закрепить'}
      </button>
    </div>)}
  </details>
}
