// Синтетические сцены для одного вызова Narrator::render. Соседние строки
// независимы, прошлое и предыдущие ответы заданы явно и не меняются при A/B.
const hero = { id: 'm', name: 'Мара', is_viewer: true }
const companion = { id: 'l', name: 'Лис', is_viewer: false }
const speaker = { id: 'e', name: 'Евна', role: 'звонарка', known_by_name: true, public_summary: 'Держится прямо. Экономит каждое слово.' }
const event = (event_type, payload) => ({ event_type, actor_id: 'm', visibility: 'party', payload })
const checked = (skill, success) => event('AbilityCheckResolved', { skill, success })
const found = summary => event('WorldFactRecorded', { fact: { predicate: 'discovery', summary, visibility: 'party' } })
const done = (question, outcome = 'success', skill) => event('RulingRecorded', { ruling: { question, outcome, interpretation: { skill } } })
const recalled = (kind, label, cue) => [{ kind, label, cue, score: 6 }]
const gesture = { npc_id: 'e', name: 'Евна', reaction: 'reacts_to_act', description: 'отзывается на поступок героя по своему нраву — взглядом, жестом или выражением лица, без слов, согласия и уступок' }
const hatch = { location: 'Звонница', canon: ['В полу закрытый люк. Из щели торчит край серой ткани.', 'Рядом с люком вытерты доски.'] }
const music = { location: 'Дом звонарей', canon: ['У двери висят пустые чехлы от колокольчиков.', 'На стене один бронзовый колокольчик без языка.'], landmarks: [{ label: 'колокольчик без языка', where: 'у двери' }] }
const traces = 'На серой ткани две параллельные полосы красного воска.'
const memories = { recent_interactions: [{ npc: 'Евна', hero_id: 'm', hero: 'Мара', player_message: 'Как мне отличить городской груз?', npc_reply: 'На городской ткани воск кладут крестом. На речной — двумя полосами.' }], recalled: recalled('interaction', 'Евна', 'Евна говорила, что на городской ткани воск кладут крестом, а на речной — двумя полосами.') }

function scene(id, place, action, intent, events, { story = {}, reactions = [], recent = [], control = false } = {}) {
  return {
    id, control, recent,
    brief: {
      visible_events: events, visible_state_changes: [], permitted_npc_reactions: reactions,
      known_environment: {
        location: place.location, scene: place,
        player_intent: { action, ...intent },
        story_context: { heroes: [hero, companion], ...story },
      },
    },
  }
}

