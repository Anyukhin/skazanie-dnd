import { useMemo, useRef, useState } from 'react'
import { Clock3, Compass, Flag, Map as MapIcon, MapPin, Navigation, Route, ScrollText } from 'lucide-react'
import type { GameState, WorldMapLocation } from './types'
import { KIND_LABELS, ROUTE_LABELS, currentWorldLocation, routeDanger, shortestRoute, travelProposalText } from './world-travel'
import { CityOverviewView } from './CityOverviewView'
import { WorldMapCanvas } from './WorldMapCanvas'
import { TownView } from './WorldMapArt'
import './world-map.css'

const plural = new Intl.PluralRules('ru')

function countLabel(value: number, one: string, few: string, many: string) {
  const form = plural.select(value)
  return `${value} ${form === 'one' ? one : form === 'few' ? few : many}`
}

export function WorldMapView({ state, busy, onTravel }: { state: GameState; busy: boolean; onTravel: (action: string) => void }) {
  const map = state.worldMap
  const [selectedId, setSelectedId] = useState('')
  const [pan, setPan] = useState<{ x: number; y: number } | null>(null)
  const inspector = useRef<HTMLElement>(null)
  const sheet = useRef<HTMLElement>(null)
  const [cityLocationId, setCityLocationId] = useState('')
  const current = currentWorldLocation(state)
  // Счётчик, рисунок и поиск пути используют одну видимую сеть.
  const { knownLocations, byId, routes } = useMemo(() => {
    const knownLocations = map?.locations.filter(location => location.known || location.visited || location.id === current?.id) ?? []
    const byId = new Map(knownLocations.map(location => [location.id, location]))
    const routes = map?.routes.filter(item => item.discovered && byId.has(item.from) && byId.has(item.to)) ?? []
    return { knownLocations, byId, routes }
  }, [map, current?.id])
  if (!map) return <section className="world-map-empty"><Compass size={40}/><h1>Карта мира составляется</h1><p>Хранитель мира ещё связывает места этой кампании с географией.</p></section>

  const cityLocation = byId.get(cityLocationId)
  if (cityLocation?.cityOverview) return <CityOverviewView key={cityLocation.id} campaignName={state.campaign} location={cityLocation} onBack={() => setCityLocationId('')}/>

  const selected = byId.get(selectedId) ?? current
  const route = shortestRoute(current?.id ?? '', selected?.id ?? '', routes)
  const routeIds = new Set(route.routes.map(item => item.id))
  const routeNames = route.locationIds.map(id => byId.get(id)!.name)
  const segmentCount = route.routes.length
  const regionName = (id: string) => map.regions.find(region => region.id === id)?.name ?? 'Неизведанный регион'
  const neighbours = new Set(routes.filter(item => item.from === current?.id || item.to === current?.id)
    .map(item => item.from === current?.id ? item.to : item.from))
  const placeRank = (place: WorldMapLocation) => place.id === current?.id ? 0 : neighbours.has(place.id) ? 1 : place.visited ? 2 : 3
  const placeList = [...knownLocations].sort((a, b) => placeRank(a) - placeRank(b) || a.name.localeCompare(b.name, 'ru'))
  const combatActive = state.mechanics?.combat?.active === true
  const travelBlocked = busy || combatActive || !current

  function select(id: string, fromList = false) {
    setSelectedId(id)
    setPan(null)
    if (inspector.current) inspector.current.scrollTop = 0
    if (fromList) {
      // На телефоне указатель находится под картой. Возвращаем на экран
      // карту и начало маршрута, а клавиатуру — к выбранному месту.
      if (sheet.current) sheet.current.scrollTop = 0
      inspector.current?.querySelector('h2')?.focus({ preventScroll: true })
    }
  }

  function proposeTravel() {
    if (!selected || !current || selected.id === current.id || !segmentCount || travelBlocked) return
    onTravel(travelProposalText(current, selected, routeNames))
  }

  return <section className="world-map-page atlas" ref={sheet}>
    <header className="world-map-header">
      <div>
        <h1>{map.name}</h1>
        {current && <p className="atlas-origin"><Flag size={16}/>Место отряда — {current.name}</p>}
      </div>
      <div className="atlas-stats">
        <span><MapPin size={16}/>{countLabel(knownLocations.length, 'место', 'места', 'мест')}</span>
        <span><Route size={16}/>{countLabel(routes.length, 'путь', 'пути', 'путей')}</span>
        {state.weather?.indicator && <span title={state.weather.weather_summary}><Clock3 size={16}/>{state.weather.indicator}</span>}
      </div>
    </header>

    <div className="world-map-layout">
      <WorldMapCanvas map={map} campaign={state.campaign} byId={byId} routes={routes} routeIds={routeIds}
        current={current} selected={selected} pan={pan} setPan={setPan} onSelect={select}/>

      <aside className="world-map-aside" aria-label="Места карты" ref={inspector}>
        <section className="atlas-detail" aria-label="Выбранное место">
          {!current && <p role="status">Место отряда не найдено на карте. Обновите кампанию или обратитесь к мастеру.</p>}
          {selected && <>
            <div className="atlas-place-type">
              {KIND_LABELS[selected.kind]}
              <strong>{selected.id === current?.id ? 'Здесь отряд' : selected.visited ? 'Посещено' : 'Известно по карте'}</strong>
            </div>
            <h2 tabIndex={-1} aria-live="polite">{selected.name}</h2>
            <p className="atlas-region">{regionName(selected.regionId)}</p>
            {current && selected.id !== current.id && <div className="atlas-itinerary" aria-live="polite">
              {segmentCount > 0 ? <>
                <div className="atlas-distance">
                  <strong>{countLabel(segmentCount, 'участок', 'участка', 'участков')}</strong>
                  <span>Опасность {routeDanger(route.routes)}</span>
                </div>
                <ol aria-label="Выбранный путь" className={segmentCount === 1 ? 'atlas-direct' : undefined}>
                  {routeNames.map((name, index) => <li key={route.locationIds[index]}>
                    {name}
                    {route.routes[index] && <small>{ROUTE_LABELS[route.routes[index].kind]}</small>}
                  </li>)}
                </ol>
                <button type="button" className="travel-button" disabled={travelBlocked} onClick={proposeTravel}>
                  <Navigation size={17}/>{combatActive ? 'Сначала завершите бой'
                    : busy ? 'Сначала завершите текущее действие'
                    : 'Предложить отряду этот путь'}
                </button>
                <small>{combatActive ? 'Во время боя переход недоступен.'
                  : segmentCount > 1 ? 'Отряд голосует за весь маршрут до цели.'
                    : 'Переход начнётся после решения отряда.'}</small>
              </> : <p>Путь из «{current.name}» пока не открыт. Выберите другое место.</p>}
            </div>}
            {!map.backgroundImage && !selected.cityOverview && <TownView place={selected}
              biome={map.regions.find(region => region.id === selected.regionId)?.biome}/>}
            <p className="atlas-summary">{selected.summary || 'Об этом месте пока известно немного.'}</p>
            {selected.cityOverview && <button type="button" className="city-overview-open" onClick={() => setCityLocationId(selected.id)}>
              <MapIcon size={18}/>Открыть план города · {countLabel(selected.cityOverview.districts.length, 'район', 'района', 'районов')}
            </button>}
            {selected.history && <details key={selected.id + '-history'}><summary>История места</summary><p>{selected.history}</p></details>}
            {!!selected.storyHooks?.length && <details key={selected.id + '-hooks'}>
              <summary>Сюжетные зацепки</summary>
              <ul>{selected.storyHooks.map((hook, index) => <li key={index}>{hook}</li>)}</ul>
            </details>}
          </>}
        </section>

        <section className="world-map-places" aria-labelledby="world-map-places-title">
          <h3 id="world-map-places-title">Известные места</h3>
          <ul>{placeList.map(location => {
            const here = location.id === current?.id
            const chosen = location.id === selected?.id
            return <li key={location.id}>
              <button type="button" className={`${here ? 'current' : ''} ${chosen ? 'selected' : ''} ${location.visited ? 'visited' : ''}`}
                aria-pressed={chosen} onClick={() => select(location.id, true)}>
                <i className="place-marker" aria-hidden="true"/>
                <span><strong>{location.name}</strong><small>{regionName(location.regionId)}</small></span>
                <em>{here ? 'отряд здесь' : chosen ? 'выбрано' : neighbours.has(location.id) ? 'рядом' : location.visited ? 'посещено' : 'известно'}</em>
              </button>
            </li>
          })}</ul>
        </section>
        <section className="atlas-reference">
          <details><summary>Об этом мире</summary><p>{state.campaignConcept?.worldSummary ?? 'Известные земли, дороги и места этой истории.'}</p></details>
          <details>
            <summary><ScrollText size={16}/>Летопись мира</summary>
            <p>{state.campaignConcept?.worldHistory ?? state.campaignConcept?.worldSummary ?? 'Летопись будет дополняться по мере развития кампании.'}</p>
          </details>
          <details>
            <summary>Условные обозначения</summary>
            {Object.entries(ROUTE_LABELS).map(([kind, label]) => <span className="atlas-key" key={kind}><i className={kind}/>{label}</span>)}
          </details>
        </section>
      </aside>
    </div>
  </section>
}
