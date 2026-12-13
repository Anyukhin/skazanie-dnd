import { useState } from 'react'
import type { ReactNode } from 'react'

/**
 * Штриховые эмблемы классов — запасной рисунок, если рисованная иконка
 * `/assets/ui/class-icons/<id>.webp` не загрузилась. Берут цвет от карточки.
 */
const CLASS_EMBLEMS: Record<string, ReactNode> = {
  // Секира с двойным лезвием.
  barbarian: <><path d="M12 3v18" /><path d="M12 6c3-2 6-2 8 0-2 2-5 3-8 2Z" /><path d="M12 6c-3-2-6-2-8 0 2 2 5 3 8 2Z" /></>,
  // Лютня: корпус, гриф и колки.
  bard: <><ellipse cx="9" cy="16" rx="5" ry="5.5" /><circle cx="9" cy="16" r="1.6" /><path d="M12.5 12.5 18 6" /><path d="m17 4.5 2.5 2.5" /><path d="m19 3 2 2" /></>,
  // Храмовый символ: солнце над крестом.
  cleric: <><path d="M12 21V9" /><path d="M8 13h8" /><circle cx="12" cy="6" r="3" /><path d="M12 1v1.5M12 9.5V11M7 6H5.5M18.5 6H17" /></>,
  // Дубовый лист с прожилками.
  druid: <><path d="M12 21c0-8 4-14 9-16 1 8-3 15-9 16Z" /><path d="M12 21c-2-5-5-7-9-8 4-3 8-2 10 1" /><path d="M13 12.5 12 21" /></>,
  // Меч и щит.
  fighter: <><path d="M8 3v11l-2 2 3 3 3-3-2-2V3Z" /><path d="M16 5h5v6c0 4-2.5 6-5 7-2.5-1-5-3-5-7" /></>,
  // Кулак монаха.
  monk: <><path d="M7 11V7.5a1.5 1.5 0 0 1 3 0V11" /><path d="M10 10.5V6a1.5 1.5 0 0 1 3 0v4.5" /><path d="M13 10.5V7a1.5 1.5 0 0 1 3 0v6" /><path d="M16 11.5c0-1 2-1.5 2 .5v3c0 3-2.5 6-6 6s-6-2.5-6-6v-2c0-2 2-2 2 0" /></>,
  // Щит с восходящим солнцем клятвы.
  paladin: <><path d="M12 2 4 5v7c0 5.5 3.5 8.5 8 10 4.5-1.5 8-4.5 8-10V5Z" /><path d="M8 13a4 4 0 0 1 8 0" /><path d="M12 5.5V9" /></>,
  // Лук со стрелой.
  ranger: <><path d="M6 3c7 4 7 14 0 18" /><path d="M6 3 6 21" /><path d="M4 12h14" /><path d="m15 9 3 3-3 3" /></>,
  // Кинжал с каплей яда.
  rogue: <><path d="M12 2 9 9h6Z" /><path d="M12 9v9" /><path d="M9 12h6" /><path d="M12 22c1.2 0 2-.8 2-2 0-1.2-2-3-2-3s-2 1.8-2 3c0 1.2.8 2 2 2Z" /></>,
  // Родовая искра: пламя в ладони судьбы.
  sorcerer: <><path d="M12 2c2.5 4.5 6 6 6 10a6 6 0 0 1-12 0c0-4 3.5-5.5 6-10Z" /><path d="M12 18c-1.6 0-2.6-1-2.6-2.4 0-1.8 2.6-3.2 2.6-5.4" /></>,
  // Око покровителя в кольце пакта.
  warlock: <><path d="M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12Z" /><circle cx="12" cy="12" r="3.2" /><path d="M12 2v1.8M12 20.2V22M4 4l1.4 1.4M18.6 18.6 20 20" /></>,
  // Раскрытая книга заклинаний.
  wizard: <><path d="M3 5.5c3-1.5 6-1.5 9 0v14c-3-1.5-6-1.5-9 0Z" /><path d="M21 5.5c-3-1.5-6-1.5-9 0v14c3-1.5 6-1.5 9 0Z" /><path d="M12 5.5v14" /></>,
}

