import { useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { memoryTransportRequestInit } from './ai-client'
import { CombatLabBoard } from './CombatLabBoard'
import { useDialogEscape } from './app-shared'
import type { GameState, SerializedTacticalMap, WorldMapLocation } from './types'
import { BOARD_MAP_LIBRARY, locationOverviewFor, SCENE_ART_LIBRARY } from './scene-art'
import './map-import.css'
import './campaign-desk.css'

const boardLabels = { cave: 'Пещера', dungeon: 'Подземелье', tavern: 'Таверна', temple: 'Храм', village: 'Деревня' }
const sceneLabels = { building: 'Здание', temple: 'Храм', crypt: 'Склеп', cave: 'Пещера', forest: 'Лес', road: 'Дорога', settlement: 'Поселение', common: 'Путешествие' }

function MapLibrary({ places }: { places: { id: string; name: string }[] }) {
  const [query, setQuery] = useState('')
  const [source, setSource] = useState('Карта')
  const [url, setUrl] = useState('')
  const [zoom, setZoom] = useState(false)
  const [grid, setGrid] = useState(true)
  const [review, setReview] = useState(false)
  const items = useMemo(() => [
    ...places.flatMap(place => {
      const overview = locationOverviewFor(place.id)
      return overview ? [{ name: place.name, url: overview.url, type: 'Карта' }] : []
    }),
    ...Object.entries(BOARD_MAP_LIBRARY).map(([id, art]) => ({ name: boardLabels[id as keyof typeof boardLabels], url: art.url, type: 'Карта' })),
    ...Object.entries(SCENE_ART_LIBRARY).flatMap(([id, variants]) => variants.map((art, index) => ({
      name: sceneLabels[id as keyof typeof sceneLabels] + ' · ' + (index + 1), url: art.url, type: 'Фон',
    }))),
  ], [places])
  const matches = items.filter(item => (source === 'Обзор' || item.type === source)
    && (item.type + ' ' + item.name).toLowerCase().includes(query.trim().toLowerCase()))
  const current = matches.find(item => item.url === url) ?? matches[0]
  const reset = () => { setZoom(false); setReview(false) }
  return <div className="desk-pair">
    <div className="desk-sample">
      {current && <>
        <div className={zoom ? 'desk-image enlarged' : 'desk-image'}><img src={current.url} alt={current.name} /></div>
        {current.type === 'Карта' && grid && <div className="desk-grid" />}
        <div className="desk-caption">
          <h3>{current.name}</h3>
          <button className="game-action" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{zoom ? 'Вся сцена' : 'Приблизить'}</button>
        </div>
      </>}
    </div>
    <div className="desk-library">
      <h3>Библиотека ведущего</h3>
      <div className="desk-switch" role="group" aria-label="Источник">
        {['Карта', 'Фон', 'Обзор'].map(type => <button key={type} aria-pressed={type === source} onClick={() => { setSource(type); setQuery(''); reset() }}>{type}</button>)}
      </div>
      {!review && <>
        <input type="search" aria-label="Поиск ресурса" placeholder="Название или тип" value={query} onChange={event => { setQuery(event.target.value); reset() }} />
        <div className="desk-resources">{matches.map(item => <button key={item.url} aria-pressed={item === current} onClick={() => { setUrl(item.url); reset() }}>{source === 'Обзор' && item.type + ' · '}{item.name}</button>)}</div>
        {!current && <button className="game-action" onClick={() => setQuery('')}>Нет совпадений · Очистить поиск</button>}
      </>}
      {current?.type === 'Карта' && <label><input type="checkbox" checked={grid} onChange={event => setGrid(event.target.checked)} /> Показать сетку</label>}
      {current && <>
        {review && <p role="status">{current.type} «{current.name}». {current.type === 'Карта' ? 'При импорте в текущую сцену отряд окажется у входа. Во время боя замена недоступна.' : 'Фон служит иллюстрацией сцены и не задаёт расположение стен.'}</p>}
        <small>Просмотр образца не меняет кампанию.</small>
        <button className="game-action is-primary" onClick={() => setReview(!review)}>{review ? 'Назад к выбору' : 'Проверить замену'}</button>
      </>}
    </div>
  </div>
}

type ImportedLevel = { index: number; label: string; map: SerializedTacticalMap }
type PreviewResult = {
  location: { id: string; name: string; current: boolean }
  levels: ImportedLevel[]
  stats: Record<string, number>
  warnings: string[]
  source: { version: number; instances: number }
}

const STAT_LABELS: Array<[string, string]> = [
  ['floorCells', 'клеток пола'], ['walls', 'стен'], ['doors', 'дверей'], ['windows', 'окон'],
  ['rails', 'низких ограждений'], ['blockedCells', 'глухих клеток'], ['difficultCells', 'трудной местности'],
  ['props', 'предметов'], ['transitions', 'лестниц между этажами'],
]

/**
 * Предпросмотр рисует этаж целиком: туман войны — забота игроков, а ведущему
 * нужно увидеть всю карту до того, как её получат они.
 */
function revealedForPreview(map: SerializedTacticalMap): SerializedTacticalMap {
  const layers = map.layers as Record<string, unknown> | undefined
  return layers ? { ...map, layers: { ...layers, revealed: layers.present } } : map
}

/**
 * Импорт карты из TaleSpire. Ведущий вставляет строку слэба, смотрит этажи и
 * применяет их к выбранной локации. Вся геометрия считается сервером; окно
 * только показывает его ответ и отправляет подтверждение.
 */
export function MapImportModal({ code, locations, currentLocationId, currentLocationName, onApplied, onClose }: {
  code: string
  locations: WorldMapLocation[]
  currentLocationId: string
  currentLocationName: string
  onApplied: (result: { version?: number; state: GameState; message: string }) => Promise<void> | void
  onClose: () => void
}) {
  useDialogEscape(onClose)
  const [tool, setTool] = useState<'library'|'import'|'floor'|'layout'>('library')
  const [slab, setSlab] = useState('')
  const [locationId, setLocationId] = useState(currentLocationId)
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [levelIndex, setLevelIndex] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  // Один ключ на один предпросмотр: повторное нажатие «Применить» после сбоя
  // сети не создаст второго импорта.
  const applyKey = useRef('')
  // Перестройка по программе сцены (этап 8): описание места словами ведущего
  // и свой ключ на одну попытку — повтор после сбоя сети не перестроит дважды.
  const [description, setDescription] = useState('')
  const preserveLayout = tool === 'floor'
  const rebuildKeys = useRef({floor:'',layout:''})
  const rebuildMode = preserveLayout ? 'floor' : 'layout'

  const options = useMemo(() => {
    const others = locations.filter((location) => location.id !== currentLocationId && location.known)
    return [{ id: currentLocationId, name: `${currentLocationName || 'Текущая сцена'} — текущая сцена` }, ...others.map((location) => ({ id: location.id, name: location.name }))]
  }, [locations, currentLocationId, currentLocationName])

  const request = async (mode: 'preview' | 'apply') => {
    const response = await fetch(`/api/campaigns/${encodeURIComponent(code)}/map-import`, memoryTransportRequestInit({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, slab, location_id: locationId, ...(mode === 'apply' ? { idempotency_key: applyKey.current } : {}) }),
    }))
    const body = await response.json().catch(() => null) as Record<string, unknown> | null
    if (!response.ok || !body) throw new Error(String(body?.error || 'Не удалось разобрать слэб'))
    return body
  }

  const runPreview = async () => {
    setBusy(true)
    setError('')
    setDone('')
    try {
      const body = await request('preview') as unknown as PreviewResult
      setPreview(body)
      setLevelIndex(body.levels.some((level) => level.index === 0) ? 0 : body.levels[0]?.index ?? 0)
      applyKey.current = `map-import:${crypto.randomUUID()}`
    } catch (reason) {
      setPreview(null)
      setError(reason instanceof Error ? reason.message : 'Не удалось разобрать слэб')
    } finally {
      setBusy(false)
    }
  }

  const apply = async () => {
    if (!preview) return
    setBusy(true)
    setError('')
    try {
      const body = await request('apply')
      const state = body.state as GameState | undefined
      if (!state) throw new Error('Сервер не вернул состояние кампании')
      const message = body.applied_to_scene === true
        ? `Карта «${preview.location.name}» применена к текущей сцене`
        : `Карта «${preview.location.name}» сохранена: она включится, когда отряд туда придёт`
      await onApplied({ version: typeof body.version === 'number' ? body.version : undefined, state, message })
      setPreview(null)
      setSlab('')
      setDone(message)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось применить карту')
    } finally {
      setBusy(false)
    }
  }

  const rebuild = async () => {
    setBusy(true)
    setError('')
    setDone('')
    rebuildKeys.current[rebuildMode] ||= `map-rebuild:${crypto.randomUUID()}`
    try {
      const response = await fetch(`/api/campaigns/${encodeURIComponent(code)}/map-import`, memoryTransportRequestInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'rebuild', text: description, preserve_layout: preserveLayout, idempotency_key: rebuildKeys.current[rebuildMode] }),
      }))
      const body = await response.json().catch(() => null) as Record<string, unknown> | null
      if (!response.ok || !body) throw new Error(String(body?.error || 'Не удалось перестроить карту'))
      const state = body.state as GameState | undefined
      if (!state) throw new Error('Сервер не вернул состояние кампании')
      const warnings = Array.isArray(body.warnings) ? body.warnings.map(String) : []
      const refreshed = body.preserve_layout === true
      const message = refreshed
        ? `Покрытия карты «${currentLocationName || 'текущей сцены'}» обновлены без изменения планировки`
        : `Карта «${currentLocationName || 'текущей сцены'}» перестроена по описанию${warnings.length ? `; не встало: ${warnings.length}` : ''}`
      await onApplied({ version: typeof body.version === 'number' ? body.version : undefined, state, message })
      rebuildKeys.current[rebuildMode] = ''
      setDone(message)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось перестроить карту')
    } finally {
      setBusy(false)
    }
  }

  const level = preview?.levels.find((entry) => entry.index === levelIndex) ?? preview?.levels[0]
  const target = options.find((option) => option.id === locationId)
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal map-import-modal" role="dialog" aria-modal="true" aria-labelledby="map-import-title" onMouseDown={(event) => event.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Закрыть карты и изображения" title="Закрыть"><X size={19} /></button>
        <h2 id="map-import-title">Карты и изображения</h2>
        <nav className="desk-switch" aria-label="Работа с картой">
          {([['library','Образцы'],['import','Импорт TaleSpire'],['floor','Покрытия'],['layout','Планировка']] as const).map(([id,title]) =>
            <button type="button" key={id} disabled={busy} aria-pressed={tool===id} onClick={()=>{
              if (id===tool) return
              setTool(id);setError('');setDone('')
            }}>{title}</button>)}
        </nav>
        {tool==='library' && <MapLibrary places={options} />}
        {tool==='import' && <>
        <h3>Карта из TaleSpire</h3>
        <p className="modal-note">Приближённая тактическая схема. Точная конструкция здания не сохраняется: форма и высота крыши, арки и часть проёмов могут отличаться от оригинала. Для создания карты по описанию откройте «Планировка».</p>
        <p>В TaleSpire включите строительство, выделите область вместе с полом и нажмите Ctrl+C. Вставьте строку сюда: сервер разберёт этажи, стены, двери и предметы и нарисует их нашими тайлами.</p>
        <label className="map-import-field">
          <span>Локация</span>
          <select value={locationId} onChange={(event) => { setLocationId(event.target.value); setPreview(null) }} disabled={busy}>
            {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </label>
        <label className="map-import-field">
          <span>Слэб</span>
          <textarea value={slab} onChange={(event) => { setSlab(event.target.value); setPreview(null) }} rows={4} spellCheck={false} placeholder="H4sIAAAAAAAA…" disabled={busy} />
        </label>
        <div className="map-import-actions">
          <button className="game-action" type="button" onClick={() => { void runPreview() }} disabled={busy || !slab.trim() || !target}>{busy && !preview ? 'Разбираем…' : 'Предпросмотр'}</button>
          {preview && <button type="button" className="game-action" disabled={busy} onClick={() => setPreview(null)}>Закрыть предпросмотр</button>}
        </div>
        </>}
        {(tool==='floor'||tool==='layout') && <section className="map-import-rebuild" aria-labelledby="map-rebuild-title">
          <h3 id="map-rebuild-title">{preserveLayout?'Покрытия':'Планировка'} · {currentLocationName||'Текущая сцена'}</h3>
          <p>{preserveLayout?'Обновить только покрытия, сохранить планировку, двери, этажи, позиции героев и NPC и туман войны.':'Перестройка заменит геометрию сцены по описанию.'} Во время боя или открытой проверки изменение недоступно.</p>
          <label className="map-import-field">
            <span>Описание места (необязательно)</span>
            <textarea value={description} onChange={(event) => { setDescription(event.target.value); rebuildKeys.current = {floor:'',layout:''} }} rows={3} maxLength={2000} placeholder="В центре — общий навес, к реке ведут три настила…" disabled={busy} />
          </label>
          <div className="map-import-actions">
            <button className="game-action" type="button" onClick={() => { if (window.confirm(preserveLayout ? 'Обновить покрытия текущей сцены?' : 'Заменить планировку текущей сцены?')) void rebuild() }} disabled={busy}>{busy ? (preserveLayout ? 'Обновляем покрытия…' : 'Перестраиваем…') : preserveLayout ? 'Обновить покрытия' : 'Перестроить карту'}</button>
          </div>
        </section>}
        {error && <p className="error-text" role="alert">{error}</p>}
        {done && <p className="map-import-done" role="status">{done}</p>}
        {tool==='import' && preview && <>
          <p className="modal-note">{preview.location.current
            ? 'Это карта текущей сцены: после применения отряд встанет у входа, а остальные — на ближайшие свободные клетки. Во время боя карту заменить нельзя.'
            : 'Карта включится, когда отряд придёт в эту локацию. Прежние этажи локации заменятся.'}</p>
          <div className="map-import-levels" role="tablist" aria-label="Этажи карты">
            {preview.levels.map((entry) => <button key={entry.index} type="button" role="tab" aria-selected={entry.index === level?.index} className={entry.index === level?.index ? 'active' : ''} onClick={() => setLevelIndex(entry.index)}>{entry.label}</button>)}
          </div>
          {level && <div className="map-import-preview"><CombatLabBoard key={`${preview.location.id}:${level.index}`} map={revealedForPreview(level.map)} cells={[]} actors={[]} preview /></div>}
          <ul className="map-import-stats">
            {STAT_LABELS.filter(([key]) => (preview.stats[key] ?? 0) > 0).map(([key, label]) => <li key={key}><b>{preview.stats[key]}</b> {label}</li>)}
          </ul>
          {preview.warnings.length > 0 && <ul className="map-import-warnings">{preview.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
          <div className="map-import-actions">
            <button type="button" className="primary game-action is-primary" onClick={() => { if (window.confirm(`Заменить планировку локации «${preview.location.name}» по предпросмотру?`)) void apply() }} disabled={busy || !target}>{busy ? 'Применяем…' : `Применить к «${target?.name.replace(/ — текущая сцена$/u, '') ?? preview.location.name}»`}</button>
          </div>
        </>}
      </div>
    </div>
  )
}
