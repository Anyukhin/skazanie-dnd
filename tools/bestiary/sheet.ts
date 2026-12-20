import { esc, type Ability, type Monster } from './types'

export const sections: Record<string, string> = {
  actions: 'Действия', bonus_actions: 'Бонусные действия', reactions: 'Реакции',
  traits: 'Свойства', spellcasting: 'Заклинания', features: 'Особенности',
  legendary_actions: 'Легендарные действия', lair_actions: 'Действия логова',
}
const labels: Record<string, string> = {
  aberration: 'Аберрация', beast: 'Зверь', celestial: 'Небожитель', construct: 'Конструкт', dragon: 'Дракон',
  elemental: 'Элементаль', fey: 'Фея', fiend: 'Исчадие', giant: 'Великан', humanoid: 'Гуманоид',
  monstrosity: 'Монстр', ooze: 'Слизь', plant: 'Растение', undead: 'Нежить',
  tiny: 'крошечный', small: 'маленький', medium: 'средний', large: 'большой', huge: 'огромный', gargantuan: 'громадный',
  str: 'Сил', dex: 'Лов', con: 'Тел', int: 'Инт', wis: 'Мдр', cha: 'Хар',
  walk: 'ходьба', swim: 'плавание', fly: 'полёт', climb: 'лазание', burrow: 'копание',
  stealth: 'Скрытность', survival: 'Выживание', intimidation: 'Запугивание', athletics: 'Атлетика',
  deception: 'Обман', perception: 'Восприятие', religion: 'Религия', persuasion: 'Убеждение',
  medicine: 'Медицина', arcana: 'Магия', history: 'История', insight: 'Проницательность',
  investigation: 'Анализ', acrobatics: 'Акробатика', nature: 'Природа',
  darkvision_ft: 'тёмное зрение', passive_perception: 'пассивное восприятие', blindsight_ft: 'слепое зрение',
  truesight_ft: 'истинное зрение', tremorsense_ft: 'чувство вибрации',
  bludgeoning: 'дробящий', piercing: 'колющий', slashing: 'рубящий', acid: 'кислота', cold: 'холод',
  fire: 'огонь', force: 'силовое поле', lightning: 'электричество', thunder: 'звук', necrotic: 'некротический',
  poison: 'яд', psychic: 'психический', radiant: 'излучение',
  exhaustion: 'истощение', poisoned: 'отравление', charmed: 'очарование', prone: 'сбит с ног',
  blinded: 'ослепление', frightened: 'испуг', deafened: 'глухота', grappled: 'захват', paralyzed: 'паралич',
  petrified: 'окаменение', restrained: 'опутанность', unconscious: 'без сознания', stunned: 'ошеломление',
  'nonmagical-attacks': 'немагические атаки', 'nonmagical-attacks-except-silvered': 'немагические атаки, кроме посеребрённых',
  'nonmagical-weapons': 'немагическое оружие', 'disadvantage-next-attack': 'помеха на следующую атаку',
  burning: 'горение', untyped: 'без типа',
  'nonmagical-attacks-except-adamantine': 'немагические атаки, кроме адамантиновых',
  common: 'общий', goblin: 'гоблинский', draconic: 'драконий', orc: 'орочий', gnoll: 'гнолльский', abyssal: 'бездны',
  ignan: 'игнан', creator_languages: 'языки создателя', infernal: 'инфернальный', one_creator_language: 'один язык создателя',
  languages_known_in_life: 'языки, известные при жизни', elvish: 'эльфийский', deep_speech: 'глубинная речь',
  all: 'все языки', creator_language: 'язык создателя', auran: 'ауран', terran: 'терран', aquan: 'акван',
  undercommon: 'подземный общий', cone: 'конус', line: 'линия', sphere: 'сфера', cube: 'куб',
  melee: 'вблизи', ranged: 'издалека',
}
const statusText = { verified: 'Проверено', partial: 'Частично', reference: 'Справка' }
const statusHint = {
  verified: 'Для этого варианта есть серверная проверка',
  partial: 'Реализована часть правила, возможны ограничения',
  reference: 'Автоматическое применение не подтверждено',
}
const signed = (v: unknown) => Number(v) >= 0 ? '+' + v : String(v)
const term = (v: unknown) => labels[String(v)] ?? String(v ?? '')
const obj = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
const array = (v: unknown): unknown[] => Array.isArray(v) ? v : []
const terms = (v: unknown) => array(v).map(i => {
  const part = obj(i)
  return part.types ? array(part.types).map(term).join(', ') + ' (' + term(part.condition) + ')' : term(i)
}).join(', ')
const list = (v: unknown, mod = false) => Object.entries(obj(v)).filter(([,n]) => typeof n === 'number')
  .map(([k,n]) => term(k) + ' ' + (mod ? signed(n) : n) + (k.endsWith('_ft') ? ' фт.' : '')).join(', ')
