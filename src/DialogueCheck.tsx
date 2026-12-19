import {
  checkTarget, difficultyText, hasModifiers, previewFormula, recordedFormula, rollMode, signedBonus,
  type DialogueBreakdown, type DialoguePreview,
} from './dialogue-check'

function modifiers(data: DialoguePreview, abilities: Record<string, string>) {
  const values = [`${abilities[data.ability] ?? 'Характеристика'} ${signedBonus(data.ability_modifier)}`]
  if (data.proficiency_bonus) values.push((data.expertise ? 'Компетентность ' : 'Владение ') + signedBonus(data.proficiency_bonus))
  if (data.borrowed_knowledge) values.push('Заимствованные знания')
  if (data.skill_empowerment) values.push('Усиление навыка')
  if (data.tavern_bonus) values.push('Бонус таверны ' + signedBonus(data.tavern_bonus))
  return values.join(' · ')
}

export function DialogueEstimate({ preview, dc, abilities, index }: {
  preview?: DialoguePreview
  dc?: number
  abilities: Record<string, string>
  index: number
}) {
  if (!hasModifiers(preview)) return null
  return <details className="dialogue-preview">
    <summary aria-label={`Оценить шансы для ответа ${index + 1}`}>Оценить шансы · {previewFormula(preview)}</summary>
    <div>
      <strong>{checkTarget(preview, dc)}</strong>
      <span>{rollMode(preview)}</span>
      <span>{modifiers(preview, abilities)}</span>
      {preview.guidance && <span>Указание добавит 1к4 к проверке.</span>}
      {preview.bardic_die && <span>При неудаче расходуется вдохновение барда.</span>}
    </div>
  </details>
}

export function DialogueResult({ summary, saved, abilities }: {
  summary: string
  saved?: DialogueBreakdown
  abilities: Record<string, string>
}) {
  const formula = recordedFormula(saved)
  if (!saved || !formula) return <p className="npc-check-summary">{summary}</p>
  return <details className="dialogue-breakdown npc-check-summary">
    <summary>{summary} · Расчёт</summary>
    <div>
      <strong>{formula} · {difficultyText(saved.dc)}</strong>
      <span>{rollMode(saved)} · {saved.dice.join(', ')}{saved.dice.length > 1 && ' · учтено ' + saved.kept}</span>
      {saved.halfling_luck_original_natural != null && saved.halfling_luck_reroll_natural != null &&
        <span>Везение полурослика · {saved.halfling_luck_original_natural} → {saved.halfling_luck_reroll_natural}</span>}
      <span>{modifiers(saved, abilities)}</span>
      {saved.guidance_roll != null && <span>Указание {signedBonus(saved.guidance_roll)}</span>}
      {saved.bardic_inspiration != null && <span>Вдохновение барда {signedBonus(saved.bardic_inspiration)}</span>}
    </div>
  </details>
}
