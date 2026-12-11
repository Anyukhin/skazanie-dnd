import catalog from '../data/dndsu-spells-0-6.json'

/** Вид отдельного штриха и движение всей группы. Число штрихов не означает
 * число целей или попаданий. Силу задаёт круг заклинания в каталоге. */
export type SpellMotif = {
  shape: 'petal' | 'feather' | 'vine' | 'wave' | 'shard' | 'ember' | 'rune' | 'eye'
    | 'prism' | 'veil' | 'fang' | 'star' | 'wing' | 'gate' | 'chain' | 'spiral'
  movement: 'bloom' | 'gather' | 'orbit' | 'rise' | 'fall' | 'surge' | 'pulse' | 'split'
  count: number
  power: number
}

const motifs = new Map<string, SpellMotif>()
const levels = new Map(catalog.spells.map(spell => [spell.id, spell.level]))
function sketch(shape: SpellMotif['shape'], movement: SpellMotif['movement'], counts: Record<string, number>) {
  for (const [id, count] of Object.entries(counts)) {
    motifs.set(id, { shape, movement, count, power: levels.get(id) ?? 0 })
  }
}

export function spellMotif(spellId: string): SpellMotif | undefined {
  return motifs.get(spellId)
}

// Родственные чары говорят на одном языке. Например, перья «Падения пёрышком»
// оседают, у «Левитации» поднимаются волны, а «Полёт» раскрывает пару крыльев.
sketch('petal', 'bloom', { druidcraft: 4, goodberry: 3, 'mass-cure-wounds': 7, 'plant-growth': 5, 'heroes-feast': 8, 'create-food-and-water': 6 })
sketch('petal', 'gather', { 'healing-word': 3, 'spare-the-dying': 2, 'animal-friendship': 4, 'gentle-repose': 5, 'purify-food-and-drink': 6 })
sketch('petal', 'orbit', { 'healing-spirit': 3, 'aura-of-life': 6, 'summon-fey': 4 })
sketch('petal', 'rise', { 'cure-wounds': 4, 'prayer-of-healing': 5, reincarnate: 7 })
sketch('petal', 'fall', { 'calm-emotions': 4, sanctuary: 5, sleep: 6 })
sketch('petal', 'pulse', { heal: 8, 'beacon-of-hope': 4, 'aura-of-vitality': 5, friends: 2 })
sketch('petal', 'split', { 'wither-and-bloom': 6, blight: 5 })
sketch('petal', 'surge', { 'charm-person': 3, 'fast-friends': 5 })

sketch('feather', 'fall', { 'feather-fall': 3, catnap: 4, bless: 5, slow: 6 })
sketch('feather', 'gather', { guidance: 3, 'protection-from-evil-and-good': 4, 'find-familiar': 2 })
sketch('feather', 'bloom', { 'enhance-ability': 4, heroism: 3, ceremony: 6, 'skill-empowerment': 5 })
sketch('feather', 'orbit', { 'pass-without-trace': 5, 'phantom-steed': 3 })
sketch('feather', 'rise', { revivify: 3, 'raise-dead': 6 })
sketch('feather', 'split', { 'freedom-of-movement': 5, 'conjure-animals': 7 })
sketch('feather', 'surge', { 'animal-messenger': 2, 'expeditious-retreat': 3, longstrider: 4 })
sketch('feather', 'pulse', { 'mass-healing-word': 6, 'motivational-speech': 4, resistance: 2 })

sketch('vine', 'rise', { shillelagh: 2, 'grasping-vine': 3, 'erupting-earth': 5, 'wall-of-thorns': 7, 'wrath-of-nature': 7 })
sketch('vine', 'fall', { earthbind: 4, snare: 3 })
sketch('vine', 'bloom', { 'spike-growth': 8, 'hail-of-thorns': 5, 'conjure-woodland-beings': 6, 'druid-grove': 7 })
sketch('vine', 'orbit', { 'guardian-of-nature': 4, 'tree-stride': 2, 'commune-with-nature': 6 })
sketch('vine', 'pulse', { 'beast-bond': 2, 'speak-with-plants': 3, 'ensnaring-strike': 4 })
sketch('vine', 'gather', { entangle: 6, barkskin: 5, 'evard-s-black-tentacles': 8 })
sketch('vine', 'split', { 'transport-via-plants': 2, 'locate-animals-or-plants': 3 })
sketch('vine', 'surge', { 'thorn-whip': 1, infestation: 6 })

