import { useState } from 'react'
import { ABILITY_LABELS } from './app-shared'
import { developmentActions, fightingStyleRows } from './character-progression'
import { monkFeatureDescriptions } from './subclass-descriptions'
import { subclassActionNotes, subclassMilestonesFor } from './subclass-milestones'
import { ChoiceSymbol } from './DevelopmentChoices'
import { CombatIcon } from './CombatIcon'
import { mechanicsSupportPresentation } from './tactical-ui'
import type { CatalogPolicy, Player } from './types'
import type { PhbCharacterOptionsCatalog } from './phb-character-types'

type Entry = { id: string; name: string; status: string; description: string; action?: boolean; note?: string }

const descriptions: Record<string, string> = {
  'monk-boevye-iskusstva': 'Бонусным действием можно провести безоружную атаку.',
  'monk-terpelivaya-oborona': 'За 1 ци вы можете уклоняться бонусным действием.',
  'monk-shkval-udarov': 'За 1 ци можно нанести два безоружных удара бонусным действием.',
  'monk-postup-vetra': 'Потратив ци, можно быстрее переместиться и выйти из боя.',
  'monk-otrazhenie-snaryadov': 'Реакцией можно уменьшить урон от попадания снаряда и при полном поглощении урона поймать его.',
  'monk-medlennoe-padenie': 'Реакцией можно уменьшить урон от падения на пятикратный уровень монаха.',
  'monk-oshelomlyayuschiy-udar': 'При попадании можно потратить 1 ци, чтобы ошеломить цель, если она провалит спасбросок Телосложения.',
}

// Пассивные правила не приходят в combatActions. Это справка об условиях,
// а фактические КД, скорость и остаток ци по-прежнему определяет сервер.
const monkPassives = [
  { level: 1, name: 'Защита без доспехов', description: 'Без доспехов и щита монах может получить КД 10 + модификаторы Ловкости и Мудрости.' },
  { level: 2, name: 'Ци', description: 'Максимальный запас ци равен уровню монаха. Запас восстанавливается после короткого или долгого отдыха.' },
  { level: 2, name: 'Движение без доспехов', description: 'Без доспехов и щита скорость увеличивается на 10 футов.' },
  { level: 6, name: 'Движение без доспехов +15', description: 'Без доспехов и щита прибавка к скорости возрастает с 10 до 15 футов.' },
  { level: 7, name: 'Увёртливость', description: 'Если спасбросок Ловкости обычно уменьшает урон вдвое, при успехе вы не получаете урона, а при провале получаете половину. Нужна дееспособность.' },
  { level: 9, name: 'Бег по стенам и воде', description: 'По правилам книги монах может во время движения пробежать по вертикальной поверхности или жидкости.', reference: true },
  { level: 10, name: 'Движение без доспехов +20', description: 'Без доспехов и щита прибавка к скорости возрастает с 15 до 20 футов.' },
]

export type LevelTableProps = {
  player: Player; policy?: CatalogPolicy; rulesetId?: string; catalog?: PhbCharacterOptionsCatalog
  increases: number[]; subclassLevel?: number; query?: string
}

