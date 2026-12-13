import { useState, type ReactNode } from 'react'
import {
  Activity, Anvil, Axe, Bug, Cog, Flag, KeyRound, ScanSearch, Snowflake, BadgeCheck, BicepsFlexed, Bird, BookOpen, Brain, Castle, Check, ChevronUp,
  Clover, Compass, Crown, Cross, Crosshair, Drama, Droplets, Eye, Feather, Flame, Footprints,
  Ghost, Hand, HeartPulse, Languages, Leaf, LockKeyhole, Moon, Mountain, Music, PawPrint,
  PersonStanding, ScrollText, Shield, ShieldCheck, ShieldHalf, Skull, Sparkles, Star, Sun,
  Sword, Swords, Target, Telescope, TreePine, WandSparkles, Waves, Wind, Zap, type LucideIcon,
} from 'lucide-react'
import { ABILITY_LABELS } from './app-shared'
import { subclassDescriptions } from './subclass-descriptions'
import type { Player } from './types'
import './development-choices.css'

const symbols: Record<string, LucideIcon> = {
  actor: Drama, athlete: BicepsFlexed, alert: Eye, 'war-caster': WandSparkles, grappler: Hand,
  lucky: Clover, 'mounted-combatant': PawPrint, observant: Telescope, 'martial-adept': Swords,
  'inspiring-leader': Crown, 'savage-attacker': Axe, 'tavern-brawler': BicepsFlexed,
  'lightly-armored': Feather, 'moderately-armored': ShieldHalf, 'heavily-armored': Shield,
  'dual-wielder': Swords, 'dungeon-delver': Compass, durable: Activity, healer: Cross,
  'great-weapon-master': Axe, 'polearm-master': Sword, 'weapon-master': Swords,
  'medium-armor-master': ShieldHalf, 'heavy-armor-master': ShieldCheck, 'shield-master': Shield,
  'spell-sniper': Crosshair, sharpshooter: Target, charger: Zap, 'defensive-duelist': Sword,
  skilled: BadgeCheck, 'keen-mind': Brain, mobile: Footprints, 'magic-initiate': WandSparkles,
  skulker: Moon, 'ritual-caster': ScrollText, 'elemental-adept': Flame, resilient: HeartPulse,
  sentinel: Castle, 'mage-slayer': Sword, tough: HeartPulse, 'crossbow-expert': Crosshair, linguist: Languages,
}
const themes: [RegExp, LucideIcon][] = [
  [/^ци$/i, Zap], [/движение|бег по стенам/i, Footprints], [/увёртлив/i, Wind],
  [/целостность|чистота тела/i, HeartPulse], [/ловк|подвиж/i, Footprints], [/телослож/i, Activity],
  [/интеллект/i, Brain], [/харизм/i, Drama],
  [/упокоен|нежит|наследник троих/i, Skull], [/домен мира|искуплен/i, Bird], [/порядк|оградител|смотрител/i, ShieldCheck],
  [/пастыр|кавалер|дрейк/i, PawPrint], [/снов/i, Moon], [/боевых искусств|мести|самурай/i, Swords],
  [/мистическ|рунн|преобразовател/i, WandSparkles], [/эх[ао]|фантом/i, Ghost], [/клятвопреступник|исчадие|воплотител/i, Flame],
  [/покорен/i, Crown], [/горизонт|скаут/i, Compass], [/фей|фея/i, Leaf], [/роя/i, Bug], [/^вор( |$)/i, KeyRound],
  [/комбинатор/i, Brain], [/сыщик/i, ScanSearch], [/божествен|небожител/i, Sun], [/заводная/i, Cog],
  [/бездон/i, Waves], [/гени[йе]|вызывател/i, Star], [/писцов/i, ScrollText], [/прорицател/i, Eye],
  [/знаменос/i, Flag], [/зимний/i, Snowflake],
  [/ладон|рук|кулак|захват/i, Hand], [/стихи|волн|моря|воды/i, Waves], [/тен[ьи]|сумер|лун|мрак|ноч/i, Moon],
  [/смерт|некром|убий/i, Skull], [/кэнс|меч|клин|дуэл|оруж/i, Sword], [/пьян|кров/i, Droplets],
  [/солн|свет|рассвет/i, Sun], [/астрал|звёзд|звезд/i, Star], [/милосер|жизн|леч|исцел/i, HeartPulse],
  [/дракон|огн|плам|адск/i, Flame], [/гром|бур|молн|шок/i, Zap], [/разум|псих|ум[а ]|мудр/i, Brain],
  [/охот|лучник|стрел|метк/i, Target], [/доспех|защит|оборон|страж|предан/i, Shield],
  [/звер|тотем|волк|тигр/i, PawPrint], [/дух|призрак|предк/i, Ghost], [/лес|дерев/i, TreePine],
  [/земл|гор[аы]|великан/i, Mountain], [/природ|спор|друид|древн/i, Leaf], [/ветр|шквал|воздух/i, Wind],
  [/птиц|ворон|полёт/i, Bird], [/шаг|ход|рывок|бег/i, Footprints], [/сил|атлет|берсерк|удар/i, BicepsFlexed],
  [/знан|школ|книг|учён/i, BookOpen], [/кузн|ремесл/i, Anvil], [/песн|коллег|вдохнов/i, Music],
  [/обман|иллюз|очар/i, Drama], [/наблюд|виден|вниман/i, Eye], [/корон|слав|лидер/i, Crown],
  [/бой|битв|войн|атак|воин|воител|чемпион/i, Swords], [/маг|колдов|чар/i, WandSparkles],
  [/монах|путь/i, PersonStanding], [/характеристик/i, ChevronUp],
]