sketch('wave', 'surge', { message: 1, 'poison-spray': 3, 'tasha-s-caustic-brew': 4, 'tidal-wave': 6, 'gust-of-wind': 5 })
sketch('wave', 'bloom', { thunderclap: 3, thunderwave: 5, 'destructive-wave': 7, gust: 2, 'control-water': 4 })
sketch('wave', 'orbit', { 'water-breathing': 3, 'air-bubble': 2, 'watery-sphere': 5 })
sketch('wave', 'rise', { 'shape-water': 2, levitate: 4, 'wall-of-water': 5, 'wind-wall': 6 })
sketch('wave', 'fall', { 'acid-splash': 4, 'create-or-destroy-water': 5, 'sleet-storm': 7, grease: 3 })
sketch('wave', 'pulse', { 'vicious-mockery': 3, thaumaturgy: 4, knock: 2, 'zone-of-truth': 6, 'thunderous-smite': 5, sending: 1, 'toll-the-dead': 1 })
sketch('wave', 'gather', { suggestion: 2, 'absorb-elements': 6, 'protection-from-poison': 3 })
sketch('wave', 'split', { 'thunder-step': 6, 'water-walk': 2, 'dissonant-whispers': 4, silence: 5 })

sketch('shard', 'surge', { 'ray-of-frost': 3, 'ice-knife': 1, 'melf-s-acid-arrow': 2, catapult: 4, 'raulothim-s-psychic-lance': 5 })
sketch('shard', 'bloom', { 'sword-burst': 6, 'frost-fingers': 5, 'earth-tremor': 4, shatter: 7, 'otiluke-s-freezing-sphere': 8 })
sketch('shard', 'rise', { 'bones-of-the-earth': 6, 'wall-of-ice': 7, 'investiture-of-ice': 5, 'magic-stone': 3 })
sketch('shard', 'fall', { 'ice-storm': 8, 'snilloc-s-snowball-swarm': 5, 'cone-of-cold': 7, 'conjure-barrage': 6, 'conjure-volley': 6 })
sketch('shard', 'gather', { 'rime-s-binding-ice': 5, 'armor-of-agathys': 6, stoneskin: 4, 'flesh-to-stone': 7 })
sketch('shard', 'orbit', { 'magic-missile': 3, 'cloud-of-daggers': 6, 'blade-barrier': 8, 'magic-weapon': 2, 'blade-ward': 4, 'cordon-of-arrows': 5, 'spiritual-weapon': 1, 'swift-quiver': 7 })
sketch('shard', 'split', { 'mind-sliver': 2, frostbite: 4, disintegrate: 7, 'silvery-barbs': 3 })
sketch('shard', 'pulse', { 'branding-smite': 3, 'booming-blade': 2, 'staggering-smite': 4 })

sketch('ember', 'surge', { 'fire-bolt': 1, 'produce-flame': 3, 'aganazzar-s-scorcher': 5, 'scorching-ray': 4 })
sketch('ember', 'bloom', { fireball: 8, 'burning-hands': 5, pyrotechnics: 6, 'green-flame-blade': 3 })
sketch('ember', 'rise', { 'create-bonfire': 4, 'flame-blade': 2, 'continual-flame': 3, 'investiture-of-flame': 7, 'wall-of-fire': 6 })
sketch('ember', 'fall', { 'flame-strike': 6, 'melf-s-minute-meteors': 5, 'sacred-flame': 3 })
sketch('ember', 'orbit', { 'flaming-sphere': 5, 'control-flames': 3, 'fire-shield': 6 })
sketch('ember', 'gather', { 'heat-metal': 4, immolation: 7, 'infernal-calling': 6 })
sketch('ember', 'pulse', { 'searing-smite': 3, 'hellish-rebuke': 5 })
sketch('ember', 'split', { 'ashardalon-s-stride': 4, 'flame-arrows': 6, 'dragon-s-breath': 5 })

sketch('rune', 'gather', { 'comprehend-languages': 4, identify: 3, mending: 2, 'arcane-lock': 5, contingency: 6, 'glyph-of-warding': 8 })
sketch('rune', 'rise', { 'illusory-script': 3, 'legend-lore': 6, 'magic-mouth': 2, 'tiny-servant': 4 })
sketch('rune', 'fall', { bane: 3, command: 1, 'bestow-curse': 5, 'elemental-bane': 6 })
sketch('rune', 'orbit', { 'borrowed-knowledge': 4, tongues: 5, 'circle-of-power': 7, 'creating-spelljamming-helm': 3, 'dispel-magic': 6 })
sketch('rune', 'bloom', { divination: 5, 'magic-circle': 6, hallow: 8 })
sketch('rune', 'pulse', { alarm: 3, 'detect-magic': 5, 'guards-and-wards': 7 })
sketch('rune', 'surge', { skywrite: 4, 'true-strike': 1, 'find-the-path': 6 })
sketch('rune', 'split', { 'remove-curse': 4, counterspell: 3 })