const row = (title: string, value: unknown) => value === '' || value == null ? '' : '<div><dt>' + title + '</dt><dd>' + esc(value) + '</dd></div>'
export function raw(title: string, data: unknown) {
  return '<details><summary>' + title + '</summary><pre>' + esc(JSON.stringify(data, null, 2)) + '</pre></details>'
}
export function line(m: Monster) {
  return [term(m.creatureType), term(m.size), m.side + ' × ' + m.side + ' кл.'].join(' · ')
}

export function stats(m: Monster) {
  const b = m.statBlock, langs = obj(b.languages)
  const speed = Object.entries(obj(b.speed_ft)).map(([k, v]) => term(k) + ' ' + v + ' фт.').join(', ') || (b.speed != null ? b.speed + ' фт.' : '')
  const ability = Object.entries(obj(b.abilities)).map(([k, v]) =>
    '<div><span>' + esc(term(k)) + '</span><b>' + esc(v) + '</b><small>' + signed(Math.floor((Number(v) - 10) / 2)) + '</small></div>').join('')
  const top = [['Хиты', m.hp], ['КД', m.ac], ['Опасность', m.cr], ['Опыт', m.xp]].filter(([,n]) => n != null)
  const other = [
    row('Уровень', b.level), row('Кости хитов', obj(b.hit_points).formula), row('Защита', obj(b.armor_class).details_ru),
    row('Инициатива', b.initiative_bonus != null ? signed(b.initiative_bonus) : ''), row('Бонус мастерства', b.proficiency_bonus != null ? signed(b.proficiency_bonus) : ''),
    row('Спасброски', list(b.saving_throws, true)), row('Навыки', list(b.skills, true)), row('Чувства', list(b.senses)),
    row('Языки', langs.notes_ru || terms(langs.spoken)), row('Только понимает', !langs.notes_ru ? terms(langs.understood_only) : ''),
    row('Сопротивление', terms(b.damage_resistances)), row('Иммунитет к урону', terms(b.damage_immunities)),
    row('Иммунитет к состояниям', terms(b.condition_immunities)), row('Уязвимости', terms(b.damage_vulnerabilities)),
    row('Тактика', array(b.tactics).join('. ')),
  ].join('')
  return '<div class="numbers">' + top.map(([k,v]) => '<div><b>' + esc(v) + '</b><span>' + k + '</span></div>').join('') +
    '</div><div class="attributes">' + ability + '</div><dl>' + row('Скорость', speed) + '</dl>' +
    (other ? '<details><summary>Навыки, защита и чувства</summary><dl>' + other + '</dl></details>' : '')
}

