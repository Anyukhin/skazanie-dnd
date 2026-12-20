import { useState } from 'react'
import { Dices, Feather, Keyboard, Mountain, Music, Palette, SlidersHorizontal } from 'lucide-react'
import './preferences.css'

const sections = [
  ['interface', 'Интерфейс', 'Текст и подсказки', SlidersHorizontal],
  ['graphics', 'Графика', 'Графика открытого мира', Mountain],
  ['audio', 'Звук', 'Звук и озвучка', Music],
  ['controls', 'Управление', 'Клавиши на карте', Keyboard],
  ['play', 'Бой', 'Броски и анимации', Dices],
  ['palette', 'Палитра', 'Цвета и ширина хроники', Palette],
  ['narrator', 'Рассказчик', 'Правила и рассказчик', Feather],
] as const

export type PreferenceSection = typeof sections[number][0]

export function PreferenceNavigation({ section, onSelect }: {
  section: PreferenceSection
  onSelect: (id: PreferenceSection) => void
}) {
  return <>
    <nav className="preferences-nav" aria-label="Разделы настроек">
      {sections.map(([key, label, , Icon]) => <button key={key} type="button"
        aria-current={section === key ? 'page' : undefined} onClick={() => onSelect(key)}>
        <Icon size={18} aria-hidden="true" />{label}
      </button>)}
    </nav>
    <header className="preferences-heading">
      <h2>{sections.find(([key]) => key === section)?.[2]}</h2>
      <small>{section === 'narrator' ? 'Для всего отряда' : section === 'controls' ? 'Справка' : 'На этом устройстве'}</small>
    </header>
  </>
}

const bindings = [
  ['Tab', 'Отряд', 'Открывает листы героев. Если выбрана кнопка или поле ввода, Tab переносит фокус дальше.'],
  ['I', 'Инвентарь', 'Открывает вещи героя. Нажмите ещё раз, чтобы вернуться к игре.'],
  ['J', 'Задачи', 'Показывает задания отряда. В одиночной прогулке открывает заказы Штормберга.'],
  ['K', 'Заклинания', 'Открывает книгу заклинаний, если у героя есть заклинания.'],
  ['L', 'Реакции', 'Переключает нижнюю панель на реакции героя.'],
  ['M', 'Карта мира', 'Открывает карту, если она доступна в этой кампании. В открытом мире поднимает камеру над регионом.'],
  ['WASD', 'Движение', 'В открытом мире удерживайте клавиши направления. Для бега добавьте Shift.'],
  ['E', 'Взаимодействие', 'Подойдите к жителю, предмету или общему сундуку. Двойной щелчок по строке добычи забирает одну вещь.'],
  ['G', 'Следовать за спутником', 'На прогулке выберите напарника в пределах 8 м. Повторное нажатие или своё движение прекращает следование.'],
  ['Q', 'Следующая цель', 'На прогулке в партии меняет цель действия E, если рядом несколько предметов или жителей.'],
  ['O', 'Вид с высоты', 'Открывает обзор сверху. Нажмите ещё раз, чтобы вернуться к герою.'],
  ['B', 'По ходам', 'Начинает или завершает пошаговую прогулку. Ещё можно нажать Shift + Пробел.'],
  ['F', 'Оружие и маршрут', 'На панели действий выбирает другой набор оружия. В обзоре мира отправляет героя по дороге. С прогулки начать маршрут можно по Shift + F.'],
  ['Z', 'Прыжок', 'На прогулке прыгните с места или в направлении движения.'],
  ['C', 'Скрытность', 'Выбирает действие скрытности, когда оно доступно герою.'],
  ['X', 'Бросок', 'Выбирает метательное оружие или предмет для броска.'],
  ['V', 'Толчок', 'В бою выбирает толчок. На прогулке включает или отключает звуки города.'],
  ['T', 'Закрепить подсказку', 'Наведите на действие и нажмите T. Чтобы закрыть пояснение, нажмите Esc. В открытом мире T переключает освещение.'],
  ['Alt + ПКМ', 'Отметка отряда', 'Временно отмечает видимое место для спутников.'],
  ['1–0, −, =', 'Быстрые действия', 'Выбирают действие на нижней панели. Для второго ряда удерживайте Shift.'],
  ['H', 'Путевая памятка', 'В открытом мире показывает подсказки о передвижении, камере и взаимодействии.'],
] as const

export function ShortcutGuide() {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string>('I')
  const term = query.trim().toLowerCase()
  const matches = bindings.filter(([key, label]) => (key + ' ' + label).toLowerCase().includes(term)
    || (key === '1–0, −, =' && /^[0-9-]$/.test(term)))
  const current = matches.find(([key]) => key === selected) ?? matches[0]
  return <section className="preferences-guide" aria-label="Справка по клавишам">
    <div className="preferences-scene">
      <img src="/assets/scenes/road-02.webp" alt="" />
      <div className="text-sample" aria-live="polite">
        {current ? <>
          <kbd>{current[0]}</kbd>
          <h3>{current[1]}</h3>
          <p>{current[2]}</p>
        </> : <h3>Нет совпадений</h3>}
      </div>
    </div>
    <div className="preferences-fields">
      <input type="search" aria-label="Найти действие или клавишу" placeholder="Действие или клавиша"
        value={query} onChange={event => setQuery(event.target.value)} />
      {matches.map(([key, label]) => <button key={key} className="preferences-key" type="button"
        aria-pressed={key === current[0]} onClick={() => setSelected(key)}>{label}<kbd>{key}</kbd></button>)}
      {!matches.length && <button className="game-action" type="button" onClick={() => setQuery('')}>Показать все клавиши</button>}
    </div>
  </section>
}