sketch('eye', 'bloom', { 'see-invisibility': 2, clairvoyance: 1, 'true-seeing': 4 })
sketch('eye', 'gather', { 'detect-thoughts': 3, scrying: 5, 'detect-poison-and-disease': 2 })
sketch('eye', 'orbit', { 'beast-sense': 2, 'arcane-eye': 1, 'warp-sense': 3 })
sketch('eye', 'fall', { eyebite: 3, 'enemies-abound': 5, 'blindness-deafness': 2 })
sketch('eye', 'rise', { darkvision: 2, awaken: 1, 'contact-other-plane': 3 })
sketch('eye', 'pulse', { 'detect-evil-and-good': 2, 'find-traps': 4, augury: 3, commune: 6 })
sketch('eye', 'split', { nondetection: 2, confusion: 5, 'phantasmal-killer': 3 })
sketch('eye', 'surge', { 'hunter-s-mark': 1, 'locate-creature': 3, 'locate-object': 2 })

sketch('prism', 'bloom', { 'chromatic-orb': 5, 'spray-of-cards': 6, 'color-spray': 7, 'dancing-lights': 4 })
sketch('prism', 'gather', { 'stone-shape': 3, fabricate: 5, 'summon-construct': 6, 'meld-into-stone': 4, 'maximilian-s-earthen-grasp': 2, 'mage-armor': 7 })
sketch('prism', 'orbit', { 'nystul-s-magic-aura': 4, 'mirror-image': 3, 'tenser-s-floating-disk': 1, 'protection-from-energy': 5, 'conjure-minor-elementals': 6, 'summon-elemental': 8 })
sketch('prism', 'rise', { 'mold-earth': 3, 'wall-of-stone': 6, 'galder-s-tower': 4, creation: 5, 'investiture-of-stone': 7, 'conjure-elemental': 8 })
sketch('prism', 'fall', { 'transmute-rock': 5, 'move-earth': 8 })
sketch('prism', 'pulse', { 'jims-glowing-coin': 1, 'distort-value': 2, 'otiluke-s-resilient-sphere': 6, 'incite-greed': 4 })
sketch('prism', 'surge', { 'jims-magic-missile': 3, 'chaos-bolt': 5 })
sketch('prism', 'split', { 'minor-illusion': 2, 'programmed-illusion': 6, 'elemental-weapon': 4, 'lesser-restoration': 3, 'greater-restoration': 7 })

sketch('veil', 'rise', { 'fog-cloud': 3, 'gaseous-form': 5, 'unseen-servant': 2, 'silent-image': 4, 'shadow-of-moil': 6, 'speak-with-dead': 1 })
sketch('veil', 'fall', { 'disguise-self': 2, 'feign-death': 3, darkness: 6, cloudkill: 7, dream: 4 })
sketch('veil', 'orbit', { blur: 3, 'greater-invisibility': 5, 'spirit-shroud': 4, 'summon-shadowspawn': 6 })
sketch('veil', 'bloom', { 'stinking-cloud': 5, 'major-image': 4, 'hallucinatory-terrain': 7 })
sketch('veil', 'gather', { invisibility: 3, 'false-life': 4, 'mental-prison': 6 })
sketch('veil', 'surge', { mislead: 2, enervation: 3, 'ray-of-enfeeblement': 4, 'mage-hand': 5 })
sketch('veil', 'pulse', { seeming: 5, 'phantasmal-force': 3 })
sketch('veil', 'split', { blink: 2, 'alter-self': 4, polymorph: 5, 'summon-undead': 6 })

sketch('fang', 'bloom', { 'summon-beast': 4, 'giant-insect': 6, 'cause-fear': 5 })
sketch('fang', 'gather', { 'chill-touch': 5, 'inflict-wounds': 3, 'vampiric-touch': 4 })
sketch('fang', 'orbit', { 'mordenkainen-s-faithful-hound': 4, 'spirit-of-death': 5, 'danse-macabre': 6 })
sketch('fang', 'rise', { 'animate-dead': 3, 'create-undead': 6, 'summon-greater-demon': 5 })
sketch('fang', 'fall', { harm: 7, 'negative-energy-flood': 5, 'mind-spike': 1, antagonize: 3 })
sketch('fang', 'pulse', { 'wrathful-smite': 2, 'ray-of-sickness': 3, contagion: 5 })
sketch('fang', 'split', { fear: 6, 'primal-savagery': 3, 'banishing-smite': 4 })
sketch('fang', 'surge', { 'eldritch-blast': 2, 'steel-wind-strike': 5, 'shadow-blade': 1 })