export function levelRows({ player, policy, rulesetId, catalog, increases, subclassLevel }: LevelTableProps) {
  const rows = Array.from({ length: 12 }, (_, index) => ({ level: index + 1, entries: [] as Entry[] }))
  const classicMonk = rulesetId === 'dnd_5e_2014' && player.characterClass === 'monk'
  const actions = developmentActions(player, rulesetId, policy)
  for (const item of subclassMilestonesFor(player, rulesetId, policy)) {
    if (actions.some(({ action }) => action.minimumLevel === item.level && action.name === item.name)) continue
    rows[item.level - 1].entries.push({ ...item, id: item.name, status: 'Справка по подклассу',
      note: 'Правило из книги. Эта запись сама по себе не даёт игрового действия.' })
  }
  for (const style of fightingStyleRows(player, rulesetId, policy)) {
    if (style.id === 'fighting-style-protection' && actions.some(({ action }) => action.id === player.characterClass + '-zaschita')) continue
    rows[style.level - 1].entries.push({ ...style, status: 'Выбранный боевой стиль' })
  }
  if (classicMonk) {
    for (const item of [
      { level: 5, name: 'Дополнительная атака', description: 'Действием «Атака» можно дважды атаковать оружием.' },
      { level: 7, name: 'Спокойствие разума', description: 'Можно действием прекратить один эффект испуга или очарования на себе.' },
    ]) {
      if (item.level > player.level) rows[item.level - 1].entries.push({ ...item, id: item.name, status: 'Предстоит открыть' })
    }
  }
  for (const { action, projected } of actions) {
    const level = action.minimumLevel ?? 1
    const support = mechanicsSupportPresentation(action.mechanicsSupport, action.supportNote)
    const active = projected && (support.status === 'verified' || support.status === 'partial')
    const name = /[А-ЯЁ]{2,}/u.test(action.name) ? action.name[0].toUpperCase() + action.name.slice(1).toLowerCase() : action.name
    rows[level - 1]?.entries.push({
      id: action.id, name, action: true,
      status: active ? support.status === 'verified' ? 'Доступно в игре' : 'Работает частично'
        : projected && support.status === 'ruling-only' ? 'Требуется решение'
          : level > player.level ? 'Справка о будущем уровне' : projected ? 'Не исполняется автоматически' : 'Справка по классу',
      description: (!active && (descriptions[action.id] || (rulesetId === 'dnd_5e_2014' && subclassActionNotes[action.id]) || (classicMonk && monkFeatureDescriptions[action.id]))) || action.description,
      note: projected && support.status !== 'verified' ? support.explanation : undefined,
    })
  }
  if (classicMonk) {
    for (const item of monkPassives) {
      rows[item.level - 1].entries.push({ ...item, id: item.name, status: item.reference ? 'Только справка'
        : item.level > player.level ? 'Будущее умение' : 'Учитывается автоматически' })
    }
  }
  for (const { level, entries } of rows) {
    if (level === subclassLevel) entries.push({
      id: 'subclass', name: player.subclass || 'Выбор подкласса', status: player.subclass ? 'Выбрано' : 'Выбор героя',
      description: 'Подкласс определяет дополнительные умения героя. Подробности — на шаге выбора подкласса.',
    })
    const feat = level === 1 ? player.phbCreation?.feat : player.levelFeats?.[String(level)]
    const scores = player.abilityScoreIncreases?.[String(level)]
    if (feat) {
      const info = catalog?.feats.find(entry => entry.id === feat.id)
      entries.push({ id: feat.id, name: info?.name ?? feat.id, status: 'Черта получена',
        description: info?.description?.join(' ') || info?.summary || 'Черта сохранена в листе героя.',
        note: info?.mechanics_status === 'partial' ? 'Часть эффектов пока не применяется автоматически.' : undefined })
    } else if (increases.includes(level)) {
      entries.push({ id: 'increase', name: scores?.map(id => ABILITY_LABELS[id] + (scores.length === 1 ? ' +2' : ' +1')).join(', ') || 'Улучшение характеристик',
        status: scores ? 'Получено' : 'Выбор героя', description: scores ? 'Прибавка уже учтена в листе героя.' : 'Добавьте два очка к одной характеристике или по одному к двум.' })
    }
  }
  return rows
}

export function LevelTable(props: LevelTableProps) {
  const { player, query } = props
  const [picked, setPicked] = useState({ level: player.level, id: '' })
  const rows = levelRows(props)
  const visible = query ? rows.map(row => ({ ...row, entries: row.entries.filter(entry =>
    (entry.name + ' ' + entry.description).toLocaleLowerCase('ru').includes(query)) })).filter(row => row.entries.length) : rows
  const row = visible.find(item => item.level === picked.level) ?? visible[0]
  if (!row) return <p>Умения не найдены. Измените запрос.</p>
  const current = row.entries.find(entry => entry.id === picked.id) ?? row.entries[0]
  return <section className="level-book" aria-label="Классовые умения">
    <table><thead><tr><th>Ур.</th><th>Классовые умения и выборы</th></tr></thead>
      <tbody>{visible.map(item => <tr key={item.level} className={row.level === item.level ? 'reading' : ''}>
        <th scope="row"><button type="button" aria-pressed={row.level === item.level}
          aria-label={`Посмотреть уровень ${item.level}`} aria-current={item.level === player.level ? 'step' : undefined}
          onClick={() => setPicked({ level: item.level, id: '' })}>{item.level}</button></th>
        <td>{item.entries.length ? item.entries.map(entry => <button key={entry.id} type="button"
          aria-pressed={current === entry} onClick={() => setPicked({ level: item.level, id: entry.id })}>
          {entry.action ? <CombatIcon kind="action" id={entry.id} hint={entry.name} size={26} /> : <ChoiceSymbol {...entry} />}{entry.name}
        </button>) : '—'}</td>
      </tr>)}</tbody>
    </table>
    <div className="choice-reading" aria-live="polite">
      <small>{row.level === player.level ? 'Текущий уровень' : row.level < player.level ? 'Пройденный уровень' : 'Будущий уровень'} · {row.level}</small>
      {current ? <>
        <strong>{current.name}</strong><b>{current.status}</b>
        <p>{current.description}</p>{current.note && <small>{current.note}</small>}
      </> : <p>В справочнике нет новых умений для этого уровня.</p>}
    </div>
  </section>
}