export function ChoiceSymbol({ id, name }: { id: string; name: string }) {
  const Icon = symbols[id] ?? themes.find(([pattern]) => pattern.test(name))?.[1] ?? Sparkles
  return <Icon size={21} strokeWidth={1.7} aria-hidden="true" />
}

type Choice = { id: string; name: string; description: ReactNode; locked?: string }

export function ChoiceBook({ entries, selected, onChoose, children }: {
  entries: Choice[]; selected?: string; onChoose: (id: string) => void; children?: ReactNode
}) {
  const [preview, setPreview] = useState('')
  const shown = entries.find(entry => entry.id === preview) ?? entries.find(entry => entry.id === selected) ?? entries[0]
  if (!shown) return null
  return <div className="choice-book">
    <div className="choice-index">{entries.map(entry => <button key={entry.id} type="button"
      aria-pressed={entry.id === selected} aria-current={entry.id === shown.id}
      onClick={() => {
        setPreview(entry.id)
        if (!entry.locked && selected !== entry.id) onChoose(entry.id)
      }}>
      <ChoiceSymbol {...entry} /><span>{entry.name}</span>
      {entry.locked ? <LockKeyhole size={15} aria-label="Недоступно" /> : entry.id === selected && <Check size={17} aria-label="Выбрано" />}
    </button>)}</div>
    <div className="choice-reading" aria-live="polite">
      <strong>{shown.name}</strong>
      {shown.locked && <p className="invalid">{shown.locked}</p>}
      {shown.description}
      {selected === shown.id && children}
    </div>
  </div>
}

export function SubclassBook({ options, value, onChange, onShowLevels }: {
  options: { id: string; name: string }[]; value?: string; onChange: (name: string) => void; onShowLevels?: () => void
}) {
  return <ChoiceBook entries={options.map(entry => ({ ...entry, description: <>
      <p>{subclassDescriptions[entry.id]}</p>
      <small>{entry.id.startsWith('2024-')
        ? 'Только справка. Особые механики этого подкласса 2024 пока не исполняются.'
        : 'Описание по книге. В таблице уровней отмечено, какие умения работают в игре.'}</small>
    </> }))}
    selected={options.find(entry => entry.name === value)?.id}
    onChoose={id => onChange(options.find(entry => entry.id === id)!.name)}>
    {onShowLevels && <button type="button" className="game-action is-compact" onClick={onShowLevels}>Умения по уровням</button>}
  </ChoiceBook>
}

export function AbilityIncreases({ scores, choice: points, onChange }: {
  scores: Player['abilities']; choice: string[]; onChange: (value: string[]) => void
}) {
  return <div className="increase-picker">
    <p>Добавьте 2 очка к одной характеристике или по 1 к двум. Максимум — 20.</p>
    {Object.entries(ABILITY_LABELS).map(([id, name]) => {
      const score = scores[id as keyof typeof scores]
      const gain = points.filter(point => point === id).length
      return <div key={id}>
        <span>{name}</span><b>{score}{gain > 0 && <em> → {score + gain}</em>}</b>
        <button type="button" aria-label={name + ' +1'} aria-pressed={gain === 1} disabled={score >= 20}
          onClick={() => onChange(gain === 1 ? points.filter(point => point !== id) : [...points.filter(point => point !== id).slice(-1), id])}>+1</button>
        <button type="button" aria-label={name + ' +2'} aria-pressed={gain === 2} disabled={score > 18}
          onClick={() => onChange(gain === 2 ? [] : [id, id])}>+2</button>
      </div>
    })}
  </div>
}