/**
 * Эмблемы служат запасным вариантом при ошибке загрузки портретов.
 * Авторские сгенерированные портреты и их промпты описаны в
 * docs/species-portrait-prompts.json; рисунки с dnd.su не используются.
 */
const SPECIES_EMBLEMS: Record<string, ReactNode> = {
  human: <><circle cx="12" cy="8" r="3.4" /><path d="M5 20c0-3.9 3.1-7 7-7s7 3.1 7 7" /></>,
  elf: <><circle cx="12" cy="9" r="3.2" /><path d="M6 20c0-3.6 2.7-6.4 6-6.4s6 2.8 6 6.4" /><path d="M8.8 7.2 5.5 4.6M15.2 7.2l3.3-2.6" /></>,
  dwarf: <><circle cx="12" cy="7.5" r="3" /><path d="M7 20v-3c0-2.2 2.2-4 5-4s5 1.8 5 4v3" /><path d="M9 12c.8 3 1.4 4.5 3 6 1.6-1.5 2.2-3 3-6" /></>,
  halfling: <><circle cx="12" cy="9.5" r="3" /><path d="M7 20c0-3 2.2-5.4 5-5.4s5 2.4 5 5.4" /><path d="M6 9.5c1.5-2 3.5-3 6-3s4.5 1 6 3" /></>,
  gnome: <><circle cx="12" cy="11" r="2.8" /><path d="M7.5 20c0-2.6 2-4.6 4.5-4.6s4.5 2 4.5 4.6" /><path d="M12 3 7 9h10Z" /></>,
  'half-orc': <><circle cx="12" cy="8" r="3.4" /><path d="M5.5 20c0-3.7 2.9-6.6 6.5-6.6s6.5 2.9 6.5 6.6" /><path d="M9.5 10.5 9 12.5M14.5 10.5l.5 2" /></>,
  'half-elf': <><circle cx="12" cy="8.6" r="3.3" /><path d="M5.8 20c0-3.7 2.8-6.5 6.2-6.5s6.2 2.8 6.2 6.5" /><path d="M15.1 6.9 18 4.8" /></>,
  tiefling: <><circle cx="12" cy="10" r="3.2" /><path d="M6.5 20c0-3.2 2.5-5.6 5.5-5.6s5.5 2.4 5.5 5.6" /><path d="M8.6 7.4C7.4 5.6 7 4 7.2 2.8c1.6.5 2.9 1.7 3.6 3.2" /><path d="M15.4 7.4c1.2-1.8 1.6-3.4 1.4-4.6-1.6.5-2.9 1.7-3.6 3.2" /></>,
  dragonborn: <><path d="M12 4c3.4 0 6 2.2 6 5 0 3.6-2.6 6.4-6 8.6-3.4-2.2-6-5-6-8.6 0-2.8 2.6-5 6-5Z" /><path d="M9.6 9h.01M14.4 9h.01" /><path d="M6 6.5 3.4 4.4M18 6.5l2.6-2.1" /></>,
  custom: <><circle cx="12" cy="12" r="8.6" /><path d="M12 8v5" /><path d="M12 16h.01" /></>,
}