sketch('star', 'bloom', { light: 4, daylight: 6, dawn: 8, 'word-of-radiance': 5 })
sketch('star', 'orbit', { 'faerie-fire': 5, 'aura-of-purity': 7, 'crown-of-madness': 4 })
sketch('star', 'pulse', { 'divine-favor': 3, 'shield-of-faith': 4, 'holy-weapon': 6, 'sickening-radiance': 8 })
sketch('star', 'surge', { 'guiding-bolt': 1, sunbeam: 4, 'lightning-arrow': 3 })
sketch('star', 'gather', { 'blinding-smite': 5, aid: 3 })
sketch('star', 'fall', { moonbeam: 4, 'call-lightning': 6, 'insect-plague': 8 })
sketch('star', 'rise', { 'wall-of-light': 6, 'crusader-s-mantle': 5, 'tenser-s-transformation': 7 })
sketch('star', 'split', { 'synaptic-static': 7, prestidigitation: 3 })

sketch('wing', 'rise', { fly: 2, 'wind-walk': 4, 'summon-celestial': 6 })
sketch('wing', 'fall', { 'planar-ally': 4 })
sketch('wing', 'bloom', { 'tasha-s-otherworldly-guise': 4, 'conjure-fey': 6 })
sketch('wing', 'gather', { 'find-greater-steed': 4, 'find-steed': 2, 'create-homunculus': 2 })
sketch('wing', 'orbit', { 'flock-of-familiars': 3, 'spirit-guardians': 6 })
sketch('wing', 'pulse', { 'speak-with-animals': 2, 'summon-draconic-spirit': 4 })
sketch('wing', 'split', { 'summon-lesser-demons': 6, 'summon-fiend': 4 })
sketch('wing', 'surge', { 'zephyr-strike': 2, jump: 3, 'kinetic-jaunt': 4, 'far-step': 6, haste: 5 })

sketch('gate', 'rise', { 'dimension-door': 2, 'arcane-gate': 4, passwall: 1 })
sketch('gate', 'fall', { forbiddance: 6, 'gate-seal': 4 })
sketch('gate', 'gather', { 'leomund-s-tiny-hut': 4, 'globe-of-invulnerability': 6 })
sketch('gate', 'orbit', { 'teleportation-circle': 8, 'antilife-shell': 5, 'primordial-ward': 7 })
sketch('gate', 'pulse', { 'wall-of-force': 4, 'mordenkainen-s-private-sanctum': 6, shield: 3, 'intellect-fortress': 5, 'guardian-of-faith': 2 })
sketch('gate', 'split', { scatter: 6, 'misty-step': 2, banishment: 4 })
sketch('gate', 'surge', { 'galder-s-speedy-courier': 2, 'drawmij-s-instant-summons': 3 })
sketch('gate', 'bloom', { 'word-of-recall': 6, 'leomund-s-secret-chest': 3, 'fizban-s-platinum-shield': 5 })

sketch('chain', 'orbit', { 'warding-bond': 2, 'rary-s-telepathic-bond': 6, 'soul-cage': 5 })
sketch('chain', 'gather', { 'planar-binding': 6, 'hold-person': 3, 'hold-monster': 5, web: 8 })
sketch('chain', 'fall', { geas: 3, 'dominate-person': 5, 'dominate-beast': 4 })
sketch('chain', 'bloom', { 'charm-monster': 4, 'mass-suggestion': 6 })
sketch('chain', 'rise', { 'rope-trick': 2, 'spider-climb': 8 })
sketch('chain', 'pulse', { hex: 3, 'death-ward': 4, 'compelled-duel': 2, compulsion: 5 })
sketch('chain', 'split', { 'dispel-evil-and-good': 6, 'life-transference': 2, 'chain-lightning': 4 })
sketch('chain', 'surge', { 'lightning-lure': 2, 'witch-bolt': 3, 'tasha-s-mind-whip': 1, 'shocking-grasp': 4, 'lightning-bolt': 6 })

sketch('spiral', 'bloom', { 'hypnotic-pattern': 6, 'vortex-warp': 4, 'circle-of-death': 8 })
sketch('spiral', 'orbit', { maelstrom: 6, 'dust-devil': 3, 'storm-sphere': 5, 'warding-wind': 4 })
sketch('spiral', 'gather', { 'hunger-of-hadar': 6, 'arms-of-hadar': 4, 'magic-jar': 2, 'summon-aberration': 5, enthrall: 3 })
sketch('spiral', 'rise', { 'investiture-of-wind': 6, 'animate-objects': 5 })
sketch('spiral', 'fall', { 'wall-of-sand': 6, 'vitriolic-sphere': 4 })
sketch('spiral', 'pulse', { 'control-winds': 5, 'nathair-s-mischief': 3, 'otto-s-irresistible-dance': 4 })
sketch('spiral', 'split', { 'modify-memory': 3, 'gift-of-gab': 2, 'enlarge-reduce': 4 })
sketch('spiral', 'surge', { 'tasha-s-hideous-laughter': 3, telekinesis: 4, 'bigby-s-hand': 5 })