function mechanics(a: Ability, m: Monster) {
  const p = a.parameters, hit = obj(p.on_hit), mech = obj(p.mechanics), area = obj(p.area), save = obj(p.save)
  const parts: string[] = []
  const action = (id: unknown) => m.abilities.find(i => i.entryId === 'actions:' + id || i.id === id)?.name ?? String(id)
  const combos = array(p.sequences).map(seq => array(seq).map(each => {
    const r = obj(each)
    return r.count + ' × ' + action(r.action_id) + (r.mode ? ' ' + term(r.mode) : '')
  }).join(' + ')).filter(Boolean)
  if (combos.length) parts.push(combos.join(' или '))
  if (p.attacks) parts.push(String(p.attacks) + (p.action_id ? ' × ' + action(p.action_id) : ' атаки'))
  for (const [k,v] of Object.entries(obj(p.action_counts))) parts.push(v + ' × ' + action(k))
  if (p.attack_modifier != null) parts.push(signed(p.attack_modifier) + ' к попаданию')
  if (p.reach_ft) parts.push(p.reach_ft + ' фт. вблизи')
  if (p.range_ft) {
    const r = obj(p.range_ft)
    parts.push((r.normal ? [r.normal, r.long].filter(Boolean).join('/') : p.range_ft) + ' фт.')
  }
  if (p.range_feet) parts.push([p.normal_range_feet, p.range_feet].filter(Boolean).join('/') + ' фт.')
  if (area.shape === 'space') parts.push('все существа в пространстве элементаля')
  else if (area.shape) parts.push(term(area.shape) + ' ' + [area.length_ft ?? area.radius_ft ?? area.size_ft, area.width_ft].filter(Boolean).join(' × ') + ' фт.')
  if (p.radius_feet) parts.push('радиус ' + p.radius_feet + ' фт.')
  for (const d of [...array(p.damage), p, hit]) {
    const item = obj(d)
    const expression = item.expression ?? item.damage_expression ?? item.damage_amount
    if (expression != null) parts.push(String(expression) + ' ' + term(item.type ?? item.damage_type) + (item.average != null ? ' (в среднем ' + item.average + ')' : ''))
  }
  const dc = save.dc ?? p.save_dc ?? mech.save_dc
  if (dc) parts.push('спасбросок ' + term(save.ability ?? p.save_ability ?? mech.save_ability ?? p.ability) + ' СЛ ' + dc)
  if (save.success === 'half_damage' || p.half_on_save) parts.push('при успехе половина урона')
  if (hit.condition) parts.push(term(hit.condition) + (hit.target_size_max ? ' (размер до «' + term(hit.target_size_max) + '»)' : ''))
  if (hit.escape_dc) parts.push('освобождение СЛ ' + hit.escape_dc)
  if (hit.max_grappled_targets) parts.push('целей в захвате до ' + hit.max_grappled_targets)
  if (p.condition) parts.push(term(p.condition))
  if (mech.armor_class_bonus) parts.push(signed(mech.armor_class_bonus) + ' к КД')
  if (p.cost) parts.push('стоимость ' + p.cost)
  if (typeof p.uses === 'number') parts.push('применений ' + p.uses)
  const re = obj(p.recharge)
  if (re.die) parts.push('перезарядка ' + array(re.success).join('–') + ' на ' + re.die)
  return parts.join(' · ')
}

export function ability(a: Ability, m: Monster, carriers?: number, common = '') {
  const numbers = mechanics(a, m)
  const effect = a.raw.effect_ru
  const description = [a.summary !== common && a.summary, effect && effect !== a.summary ? effect : ''].filter(Boolean).join(' ')
  const name = carriers ? '<a href="#ability/' + esc(a.id) + '" title="Открыть в указателе умений">' + esc(a.name) +
    (carriers > 1 ? ' <small>· носителей ' + carriers + '</small>' : '') + '</a>' : esc(a.name)
  const details = Object.keys(a.parameters).length || a.evidence.length
    ? raw('Все параметры', { ...a.parameters, ...(a.evidence.length ? { tests: a.evidence } : {}) }) : ''
  return '<div class="ability"><h4>' + name + '<span class="' + a.status + '" title="' + esc(a.supportNote || statusHint[a.status]) + '">' +
    statusText[a.status] + '</span></h4>' + (description ? '<p>' + esc(description) + '</p>' : '') +
    (numbers ? '<strong>' + esc(numbers) + '</strong>' : '') + (a.supportNote ? '<details><summary>Поддержка в игре</summary>' + esc(a.supportNote) + '</details>' : '') + details + '</div>'
}
