export type Speaker = 'fema' | 'jost'
export type Deal = 'paid' | 'promise' | 'trade'
export type Topic = 'road' | 'clue' | 'meal' | 'deal' | 'refuse' | 'unknown' | 'work' | 'why' | 'where' | 'other'
export type Action = Topic | Deal | 'steal' | 'buyMeal' | 'read'
export type Story = {
  map?: Deal
  meal?: boolean
  clue?: boolean
  knowsRoad?: boolean
  caught?: boolean
  refused?: boolean
}

export const pages = [
  'Книга ужинов ночной смены. Йосту — два горшка, один с крышкой. Крышку обвязать бечёвкой. В прошлый раз вся похлёбка досталась его сапогам.',
  'На полях другим почерком. «Фема, со старой тропы снесло настил. Обоз на перевал отправил в обход. Если будут спрашивать, покажи им мой знак».',
  'Под пятном от кружки виден рисунок. На стволе ольхи вырезаны три весла. Подпись Йоста. «На развилке ищите такую же».',
]
export const road = 'От моста иди вверх по реке. У ольхи с тремя вёслами сверни направо, на гребень. Там и перевал.'
export const reminder = {
  paid: 'Мы в расчёте. Карту береги от дождя.',
  promise: 'У моста на рассвете, помнишь? Ты обещал проводить меня до перевала.',
  trade: 'Сменщик сегодня поест горячего. Спасибо за ужин! Карта твоя.',
}
export const silver = (s: Story) => 5 - (s.meal || s.map === 'trade' ? 2 : 0) - (s.map === 'paid' ? 5 : 0)

// Адаптер этой сцены. Движок бесед не получает весь объект истории.
export function millView(who: Speaker, story: Story, focus?: string) {
  const signals: string[] = []
  if (story.meal) signals.push('supper')
  if (story.knowsRoad) signals.push('route')
  if (who === 'jost') {
    if (story.map) signals.push(story.map)
    if (story.caught) signals.push('caught')
  } else if (story.map === 'trade') signals.push('served')
  return { signals, focus }
}

export function eventFocus(before: Story, after: Story) {
  if (!before.map && after.map || !before.caught && after.caught) return 'pass'
  if (!before.meal && after.meal) return 'supper'
  if (!before.knowsRoad && after.knowsRoad) return 'route'
  return undefined
}

const key = 'skazanie.walk.mittlayd.inn.v1'
export function loadStory(storage: Pick<Storage, 'getItem'>): Story {
  try {
    const s = JSON.parse(storage.getItem(key) ?? '{}')
    if (!s || typeof s !== 'object' || Array.isArray(s)) return {}
    if (s.map !== undefined && (typeof s.map !== 'string' || !Object.hasOwn(reminder, s.map))) return {}
    if (s.meal && (s.map === 'trade' || s.map === 'paid')) return {}
    if (Object.entries(s).some(([k, v]) => k !== 'map' && typeof v !== 'boolean')) return {}
    return s
  } catch { return {} }
}
export function saveStory(storage: Pick<Storage, 'setItem' | 'removeItem'>, s: Story) {
  if (Object.keys(s).length) storage.setItem(key, JSON.stringify(s))
  else storage.removeItem(key)
}

export function greeting(who: Speaker, s: Story): string {
  if (who === 'fema') {
    if (s.map === 'trade') return 'Горшок у Йоста? Добро. Теперь и мне можно присесть.'
    if (s.meal) return 'Держи горшок за ручку, милок. Йост вон там, у стойки.'
    return 'С дороги? Поесть успел? У меня ещё осталась похлёбка для ночной смены.'
  }
  if (s.map) return reminder[s.map]
  if (s.caught) return 'Руки на стол. На слово я тебе больше не верю. За карту возьму пять серебряных или ужин для сменщика.'
  if (s.refused) return 'Передумал? Карта всё ещё у меня.'
  if (s.meal) return 'Чую, Фема не пожалела перцу. Поменяемся? За ужин отдам карту.'
  return 'Это место занято. Тут мой сменщик сидит, когда с реки придёт. А тебе чего?'
}

// Свободная фраза выбирает только тему. Сделку игрок заключает явным выбором.
export function question(text: string): Topic {
  const q = text.toLowerCase().replaceAll('ё', 'е')
  if (/как еще|по-другому|иначе|другой (вариант|способ)/.test(q)) return 'other'
  if (/почему|зачем|отчего|с чего/.test(q)) return 'why'
  if (/где/.test(q) && !/книг|карт|дорог|путь|сменщик|перевал|похлеб/.test(q)) return 'where'
  if (/не (надо|хочу|буду)|отказыв|передумал|не беру/.test(q)) return 'refuse'
  if (/весл|ольх|знак|пометк|книг|запис/.test(q)) return 'clue'
  if (/обмен|поменя|взамен|в обмен|обещ|провож|проведу|проводить/.test(q)) return 'deal'
  if (/похлеб|ужин|горш|поесть|голод|еда|еды|еду |сменщик/.test(q)) return 'meal'
  if (/карт|цен[ауые]|стоит|куп|торг|сколько/.test(q)) return 'deal'
  if (/путь|пути|троп|перевал|дорог|пройти|дойти|попасть|маршрут|мост|куда/.test(q)) return 'road'
  if (/кто|кого жд|работ|плот|занят|дела|зовут|готовишь/.test(q)) return 'work'
  return 'unknown'
}

