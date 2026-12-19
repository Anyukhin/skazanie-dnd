const place = 'Постоялый двор «Жернова и весла», Митглайд, мир фэнтези'
const meal = {
  id: 'supper', item: 'горшок похлёбки', participants: ['fema', 'player'],
  detail: 'Похлёбка с луком, перцем и окороком. Цена — два серебряных.',
}
const route = { id: 'route', detail: 'От моста вверх по реке, у ольхи с тремя вёслами направо на гребень к перевалу.' }
const journal = { id: 'journal', detail: 'О пути на перевал подскажи только заглянуть в книгу у стойки. Не придумывай метку и маршрут.' }
const deals = new Map([
  ['paid', 'продано за пять серебряных'],
  ['trade', 'обмен на ужин для сменщика'],
  ['promise', 'передано за обещание проводить Йоста от моста на рассвете'],
])

// В изолированной прогулке состояние локальное. Сервер сверяет совместимость
// идентификаторов и берёт только собственные описания, не удостоверяя события.
function observe(signals, merchant) {
  const available = merchant ? ['supper', 'served', 'route'] : ['supper', 'caught', 'route', ...deals.keys()]
  if ([...signals].some(id => !available.includes(id))) return null
  const actions = [...deals.keys()].filter(id => signals.has(id))
  const [deal] = actions
  const served = signals.has('served') || deal === 'trade'
  if (actions.length > 1 || (signals.has('supper') && (served || deal === 'paid'))
    || (signals.has('caught') && deal === 'promise')) return null
  const facts = [signals.has('route') || deal ? route : journal]
  if (served) facts.push({ ...meal, participants: ['player', 'jost'], owner: 'jost', outcome: 'ужин передан Йосту' })
  else if (signals.has('supper')) facts.push({ ...meal, owner: 'player', outcome: 'продано путнику', priority: 2,
    fallback: 'Горшок уже у тебя. В похлёбке лук, перец и окорок.' })
  else if (merchant) facts.push({ ...meal, owner: 'fema', outcome: 'ещё не продано', offer: true,
    fallback: 'Похлёбка пока у меня. Горшок с собой стоит два серебряных.' })
  if (!merchant) {
    const caught = signals.has('caught')
    facts.push({ id: 'pass', item: 'карта перевала', participants: ['jost', 'player'],
      owner: deal ? 'player' : 'jost', outcome: deals.get(deal) ?? 'карта остаётся у Йоста, путник её не получал',
      priority: deal ? 3 : 1, offer: !deal,
      detail: deal ? 'Повторно не предлагать.' : 'Можно предложить карту за пять серебряных или за ужин сменщику.' +
        (caught ? ' После попытки кражи на слово не веришь.' : ' Ещё вариант — за обещание проводить до перевала на рассвете.'),
      fallback: deal ? 'Карта уже твоя. Береги её от воды.' : 'Карта пока у меня. Давай договоримся о цене или обмене.',
    })
  }
  return facts
}

export const millCast = new Map([
  ['fema', {
    card: { name: 'Фема', role: 'кухарка', voice: 'ласково, по-домашнему', language: 'русский', place,
      knowledge: 'Кормишь плотогонов. Йост ищет ужин сменщику. Про карту спросить у него.' },
    observe: signals => observe(signals, true),
    fallback: 'Не поняла, милок. Спроси ещё разок, ладно?',
  }],
  ['jost', {
    card: { name: 'Йост', role: 'плотогон', voice: 'прямо, с речными образами', language: 'русский', place,
      knowledge: 'Гонишь лес по реке. Ждёшь сменщика с плота. Фема готовит горячие ужины.' },
    observe: signals => observe(signals, false),
    fallback: 'Не уловил. О чём ты спрашиваешь?',
  }],
])
