import { useId } from 'react'
import { RotateCcw } from 'lucide-react'
import { chronicleMessageText } from './chat-chronicle.mjs'
import {
  TEXT_SCALE_DEFAULT, TEXT_SCALE_MAX, TEXT_SCALE_MIN, TEXT_SCALE_STEP,
  type TableTextScale, type TableTextZone,
} from './table-text-scale'

export function TableTextControls({ scale, onChange, narration }: {
  scale: TableTextScale
  onChange: (zone: TableTextZone, percent: number) => void
  narration?: string
}) {
  const id = useId()
  const control = (zone: TableTextZone, label: string) => {
    const inputId = id + zone
    return <div className="table-text-control">
      <label htmlFor={inputId}>{label}</label>
      <output htmlFor={inputId}>{scale[zone]}%</output>
      <button type="button" className="game-action is-compact" aria-label={`Сбросить «${label}» до 100%`} disabled={scale[zone] === TEXT_SCALE_DEFAULT}
        onClick={() => onChange(zone, TEXT_SCALE_DEFAULT)}><RotateCcw size={14} aria-hidden="true" />Сбросить</button>
      <input id={inputId} type="range" min={TEXT_SCALE_MIN} max={TEXT_SCALE_MAX} step={TEXT_SCALE_STEP}
        value={scale[zone]} aria-valuetext={`${scale[zone]}%`} onChange={(event) => onChange(zone, event.currentTarget.valueAsNumber)} />
    </div>
  }
  return <section className="table-text-options" aria-label="Размер текста за столом">
    <p>100% — обычный размер при текущем масштабе интерфейса. Значки и панели сохраняют размер.</p>
    {control('chronicle', 'Текст хроники')}
    <div className="text-sample" aria-label="Пример текста хроники">
      <strong>Рассказчик</strong>
      <p className="text-sample-story">{chronicleMessageText(narration ?? '').trim() || 'Впереди показался мост. На другом берегу зажглись огни.'}</p>
    </div>
    {control('hud', 'Подписи нижней панели')}
    <div className="text-sample-tabs" aria-label="Пример подписей нижней панели">
      {['Общие', 'Атаки', 'Заклинания'].map((name) => <span className="text-sample-tab" key={name}>{name}</span>)}
    </div>
  </section>
}