export function act(s: Story, who: Speaker, action: Action, previous?: Action): string {
  const meal = previous === 'meal' || previous === 'buyMeal' || previous === 'trade'
  const deal = previous === 'deal' || previous === 'paid' || previous === 'promise'
  if (action === 'why') {
    if (meal) return 'Сменщик с ночи мокнет на плоту. Как думаешь, долго он там на одном хлебе протянет?'
    if (who === 'jost' && previous === 'promise') return 'Одному с поклажей на осыпи не справиться. Подстрахуешь меня на подъёме?'
    if (who === 'jost' && deal) return 'Два дня ушло, пока я обход промерил. Дорого? Можешь помочь мне в дороге или принести ужин.'
    if (previous === 'road' || previous === 'clue') return 'Ночью река поднялась. Доски с настила уже внизу, у мельницы. Ты в обход пойдёшь?'
    return who === 'jost' ? 'Я за сменщика волнуюсь. Давно он с реки не возвращался.' : 'С дороги сперва поесть надо. Налить горячего?'
  }
  if (action === 'where') {
    if (meal) return who === 'jost' ? 'Фема у стойки. Скажи, что берёшь ужин с собой.' : 'Отнеси горшок Йосту. Он рядом со стойкой.'
    if (previous === 'clue' && !s.clue) return 'Книга лежит на стойке. Ищи последнюю запись.'
    if (who === 'jost' && (deal || s.map === 'promise')) return 'У старого моста, со стороны двора. На рассвете я уже буду там.'
    return s.knowsRoad || s.map ? road : 'До моста иди вдоль реки. Дальше нужна метка из книги у стойки.'
  }
  if (action === 'other') return s.map || s.knowsRoad ? road :
    'Можно узнать дорогу и без карты. Погляди на последнюю страницу книги у стойки и спроси меня про рисунок.'
  if (action === 'read') {
    s.clue = true
    return pages[2]
  }
  if (action === 'clue') {
    if (!s.clue) return 'Посмотри в книге у стойки. На последнем листе есть рисунок.'
    s.knowsRoad = true
    return (who === 'jost' ? 'Да это ж моя метка! ' : 'Так вот что Йост нацарапал! ') + road
  }
  if (action === 'refuse') {
    if (who === 'jost' && !s.map) s.refused = true
    return 'Как знаешь. Передумаешь — заглядывай.'
  }
  if (who === 'fema') {
    if (action === 'work') return 'Я Фема. Кормлю тут всю пристань. Бывало, за обед мне целую вязанку дров приносили.'
    if (action === 'road' || action === 'deal') return 'Карта у Йоста. Денег жалко — почитай нашу книгу у стойки. Там он оставил знак для обозников.'
    if (action === 'meal' || action === 'buyMeal') {
      if (s.meal || s.map === 'trade') return greeting(who, s)
      if (silver(s) < 2) return 'Двух серебряных у тебя нет. А в долг я до ярмарки не даю.'
      if (action === 'meal') return 'Два серебряных за горшок. Йост как раз ищет ужин для сменщика.'
      s.meal = true
      return 'Вот твоя похлёбка. Крышку я привязала, по дороге не расплещешь.'
    }
    return 'Про что, милок? Могу рассказать про ужин или дорогу на перевал.'
  }
  if (action === 'work' || action === 'meal') return 'Я Йост, плотогон. Жду сменщика. ' + (s.map === 'trade' ? reminder.trade :
    'С ночи на плоту за двоих работает. Ему бы горячего от Фемы. Ты к ней уже заходил?')
  if (action === 'road') return s.knowsRoad || s.map ? road :
    'Прямой настил смыло. Обход я нанёс на карту. А в книге у Фемы оставил знак на случай, если сам уйду на реку.'
  if (action === 'unknown') return 'Не уловил. Ты про плоты, про ужин или про перевал?'
  if (s.map) return reminder[s.map]
  switch (action) {
    case 'deal': return s.caught ? greeting(who, s) : 'Пять серебряных за карту. Или проводи меня завтра до перевала. А за горячий ужин для сменщика хоть сейчас отдам.'
    case 'steal':
      s.caught = true
      return greeting(who, s)
    case 'trade':
      if (!s.meal) return 'Сперва возьми у Фемы горшок похлёбки. Тогда и обменяемся.'
      s.meal = false
      break
    case 'paid':
      if (silver(s) < 5) return 'Маловато. Давай лучше махнёмся на ужин для сменщика?'
      break
    case 'promise':
      if (s.caught) return greeting(who, s)
      break
    default: return greeting(who, s)
  }
  s.map = action
  return reminder[action]
}
