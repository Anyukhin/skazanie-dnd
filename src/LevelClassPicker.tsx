import { DND_CLASS_OPTIONS } from './combat-actions'
import { classToolOptions } from './PhbCharacterOptions'
import { classIncreases, classSheet, type LevelClassChoice, type levelClassPlan } from './multiclass'
import { levelRows } from './LevelTable'
import type { PhbCharacterOptionsCatalog } from './phb-character-types'
import type { CatalogPolicy, DndClassKey, Player } from './types'
import './level-class-picker.css'

export function LevelClassPicker({ player, plan, choice, onChange, catalog, policy }: {
  player: Player; plan: ReturnType<typeof levelClassPlan>; choice: LevelClassChoice
  onChange: (choice: LevelClassChoice) => void; catalog?: PhbCharacterOptionsCatalog; policy?: CatalogPolicy
}) {
  const { current, next, option, groups, skills, skillsRequired, subclasses, subclassRequired, selected } = plan
  const knownTools = player.creationBenefits?.tool_proficiencies
  const instruments = catalog && option.key === 'bard' && !current.level
    ? classToolOptions(catalog.classes.find(entry => entry.id === 'bard') ?? null, catalog)
      .filter(item => !Array.isArray(knownTools) || !knownTools.includes(item.id)) : []
  const rows = levelRows({ player: current, policy, catalog, rulesetId: 'dnd_5e_2014',
    increases: classIncreases(option.key), subclassLevel: option.subclassLevel })
  return <section className="level-class-picker">
    <label>Класс следующего уровня
      <select value={choice.class_id} onChange={event => onChange({ class_id: event.target.value as DndClassKey })}>
        {DND_CLASS_OPTIONS.map(({ key, label }) => {
          const level = classSheet(player, key).level
          return <option key={key} value={key}>{label} · {level ? level + ' → ' + (level + 1) : 'новый класс'}</option>
        })}
      </select>
    </label>
    <p>Уровень героя {player.level} → {player.level + 1}. {option.label} {current.level} → {next.level}.</p>
    {rows[current.level]?.entries.length > 0 && <p>По таблице класса — {rows[current.level].entries.map(entry => entry.name).join(', ')}.</p>}
    {skillsRequired && <label>Новый навык<select value={choice.multiclass_skill ?? ''} onChange={event => onChange({ ...choice, multiclass_skill: event.target.value })}>
      <option value="">Выберите навык</option>{skills.map(skill => <option key={skill.id} value={skill.id}>{skill.name}</option>)}
    </select></label>}
    {instruments.length > 0 && <label>Музыкальный инструмент<select value={choice.multiclass_instrument ?? ''} onChange={event => onChange({ ...choice, multiclass_instrument: event.target.value })}>
      <option value="">Выберите инструмент</option>{instruments.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select></label>}
    {subclassRequired && <label>Подкласс<select value={choice.multiclass_subclass ?? ''} onChange={event => onChange({ ...choice, multiclass_subclass: event.target.value, multiclass_features: undefined })}>
      <option value="">Выберите подкласс</option>{subclasses.map(entry => <option key={entry.id} value={entry.name}>{entry.name}</option>)}
    </select></label>}
    {groups.map(group => <fieldset key={group.id}>
      <legend>{group.name} · выберите {group.choiceCount}</legend>
      {group.options.map(item => <label key={item.id}><input type="checkbox" checked={selected.includes(item.id)}
        disabled={Boolean(item.minimumLevel && item.minimumLevel > next.level) || current.selectedFeatureIds?.includes(item.id)
          || player.selectedFeatureIds?.includes(item.id) || Object.values(player.classFeatures ?? {}).some(ids => ids?.includes(item.id))}
        onChange={event => onChange({ ...choice, multiclass_features: event.target.checked
          ? [...selected, item.id] : selected.filter(id => id !== item.id) })} /> {item.name}</label>)}
    </fieldset>)}
    {!current.level && <p>Требования к характеристикам проверит сервер. Заклинания нового класса можно выбрать после повышения на шаге «Магия».</p>}
  </section>
}
