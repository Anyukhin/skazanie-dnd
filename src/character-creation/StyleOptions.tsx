import { StylePreview } from './StylePreview'
import type { HeroAppearanceV1 as Look } from '../types'

const names = {
  hair: { bald: 'Без волос', short: 'Короткая', swept: 'Зачёс', long: 'Длинная', braid: 'Две косы', crest: 'Гребень' },
  beard: { none: 'Нет', short: 'Короткая', long: 'Длинная', braided: 'Плетёная', moustache: 'Усы' },
}

type Props = { classId: string; speciesId: string; value: Look; onChange: (look: Look) => void; onPreview: () => void }

export function StyleOptions({ classId, speciesId, value, onChange, onPreview }: Props) {
  const row = (key: 'hair' | 'beard', title: string) => {
    const labels: Record<string, string> = names[key]
    return <div className="look-style" role="group" aria-label={title}>
      <span>{title}<small>{labels[value[key]]}</small></span>
      <div>
        {Object.entries(labels).map(([id, label]) => {
          const look = { ...value, [key]: id }
          return <label key={id} title={label}>
            <input type="radio" name={key} value={id} aria-label={label} checked={value[key] === id}
              onClick={value[key] === id ? onPreview : undefined} onChange={() => { onPreview(); onChange(look) }} />
            <StylePreview classId={classId} speciesId={speciesId} look={look} feature={key} />
            <span>{label}</span>
          </label>
        })}
      </div>
    </div>
  }
  return <>{row('hair', 'Причёска')}{row('beard', 'Борода')}</>
}
