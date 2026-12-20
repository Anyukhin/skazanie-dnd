import { useEffect, useState } from 'react'
import { Compass, Map, MapPin, Navigation, Sparkles, X } from 'lucide-react'
import type { GameState, WorldMapLocation } from './types'
import { ARRIVAL_WARNING, KIND_LABELS, currentWorldLocation, neighboringDestinations, travelProposalText, type TravelDestination } from './world-travel'
import { FateDialog } from './FateDialog'
import { sceneChapter } from './scene-chapter'

/**
 * Две карточки перехода между локациями поверх доски.
 *
 * `LeaveLocationPicker` — ответ на кнопку «Покинуть локацию». Раньше кнопка
 * сразу уводила отряд «куда-нибудь»: Архитектор придумывал промежуточную
 * дорогу, и игрок видел ту же пустую карту. Теперь сначала спрашивается, куда
 * именно: соседи по карте мира с дорогой до них, «пусть решит Рассказчик» —
 * прежний путь, и переход к глобальной карте.
 *
 * `SceneTransitionBanner` — знак смены сцены. Сервер менял карту молча: новое
 * название мелким шрифтом в шапке, герой на клетке входа — и всё. Теперь смена
 * главы объявляется плашкой, которую нельзя не заметить, с тем, откуда и куда
 * пришёл отряд.
 */

export function travelDestinationsFor(state: Pick<GameState, 'scene' | 'worldMap'>): TravelDestination[] {
  return neighboringDestinations(state)
}

export function LeaveLocationPicker({ state, busy, onTravel, onNarratorDecides, onOpenWorldMap, onClose }: {
  state: GameState
  busy: boolean
  /** Отряд назвал место: текст в формате глобальной карты. */
  onTravel: (action: string) => void
  /** Прежний путь — уйти, не называя места. */
  onNarratorDecides: () => void
  onOpenWorldMap?: () => void
  onClose: () => void
}) {
  const current = currentWorldLocation(state)
  const destinations = travelDestinationsFor(state)
  const from = state.scene.location || state.scene.title
  const [picked, setPicked] = useState(destinations[0]?.location.id)
  const selected = destinations.find(destination => destination.location.id === picked)
  return <FateDialog scene="road" title="Куда отправиться" onCancel={onClose}>
    <h1>Куда отправиться?</h1>
    <p>Сейчас отряд в локации «{from}».</p>
    {destinations.length > 0
      ? <ul className="fate-roads">
        {destinations.map(({ location, danger }) => <li key={location.id}>
          <button type="button" disabled={busy} aria-pressed={selected?.location.id === location.id}
            onClick={() => setPicked(location.id)}>
            <DestinationIcon kind={location.kind} />
            <span>{location.name}<small>{KIND_LABELS[location.kind]}{location.visited ? ' · посещено' : ''}</small></span>
            <small>Опасность {danger}</small>
          </button>
        </li>)}
      </ul>
      : <p>Из этого места ещё не известно ни одной дороги. Путь может выбрать Рассказчик.</p>}
    <p>{ARRIVAL_WARNING}</p>
    <footer>
      {destinations.length > 0 && <button className="game-action is-primary" disabled={busy || !current || !selected}
        onClick={() => { if (!busy && current && selected) onTravel(travelProposalText(current, selected.location, selected.routeNames)) }}>
        <Compass size={17} />Предложить путь отряду
      </button>}
      <button className="fate-quiet" onClick={onClose}>Остаться</button>
    </footer>
    <small>Группа решает вместе. Если вы один, путь начнётся сразу.</small>
    <footer>
      <button className="game-action" disabled={busy} onClick={onNarratorDecides}><Sparkles size={16} />Пусть решит Рассказчик</button>
      {state.worldMap && onOpenWorldMap && <button className="game-action" disabled={busy} onClick={onOpenWorldMap}><Map size={16} />Глобальная карта</button>}
    </footer>
  </FateDialog>
}

function DestinationIcon({ kind }: { kind: WorldMapLocation['kind'] }) {
  if (kind === 'wilds' || kind === 'landmark') return <Compass size={16} />
  if (kind === 'ruin' || kind === 'dungeon' || kind === 'fortress') return <Navigation size={16} />
  return <MapPin size={16} />
}

export type SceneTransitionNotice = {
  /** Ключ смены сцены — чтобы плашка не повторялась на каждом опросе комнаты. */
  key: string
  chapter: number
  title: string
  location: string
  from: string
  minutes?: number
  kind?: WorldMapLocation['kind']
}

/**
 * Что изменилось между двумя снимками сцены. `null` — сцена та же или это
 * первая загрузка кампании, о которой объявлять нечего.
 */
export function sceneTransitionNotice(previous: GameState | null, next: GameState): SceneTransitionNotice | null {
  if (!previous || previous.sessionCode !== next.sessionCode) return null
  const previousKey = previous.scene.location_id ?? previous.scene.location
  const nextKey = next.scene.location_id ?? next.scene.location
  if (!previousKey || !nextKey || previousKey === nextKey) return null
  const location = next.worldMap?.locations.find((candidate) => candidate.id === next.scene.location_id)
    ?? next.worldMap?.locations.find((candidate) => candidate.name === next.scene.location)
  const travel = next.autonomy?.travel_history?.at(-1)
  const minutes = travel && travel.travel_id !== previous.autonomy?.travel_history?.at(-1)?.travel_id
    && travel.from === previous.scene.location && travel.to === next.scene.location ? travel.duration_minutes : undefined
  return {
    key: `${next.sessionCode}:${nextKey}:${next.adventure?.chapter ?? 0}`,
    minutes,
    chapter: next.adventure?.chapter ?? 0,
    title: next.scene.title,
    location: next.scene.location,
    from: previous.scene.location || previous.scene.title,
    kind: location?.kind,
  }
}

export function SceneTransitionBanner({ notice, onClose }: { notice: SceneTransitionNotice; onClose: () => void }) {
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    setLeaving(false)
    const fade = window.setTimeout(() => setLeaving(true), 7_600)
    const close = window.setTimeout(onClose, 8_400)
    return () => { window.clearTimeout(fade); window.clearTimeout(close) }
  }, [notice.key, onClose])
  // Детерминированный Архитектор называет сцену «Глава N · Место» — это уже
  // сказано строкой выше, и повторять нечего. Авторский заголовок («Развилка
  // под зелёными знаками») — другое дело, его показываем.
  const subtitle = notice.title.replace(/^глава\s+\d+\s*[·:—-]\s*/iu, '').trim()
  const { number: chapter } = sceneChapter(notice.title, notice.chapter)
  return <section className={`scene-transition-banner${leaving ? ' leaving' : ''}`} role="status" aria-live="polite" onClick={onClose}>
    <button type="button" className="scene-transition-close" aria-label="Закрыть объявление о новой локации" onClick={onClose}><X size={14} /></button>
    <small>{chapter > 0 ? `Глава ${chapter} · ` : ''}Новая локация{notice.kind ? ` · ${KIND_LABELS[notice.kind]}` : ''}</small>
    <strong>{notice.location}</strong>
    {subtitle && subtitle !== notice.location && <em>{subtitle}</em>}
    <span><MapPin size={13} />из «{notice.from}»{notice.minutes != null && ` · ${notice.minutes} мин. в пути`}</span>
  </section>
}
