import { ArrowBigUp, CircleDot, Crosshair, Diamond, Dices, Focus, Hourglass, Orbit, ShieldCheck, Sparkles, Swords } from 'lucide-react'
import type { Player } from './types'
import type { SpellbookSpell } from './SpellDetail'
import { RibbonGlyph } from './RibbonGlyph'
import { spellCardData } from './spell-card-data'
import { hudMeasurements } from './world-combat-measures'

export type SpellCardContext = {
  hero?: Player | null
  ruleset?: string
  slotLevel?: number
}

type Props = SpellCardContext & {
  spell: SpellbookSpell
  expanded?: boolean
  notice?: string | null
  stock?: string
}

const { describeDistances } = hudMeasurements(true)

function RollIcon({ formula }: { formula: string }) {
  const die = /[кkd](4|6|8|10|12|20)(?!\d)/iu.exec(formula)?.[1]
  if (!die) return <Dices aria-hidden="true" size={21} />
  const outline = die === '4' ? 'M15 2 29 26H1Z'
    : die === '6' ? 'M2 7 15 1 28 7V22L15 29 2 22Z'
      : die === '8' ? 'M15 1 28 15 15 29 2 15Z'
        : die === '10' ? 'M15 1 27 9 29 16 15 29 1 16 3 9Z'
          : 'M15 1 25 5 29 15 25 25 15 29 5 25 1 15 5 5Z'
  return <svg className="spell-face" viewBox="0 0 30 30" aria-hidden="true">
    <path d={outline} fill="currentColor" fillOpacity=".24" stroke="currentColor" />
    {die === '6' ? <path d="M2 7 15 12 28 7M15 12V29" stroke="currentColor" opacity=".6" fill="none" />
      : <path d="M15 2 7 20 23 20Z" opacity=".26" fill="currentColor" />}
    <text x="15" y={die === '4' || die === '6' ? 22 : 19} fill="#fff5df" textAnchor="middle">{die}</text>
  </svg>
}

export function SpellCard({ spell, hero, slotLevel, ruleset, expanded, notice, stock }: Props) {
  const score = spell.spellcastingAbility && hero?.abilities?.[spell.spellcastingAbility]
  const data = spellCardData(spell, {
    heroLevel: hero?.level, ruleset, slotLevel,
    modifier: score == null ? undefined : Math.floor((score - 10) / 2),
  })
  const reference = spell.mechanicsSupport === 'heuristic' || spell.mechanicsSupport === 'ruling-only'
  const school = [spell.school, spell.level ? spell.level + '-й круг' : 'Заговор'].filter(Boolean).join(' · ')
  const duration = /^мгновенн/iu.test(data.duration) ? '' : data.duration
  const casting = spell.actionType ?? 'action'
  return <section className="spell-reading" aria-label={spell.name}>
    <div className="spell-reading-text">
      <div className="spell-reading-mark">
        <RibbonGlyph id={spell.id} kind="spell" detailKind={spell.kind ?? undefined} damageType={spell.damageType} hint={spell.name} priority />
      </div>
      <h2>{spell.name}</h2>
      <div className="spell-reading-school">{school}</div>
      {reference && <strong className="spell-reading-warning">Только для чтения</strong>}
      {data.rolls.map((roll, index) => <div key={index} className="spell-reading-roll" data-damage={spell.damageType} data-heal={roll.label.includes('лечен')}>
        {roll.range && <div><b>{roll.range}</b> {roll.label}</div>}
        {roll.dice && <span><RollIcon formula={roll.dice} /><strong>{roll.dice}</strong> {roll.type}</span>}
      </div>)}
      {data.description && <p>{describeDistances(data.description)}</p>}
      {data.success && <p className="spell-reading-success">{describeDistances(data.success)}</p>}
      {(duration || data.conditions.length > 0) && <div className="spell-reading-line spell-reading-effects">
        {data.conditions.map(condition => <span key={condition}><Sparkles />{condition}</span>)}
        {duration && <span><Hourglass />{duration}</span>}
      </div>}
    </div>
    {data.upgrade && <div className="spell-reading-upgrade"><ArrowBigUp aria-hidden="true" />
      <div>{describeDistances(data.upgrade)}
        {expanded && data.scaling.length > 0 && <details><summary>Как меняется эффект</summary>
          {data.scaling.map(line => <div key={line}>{describeDistances(line)}</div>)}
        </details>}
      </div>
    </div>}
    <div className="spell-reading-line spell-reading-measures">
      {data.range && <span><Crosshair />{data.range}</span>}
      {data.area && <span><Orbit />{data.area}</span>}
      {data.check && data.check.split(' · ').map(check => <span key={check}>
        {check.startsWith('Спасбросок') ? <ShieldCheck /> : <Swords />}{check}
      </span>)}
      {data.concentration && <span><Focus />Концентрация</span>}
    </div>
    {notice && <div className="spell-reading-warning">{describeDistances(notice)}</div>}
    {(data.casting || data.cost || stock) && <div className="spell-reading-line spell-reading-cost" data-casting={casting}>
      {data.casting && <span><CircleDot />{data.casting}</span>}
      {data.cost && <span><Diamond />{data.cost}</span>}
      {stock && <small>{stock}</small>}
    </div>}
  </section>
}