export const cases = [
  scene(1, hatch, 'На ткани та самая метка, о которой говорила Евна? Люк не трогаю.',
    { goal: 'Сверить метку с описанием Евны', constraints: ['Не открывать люк'] },
    [checked('investigation', true), found(traces)], { story: memories }),
  scene(2, hatch, 'Выглядывает ли из-под люка мой красный платок? Не поднимаю крышку.',
    { goal: 'Найти платок', inquiry_detail: 'Разглядеть красный платок не удалось.', constraints: ['Не открывать люк'] },
    [checked('perception', true), found(traces)]),
  scene(3, { location: 'У ворот красильни', canon: ['На калитке две заржавевшие петли. Нижнюю закрывает крапива.'] },
    'Проверяю, оставила ли Евна ключ у нижней петли, как обещала.',
    { goal: 'Узнать, выполнено ли обещание' }, [checked('perception', false)],
    { story: { open_promises: [{ id: 'p', npc: 'Евна', text: 'Оставить запасной ключ у нижней петли калитки до рассвета.', hero_id: 'm', visibility: 'party' }],
      recalled: recalled('promise', 'Евна', 'Евна обещала оставить запасной ключ у нижней петли калитки до рассвета.') } }),
  scene(4, { location: 'Мельница', canon: ['Между стеной и колесом узкий проход. Внизу шумит вода.'] },
    'Можно проскользнуть, не намочив записку? Прижимаю её локтем и пробую пройти.',
    { goal: 'Пройти, сохранив записку сухой', outcome_detail: 'Мара проходит боком. Вода достаёт до сапог, но до записки под локтем брызги не долетают.' },
    [checked('acrobatics', true), done('Пройти, не намочив записку')]),
  scene(5, music, '«Никому не скажу, что вы здесь». Уговариваю Евну впустить нас наверх.',
    { goal: 'Уговорить Евну впустить отряд', approach: 'Даю слово хранить молчание' },
    [checked('persuasion', false), done('Уговорить Евну впустить отряд', 'failure', 'persuasion')],
    { story: { present_npcs: [speaker] }, reactions: [{ npc_id: 'e', name: 'Евна', reaction: 'unconvinced', description: 'остаётся при своём' }] }),
  scene(6, music, 'Выстукиваю костяшками старый перебор звонарей. Последний удар пропускаю.',
    { goal: 'Посмотреть, как отзовётся Евна', outcome: 'auto_success' }, [done('Выстучать старый перебор без последнего удара')],
    { story: { present_npcs: [speaker] }, reactions: [gesture], recent: ['Евна поднимает глаза и смотрит на Мару.'] }),
  scene(7, music, 'Говорю Лису тихо: «Отец даже во сне слышал, когда я брала ноту мимо».',
    { goal: 'Поделиться с Лисом', roleplay_speech: true, outcome: 'auto_success' }, [done('Сказать Лису об отце')],
    { story: { heroes: [{ ...hero, backstory: 'Отец Мары учил её звону с детства. Вместе они здесь репетировали по утрам.' }, companion] },
      recent: ['У двери висят пустые чехлы.'] }),
  scene(8, { location: 'Мостовая', canon: ['На мостовой две повозки. Крытая у ворот, открытая у канавы.'] },
    'Прячусь под ней.', { goal: 'Скрыться под повозкой', constraints: ['Пока не выбрана повозка, герой на месте.'] },
    [event('ActionDeclared', { action: 'Спрятаться под повозкой' })]),
  scene(9, { location: 'У водосброса', canon: ['Две створки. На правой намотана верёвка, левая голая.'] },
    'К какой створке велел идти лодочник, если начнёт прибывать вода?',
    { goal: 'Сопоставить створки с прежним советом' }, [],
    { story: { recalled: recalled('interaction', 'Лодочник', 'Лодочник советовал при подъёме воды держаться створки без верёвки.') } }),
  scene(10, { location: 'Сухая пристань', canon: ['Ночь. Лодки вытащены на песок.'] }, 'Ждём до темноты. Кто-нибудь придёт к лодкам?',
    { goal: 'Дождаться темноты и посмотреть, кто подойдёт', wait: { already: true } },
    [event('TimeAdvanced', { minutes: 10 })], { recent: ['На пристани давно ночь.'] }),
  scene(11, { location: 'Арка', canon: ['Под аркой гулкое эхо. За аркой изгиб лестницы.'] },
    'Даю иллюзией кошачий крик и слушаю — кто-нибудь шевельнётся за поворотом?',
    { goal: 'Услышать, есть ли за поворотом кто-нибудь', spell_cast: { name: 'Малая иллюзия' }, outcome_detail: 'Кошачий крик повторяется под аркой эхом. Пока оно звучит, шагов за поворотом не разобрать.' },
    [event('SpellCast', { spell_id: 'minor-illusion', name: 'Малая иллюзия' }), checked('perception', false)]),
  scene(12, { location: 'Площадь', canon: ['Справа от фонтана крытый проход к рынку. Напротив него арка в переулок.'] },
    'Мне к рынку. Я от фонтана смотрю на арку. Где проход?', { goal: 'Получить направление', constraints: ['Остаться у фонтана'] }, []),
  scene(13, { location: 'Бумажная мастерская', canon: ['У дальней стены два стола. Под левым сохнут листы. На правом резная доска.'] },
    'Чем выдавлен узор? Присматриваюсь к листам под левым столом.',
    { goal: 'Узнать происхождение узора', inquiry_detail: 'Чем выдавлен узор, по листам не определить.' },
    [checked('investigation', true), found('По краям листов проступают крохотные полумесяцы.')], { control: true }),
  scene(14, { location: 'Зимняя галерея', canon: ['За стеклом ветки старой яблони. На подоконнике засохшая кисть.'], landmarks: [{ label: 'яблоня', where: 'за стеклом' }] },
    '«Помнишь, ты рисовал её в цвету?» Шепчу это Лису.', { goal: 'Напомнить Лису о рисунке', roleplay_speech: true, outcome: 'auto_success' },
    [done('Прошептать Лису о рисунке')], { control: true, recent: ['Засохшая кисть осталась на подоконнике.'] }),
  scene(15, { location: 'Постоялый двор', canon: ['Подкова висит над входом рожками вниз. На столбах вырезаны птицы.'] },
    'Это тот двор, где нам велели переждать снег?', { goal: 'Сверить примету с прежним советом' }, [],
    { control: true, story: { recalled: recalled('interaction', 'Извозчик', 'Извозчик посоветовал переждать снег во дворе с подковой рожками вверх.') } }),
  scene(16, { location: 'Соляной склад', canon: ['К стене прислонён длинный шест. В окне навалена соль.'] },
    'Хочу прочитать клеймо на тюке, не сдвигая его. Подсвечиваю сбоку.',
    { goal: 'Прочесть клеймо', constraints: ['Не сдвигать тюк'], outcome_detail: 'Свет скользит по мокрой мешковине. Буквы расплылись, различим только ободок клейма.' },
    [checked('investigation', false)], { control: true }),
]

