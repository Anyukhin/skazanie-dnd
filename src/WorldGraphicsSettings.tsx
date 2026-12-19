import { useEffect, useState } from 'react'
import { defaultGraphics, observeGraphics, readGraphics, saveGraphics, type WorldGraphics } from './world-graphics'
import './world-graphics.css'
import './preferences-media.css'

const distances = { near: '180 м', standard: '720 м', far: '1 400 м', world: 'Весь мир' }

const occlusionLevels = { 0: 'Выкл.', 0.6: 'Мягкое', 1: 'Обычное', 1.5: 'Насыщенное' }

const grassSteps: WorldGraphics['grassRange'][] = [32, 80, 160, 320, 720, 1400, 2600]
const distanceSteps: WorldGraphics['distance'][] = ['near', 'standard', 'far', 'world']
const detailSteps: WorldGraphics['detail'][] = [0.65, 1, 1.6, 2.5]
const rangeLabel = (value: number) => value === 2600 ? 'Весь мир' : value.toLocaleString('ru-RU') + ' м'

export function WorldGraphicsSettings({ compare = false }: { compare?: boolean } = {}) {
  const [graphics, setGraphics] = useState(readGraphics)
  const [original] = useState(graphics)
  const [before, setBefore] = useState(false)
  const view = before ? original : graphics
  useEffect(() => observeGraphics(next => {
    setGraphics(next)
    setBefore(false)
  }), [])

  function slider<K extends 'grassRange' | 'distance' | 'detail'>(
    field: K, title: string, values: WorldGraphics[K][], format: (value: WorldGraphics[K]) => string,
  ) {
    const index = values.indexOf(graphics[field])
    const label = format(graphics[field])
    return <label className="media-setting-range">
      <span>{title}</span><output>{label}</output>
      <input type="range" min={0} max={values.length - 1} step={1} name={field}
        value={index} aria-label={title} aria-valuetext={label}
        style={{ '--progress': index * 100 / (values.length - 1) + '%' } as React.CSSProperties}
        onChange={event => saveGraphics({ ...graphics, [field]: values[event.currentTarget.valueAsNumber] })} />
    </label>
  }

  function choice<K extends Exclude<keyof WorldGraphics, 'fps'|'vegetationAA'>>(
    field: K, title: string, values: WorldGraphics[K][], format: (value: WorldGraphics[K]) => string,
  ) {
    return (
      <label className="world-graphics-row">
        {title}
        <select name={field} value={graphics[field]} onChange={event => {
          const value = values[event.currentTarget.selectedIndex]
          saveGraphics({ ...graphics, [field]: value })
        }}>
          {values.map(value => <option key={value} value={value}>{format(value)}</option>)}
        </select>
      </label>
    )
  }

  return (
    <>
      {compare && <section className="media-setting-layout" aria-label="Сравнение графики">
        <div className="media-setting-scene">
          <img src="/assets/scenes/road-01.webp" alt="" style={{
            filter: 'blur(' + [1.5, 0.65, 0.25, 0][detailSteps.indexOf(view.detail)] + 'px)',
          }} />
          <div className="media-setting-haze" style={{ height: ['95%', '58%', '32%', '0%'][distanceSteps.indexOf(view.distance)] }} />
          <div className="media-setting-grass" style={{ height: (28 + grassSteps.indexOf(view.grassRange) * 7) + '%' }} />
          <div className="media-setting-caption">
            <h3>{before ? 'Исходный вид' : 'Дорога через равнины'}</h3>
            <p>Трава до {view.grassRange === 2600 ? 'края мира' : rangeLabel(view.grassRange)} · Обзор {distances[view.distance]} · Детализация {multiplier(view.detail)}</p>
            <button type="button" className="game-action" aria-pressed={before}
              onClick={() => setBefore(!before)}>{before ? 'Вернуть мой вариант' : 'Показать исходный вид'}</button>
          </div>
        </div>
        <div className="media-setting-panel">
          <h3>Прорисовка</h3>
          {slider('grassRange', 'Дальность травы', grassSteps, rangeLabel)}
          {slider('distance', 'Дальность обзора', distanceSteps, value => distances[value])}
          {slider('detail', 'Дальность детализации', detailSteps, multiplier)}
          <small>Пример на иллюстрации приблизительный. Зелёная дымка обозначает дальность травы. Изменения сразу действуют в мире.</small>
        </div>
      </section>}
      <section className="world-graphics" aria-label="Графика открытого мира">
        <h3>{compare ? 'Растительность, свет и качество' : 'Графика открытого мира'}</h3>
        {!compare && choice('distance', 'Дальность обзора', distanceSteps, value => distances[value])}
        {!compare && choice('detail', 'Дальность детализации', detailSteps, multiplier)}
        <p aria-live="polite">
          {graphics.distance === 'world' && graphics.detail === 2.5
            ? 'Дома и обстановка видны во всех деталях до края региона. Дальняя растительность упрощена.'
            : 'Чтобы видеть дома и обстановку во всех деталях до края региона, выберите «Весь мир» и 2,5×.'}
        </p>
        {choice('density', 'Густота растительности', [0.5, 1, 1.5, 2], multiplier)}
        {!compare && choice('grassRange', 'Дальность травы', grassSteps, rangeLabel)}
        {choice('bladeRange', 'Объёмные травинки', [12,24,40,64], value=>value+' м')}
        {choice('vegetationRange', 'Деревья и кусты', [80,160,320,720,1400,2600],
          value=>value===2600?'Весь мир':value.toLocaleString('ru-RU')+' м')}
        <label className="world-graphics-row">
          Сглаживание травы и листвы
          <input type="checkbox" name="vegetationAA" checked={graphics.vegetationAA}
            onChange={event=>saveGraphics({...graphics,vegetationAA:event.currentTarget.checked})}/>
        </label>
        <p aria-live="polite">{graphics.bladeRange>graphics.grassRange
          ? 'Общая дальность травы ограничивает видимость стеблей до '+graphics.grassRange+' м.'
          : 'До '+graphics.bladeRange+' м видны отдельные стебли. Дальше они плавно переходят в травяной покров.'}</p>
        {choice('shadows', 'Разрешение теней', [0, 1024, 2048, 4096], value => value ? String(value) : 'Без теней')}
        {choice('resolution', 'Предел плотности пикселей', [0.75, 1, 1.5, 2], multiplier)}
        {choice('occlusion', 'Объёмное затенение (SSAO)', [0, 0.6, 1, 1.5], value => occlusionLevels[value])}
        <p>Затемняет углы и места соприкосновения предметов с землёй.</p>
        <div className="world-graphics-actions">
          <label>
            <input type="checkbox" name="fps" checked={graphics.fps}
              onChange={event => saveGraphics({ ...graphics, fps: event.currentTarget.checked })} />
            Показывать FPS
          </label>
          <button type="button" onClick={() => saveGraphics(defaultGraphics)}>Сбросить графику</button>
        </div>
      </section>
    </>
  )
}

function multiplier(value: number) {
  return value.toLocaleString('ru-RU') + '×'
}