// Для новых видов без отдельного портрета показываем символ из набора игры.
const speciesIcons: Record<string, string> = {
  aarakocra: 'fly', aasimar: 'divine-spark', 'air-genasi': 'gust-of-wind', centaur: 'dash',
  changeling: 'minor-illusion', 'deep-gnome': 'darkvision', duergar: 'invisibility', 'earth-genasi': 'meld-into-stone',
  eladrin: 'misty-step', fairy: 'faerie-fire', firbolg: 'speak-with-plants', 'fire-genasi': 'burning-hands',
  githyanki: 'mage-hand', githzerai: 'stillness-of-mind', goliath: 'stoneskin', harengon: 'jump',
  kenku: 'comprehend-languages', lizardfolk: 'hunter-s-mark', satyr: 'otto-s-irresistible-dance',
  'sea-elf': 'water-breathing', 'shadar-kai': 'shadow-of-moil', shifter: 'wild-shape', tabaxi: 'cunning-dash',
  tortle: 'resistance', triton: 'control-water', 'water-genasi': 'shape-water', 'yuan-ti': 'poison-spray',
  kender: 'vicious-mockery', 'astral-elf': 'dancing-lights', autognome: 'fabricate', giff: 'heroism',
  hadozee: 'feather-fall', plasmoid: 'watery-sphere', 'thri-kreen': 'giant-insect', owlin: 'cunning-hide',
  dhampir: 'spider-climb', hexblood: 'pact-talisman', reborn: 'death-ward', leonin: 'rage',
  kalashtar: 'dream', warforged: 'mage-armor', verdan: 'mind-sliver', loxodon: 'beast-sense',
  'simic-hybrid': 'summon-beast', vedalken: 'arcane-eye', locathah: 'water-walk', grung: 'protection-from-poison',
  'chromatic-dragonborn': 'dragon-s-breath', 'metallic-dragonborn': 'breath-weapon', 'gem-dragonborn': 'mind-spike',
  lupin: 'moonbeam', faerie: 'summon-fey', flamekin: 'fire-shield', kithkin: 'warding-bond',
  'lorwyn-changeling': 'blur', 'lorwyn-elf': 'tree-stride', rimekin: 'frostbite', bariaur: 'divine-favor', duskling: 'far-step',
}
const speciesPortraits: Record<string, string> = {
  'human-variant': '/assets/npcs/roles/traveler.png', 'elf-drow': '/assets/species/elf-drow.png',
  'feral-tiefling': '/assets/species/tiefling.png', khoravar: '/assets/species/half-elf.png',
  orc: '/assets/enemies/orc.png', goblin: '/assets/enemies/goblin.png', 'goblin-volo': '/assets/enemies/goblin-minion.png',
  boggart: '/assets/enemies/goblin.png', hobgoblin: '/assets/enemies/hobgoblin.png', bugbear: '/assets/enemies/bugbear.png',
  kobold: '/assets/enemies/kobold.png', minotaur: '/assets/enemies/dnd-2014/minotaur.png',
}

/**
 * Портрет расы. Пока картинка грузится (и если не загрузилась), на месте
 * портрета — штриховая эмблема на тоне плитки, а не пустой тёмный квадрат;
 * загруженный портрет ложится поверх эмблемы.
 */
export function SpeciesEmblem({ speciesId, label }: { speciesId: string; label: string }) {
  const symbol = speciesIcons[speciesId]
  const src = speciesPortraits[speciesId] ?? (symbol ? `/assets/ui/action-icons/${symbol}.png`
    : SPECIES_EMBLEMS[speciesId] ? `/assets/species/${speciesId}.png` : '')
  // Состояние привязано к адресу: смена расы снова показывает эмблему до загрузки.
  const [settled, setSettled] = useState<{ src: string; ok: boolean } | null>(null)
  const ready = settled?.src === src && settled.ok
  const failed = settled?.src === src && !settled.ok
  const glyph = SPECIES_EMBLEMS[speciesId === 'human-variant' ? 'human' : speciesId]
  return <span className={`species-art${ready ? ' ready' : ''}`}>
    {!ready && (glyph
      ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{glyph}</svg>
      : <span>{label.slice(0, 2).toLocaleUpperCase('ru')}</span>)}
    {!failed && src && speciesId !== 'custom' && <img
      src={src}
      alt=""
      aria-hidden="true"
      loading="lazy"
      onLoad={() => setSettled({ src, ok: true })}
      onError={() => setSettled({ src, ok: false })}
    />}
  </span>
}

export function ClassEmblem({ classId }: { classId: string }) {
  const [failed, setFailed] = useState(false)
  const glyph = CLASS_EMBLEMS[classId]
  return <span className="class-emblem" aria-hidden="true">
    {!failed
      ? <img src={`/assets/ui/class-icons/${classId}.webp`} alt="" loading="eager" decoding="async" onError={() => setFailed(true)} />
      : glyph
        ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{glyph}</svg>
        : null}
  </span>
}
