import { useEffect, useRef, useState } from 'react'
import type { Player } from '../types'

type AbilityRoll = NonNullable<Player['characterCreationRolls']>['abilities']

export function AbilityRolls({ result }: { result: AbilityRoll }) {
  const count = result?.scores.length ?? 0
  // При возврате на шаг или после переподключения уже сохранённые кости лежат на столе.
  const [savedCount] = useState(count)
  const latest = useRef<HTMLElement>(null)
  useEffect(() => {
    if (count > savedCount) latest.current?.scrollIntoView({ block: 'nearest' })
  }, [count, savedCount])

  return <section className="creation-roll-panel" aria-label="Сохранённые броски характеристик">
    <header><span>Броски характеристик</span><b>{count}/6</b></header>
    {!count && <p>Бросайте четыре кости шесть раз. В каждом броске считаются три лучших значения.</p>}
    <div className="creation-roll-list" aria-live="polite" aria-relevant="additions">
      {result?.rolls.map(({ dice }, index) => {
        const lowest = dice.indexOf(Math.min(...dice))
        const score = result.scores[index]
        const newest = index === count - 1
        const label = `Бросок ${index + 1}. Выпало ${dice.join(', ')}. Отброшено ${dice[lowest]}. Итог ${score}.`
        return <article className={`creation-roll-row${newest && count > savedCount ? ' rolling' : ''}`}
          ref={newest ? latest : undefined} key={index} aria-label={label}>
          <span aria-hidden="true">Бросок {index + 1}</span>
          <div className="creation-roll-dice" aria-hidden="true">
            {dice.map((die, i) => <b key={i} className={i === lowest ? 'discarded' : undefined}
              title={i === lowest ? 'Минимальная кость отброшена' : undefined}>{die}</b>)}
          </div>
          <strong aria-hidden="true" className="creation-roll-total">= {score}</strong>
        </article>
      }).reverse()}
    </div>
  </section>
}
