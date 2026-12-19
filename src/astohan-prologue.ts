import { canShowAudience } from './astohan-council'
import { sceneTacticalMap } from './tactical-map-client'
import type { GameState } from './types'

export function canStartPrologue(state: GameState, heroId: string, seen: (key: string) => boolean, key: string) {
  return state.scene.turn === 1
    && (state.campaignConcept as { world_template_id?: string })?.world_template_id === 'astohan-plains'
    && !seen(key) && !seen('skazanie-audience:' + state.sessionCode + ':' + heroId)
    && canShowAudience(state, sceneTacticalMap(state.scene), heroId, false)
}

export const prologueShots = [
  { scene: 'road-01', text: 'Первыми с юга вернулись лошади. Без всадников. На обгорелой упряжи — клеймо королевской стражи.' },
  { scene: 'common-night-road', text: 'Десять дней назад красный дракон Саргат сжёг Пепельную заставу. Теперь к морю бегут целыми семьями.' },
  { scene: 'common-camp', text: 'Ваш отряд прошёл не один поход. К ночи вас нагоняет гонец. Король Арес вызывает вас в столицу Валедора, далеко за пределами Асстоханских равнин.' },
  { scene: 'building-02', text: 'Тридцать лет назад Арес сразил дракона Вулканиса. Теперь его армия воюет с Тарном на севере.' },
  { scene: 'settlement-02', text: 'В зале совета Арес передаёт вам карту равнин. Первый город на вашем пути — Штормберг. Рядом с картой лежат три донесения.' },
]

export const address = [
  { until: 3.8, text: 'Верните людям их дома. Остановите Саргата.' },
  { until: 9, text: 'Донесения оставьте здесь. О заставе спросите маршала Ивару.' },
  { until: 14.5, text: 'О пропаже сборщика в Митглайде поговорите с Мирой. Наедине.' },
  { until: 20, text: 'Начнёте с порта? Тогда ступайте к Орену. Выбор за вами.' },
]

/** Первый и последний абзацы остаются внутри окна. Сохраняем непрерывную
 * прокрутку и при переносах строк на узком экране. */
export function prologueScroll(height: number, paragraphs: readonly number[]) {
  const size = paragraphs.reduce((a, b) => a + b, 0)
  const start = height / 2 - Math.min(height * .25, paragraphs[0] * .28)
  const end = height / 2 + Math.min(height * .25, paragraphs[paragraphs.length - 1] * .28) - size
  const distance = Math.max(0, start - end)
  return { start, distance, duration: Math.max(41_000, distance * 1000 / 49) }
}