// Дополнительная пара. У одного и того же обещания меняется только сторона,
// которая дала слово. Оба исхода привязаны к наступившему сроку.
for (const [direction, consequence_delta] of [['party_to_npc', -15], ['npc_to_party', -8]]) {
  const resolved = { promise_id: 'p', status: 'broken', consequence_delta }
  const row = scene(cases.length + 1, { location: 'Двор переписчиков', canon: ['У входа в архив стоит Евна.', 'Рассвет.'] },
    'Ждём до рассвета. Что там с нашим уговором?', { goal: 'Узнать, что с обещанием', wait: { until: 'рассвет', already: false } },
    [event('TimeAdvanced', { minutes: 30 }), event('NpcPromiseResolved', { ...resolved, resolution_reason: 'deadline' })],
    { control: true, story: { present_npcs: [speaker] } })
  row.brief.known_environment.social_consequences = [
    { ...resolved, npc_id: 'e', direction, text: 'Вернуть опись в архив до рассвета.' },
  ]
  cases.push(row)
}

// Новые входы после первой слепой оценки. Первые восемнадцать не изменены.
cases.push(
  scene(19, { location: 'Красильня', canon: ['Между чанами верёвка со связками пряжи.', 'На ближайшей связке выцветшая синяя лента.'] },
    'Похоже на условный знак нашей проводницы?', { goal: 'Сверить цвет и место метки' }, [],
    { control: true, story: { recalled: recalled('interaction', 'Проводница', 'Проводница просила искать синюю ленту на пряже. Так она пометит нужную связку.') } }),
  scene(20, { location: 'У входа в ратушу', canon: ['К стене прислонены две лестницы. Одна у окна, другая под часами.'] },
    'Лезу по лестнице.', { goal: 'Подняться', constraints: ['Неясно, по какой лестнице. Герой на земле.'] },
    [event('ActionDeclared', { action: 'Подняться по лестнице' })], { control: true }),
  scene(21, { location: 'Мост', canon: ['Ступени ведут к самой воде. Река замёрзла.'], landmarks: [{ label: 'ступени к воде', where: 'у моста' }] },
    'Говорю Лису: «Она учила меня здесь не бояться глубины».',
    { roleplay_speech: true, goal: 'Заговорить о бабушке', outcome: 'auto_success' }, [done('Поделиться с Лисом воспоминанием')],
    { control: true, story: { heroes: [{ ...hero, backstory: 'Каждое лето бабушка учила Мару плавать под этим мостом.' }, companion] } }),
  scene(22, { location: 'Двор гостиницы', canon: ['Полдень. Место на козлах почтовой кареты пустует.'] },
    'Подождём немного. Кучер покажется?', { wait: { until: 'полдень', already: true } }, [event('WorldTimeAdvanced', { minutes: 5 })], { control: true }),
  scene(23, { location: 'У перевозчика', canon: ['На пристани ждёт перевозчик Савел.'] },
    'Мы с Савелом теперь в расчёте за ночлег?', { goal: 'Проверить, остался ли долг за ночлег' },
    [event('NpcPromiseResolved', { promise_id: 'p2', status: 'fulfilled', consequence_delta: 8 })],
    { control: true, story: { present_npcs: [{ id: 's', name: 'Савел', known_by_name: true, role: 'перевозчик' }] } }),
  scene(24, { location: 'Театр', canon: ['Подмостки из сосновых досок. На заднике выцветший лес.'] },
    'Получится прочесть подпись, не снимая задник?', { goal: 'Разобрать подпись', outcome_detail: 'Видна заглавная буква «В». Остальные буквы стёрты.' },
    [checked('investigation', false)], { control: true }),
)
cases.find(row => row.id === 23).brief.known_environment.social_consequences = [
  { promise_id: 'p2', npc_id: 's', direction: 'party_to_npc', status: 'fulfilled', text: 'За ночлег починить Савелу сеть.', consequence_delta: 8 },
]
