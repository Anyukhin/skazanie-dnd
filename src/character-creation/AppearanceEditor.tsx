import { useState, type ComponentProps } from 'react'
import { Check, Dices, RotateCcw, ScanFace, PersonStanding } from 'lucide-react'
import catalog from '../../data/hero-appearance-v1.json'
import type { HeroAppearanceV1 as Look } from '../types'
import { HeroPreview } from './HeroPreview'
import { AppearanceMiniature } from './AppearanceMiniature'
import { randomAppearance, type AppearanceChoices } from './appearance'

const shapes = {
  face: { oval: 'Овальное', angular: 'Угловатое', broad: 'Широкое', round: 'Круглое' },
  build: { slim: 'Стройное', balanced: 'Среднее', sturdy: 'Крепкое' },
  hair: { bald: 'Без волос', short: 'Короткая', swept: 'Зачёс', long: 'Длинная', braid: 'Коса', crest: 'Гребень' },
  beard: { none: 'Нет', short: 'Короткая', long: 'Длинная', braided: 'Плетёная', moustache: 'Усы' },
}
const colors = {
  skinTone: { porcelain: 'Фарфор', sand: 'Песок', honey: 'Мёд', bronze: 'Бронза', umber: 'Умбра', ebony: 'Эбен',
    ash: 'Пепел', slate: 'Сланец', olive: 'Олива', crimson: 'Багрянец', azure: 'Лазурь', gold: 'Золото' },
  hairColor: { black: 'Вороной', brown: 'Шоколад', chestnut: 'Каштан', copper: 'Медь', blond: 'Пшеница',
    silver: 'Серебро', white: 'Снег', indigo: 'Индиго' },
  eyeColor: { brown: 'Карие', hazel: 'Ореховые', green: 'Зелёные', blue: 'Голубые', grey: 'Серые', amber: 'Янтарные',
    violet: 'Фиолетовые', red: 'Алые' },
}

type Props = {
  choices: AppearanceChoices
  value: Look
  onChange: (look: Look) => void
  speciesName: string
  preview: ComponentProps<typeof HeroPreview>
}

function Height({ range: { min, max }, value, onChange }: {
  range: AppearanceChoices['range']; value: number; onChange: (height: number) => void
}) {
  // При наборе «142» промежуточные «1» и «14» ещё не меняют фигуру.
  const [typing, setTyping] = useState<string>()
  return <div className="look-height">
    <label htmlFor="look-height">Рост</label>
    <div className="look-ruler">
      <span>{min}</span>
      <input id="look-height" type="range" min={min} max={max} step="1" value={value}
        aria-valuetext={`${value} см`} onChange={(event) => onChange(event.target.valueAsNumber)} />
      <span>{max}</span>
    </div>
    <label className="look-centimeters">
      <input type="number" inputMode="numeric" min={min} max={max} step="1" aria-label="Рост в сантиметрах"
        value={typing ?? value}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
        onChange={({ currentTarget: field }) => {
          setTyping(field.value)
          if (field.validity.valid && field.value) onChange(field.valueAsNumber)
        }}
        onBlur={({ currentTarget: field }) => {
          if (field.value) onChange(Math.max(min, Math.min(max, Math.round(field.valueAsNumber))))
          setTyping(undefined)
        }} />
      см
    </label>
  </div>
}

export function AppearanceEditor({ choices, value, onChange, speciesName, preview }: Props) {
  const [portrait, setPortrait] = useState(false)
  const { range, presets } = choices
  const active = presets.find(({ look }) => (Object.keys(look) as Array<keyof Look>).every((key) => look[key] === value[key]))
  const change = <K extends keyof Look>(key: K, id: Look[K]) => {
    if (key === 'heightCm' || key === 'build') setPortrait(false)
    onChange({ ...value, [key]: id })
  }
  const shape = (key: 'face' | 'build', title: string) => <div className="look-shape" role="group" aria-label={title}>
    <span>{title}</span>
    <div className={key === 'build' ? 'look-build-scale' : 'look-segments'}>
      {Object.entries(shapes[key]).map(([id, label]) => <label key={id}>
        <input type="radio" name={key} value={id} checked={value[key] === id}
          onChange={() => change(key, id as Look[typeof key])} />
        {label}
      </label>)}
    </div>
  </div>
  const style = (key: 'hair' | 'beard', title: string) => <label>{title}
    <select value={value[key]} onChange={(event) => change(key, event.target.value as Look[typeof key])}>
      {Object.entries(shapes[key]).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select>
  </label>
  const palette = (key: keyof typeof colors, title: string) => {
    const labels: Record<string, string> = colors[key]
    return <div className="look-palette" role="group" aria-label={title}>
      <span>{title}<small>{labels[value[key]]}</small></span>
      <div>
        {Object.entries(catalog.colors[key]).map(([id, hex]) => <label key={id} title={labels[id]}>
          <input type="radio" name={key} checked={value[key] === id} value={id} aria-label={labels[id]}
            onChange={() => change(key, id as Look[typeof key])} />
          <i style={{ backgroundColor: hex }} />
        </label>)}
      </div>
    </div>
  }

  return <div className="look-editor">
    <section className="look-stage" aria-label="Модель героя">
      <div className="look-camera" role="group" aria-label="Масштаб">
        <button type="button" aria-pressed={!portrait} onClick={() => setPortrait(false)}><PersonStanding size={19} />Во весь рост</button>
        <button type="button" aria-pressed={portrait} onClick={() => setPortrait(true)}><ScanFace size={18} />Портрет</button>
      </div>
      <HeroPreview {...preview} customization={value} portrait={portrait} />
      <div className="look-caption"><strong>{speciesName}</strong><span>{value.heightCm} см</span></div>
    </section>
    <section className="look-controls" aria-labelledby="look-title">
      <div className="look-heading">
        <h3 id="look-title">Внешность</h3>
        <button type="button" className="hw-btn" onClick={() => onChange(randomAppearance(choices))}>
          <Dices size={17} />Случайный облик
        </button>
        <button type="button" className="hw-icon-button" aria-label="Сбросить" title="Вернуть первый облик"
          onClick={() => onChange(presets[0].look)}><RotateCcw size={17} /></button>
      </div>
      <div className="look-presets" role="group" aria-label="Готовые облики">
        {presets.map(({ name, look }) => <button key={name} type="button" aria-pressed={active?.name === name} onClick={() => onChange(look)}>
          <AppearanceMiniature speciesId={preview.speciesId} customization={look} />
          <span>{name}<small>{look.heightCm} см</small></span>
          {active?.name === name && <Check size={16} aria-hidden="true" />}
        </button>)}
      </div>
      <div className="look-group">
        <Height range={range} value={value.heightCm} onChange={(n) => { if (n !== value.heightCm) change('heightCm', n) }} />
        {shape('build', 'Телосложение')}
        {shape('face', 'Форма лица')}
        <div className="look-styles">{style('hair', 'Причёска')}{style('beard', 'Борода')}</div>
      </div>
      <div className="look-group">
        {palette('skinTone', 'Кожа')}
        {palette('hairColor', 'Цвет волос')}
        {palette('eyeColor', 'Глаза')}
      </div>
    </section>
  </div>
}
