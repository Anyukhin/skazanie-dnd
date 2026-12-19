import type { RibbonSheet } from './ribbon-glyphs'

// Знаки на камне. Идентификаторы расположены по строкам слева направо.
export const ribbonGlyphAtlas: readonly RibbonSheet[] = [
  {
    file: 'actions.webp', columns: 3, rows: 3,
    xs: [0, 418, 836, 1254], ys: [0, 418, 836, 1254], inset: 2.5,
    ids: [
      ['hide', 'sneak'], ['jump', 'field-jump', 'movement'], 'pickup',
      'throw', 'shove', ['attack', '__base-attack__', 'base-attack', 'weapon'],
      'fireball', ['cure-wounds', 'heal-action'], ['shield', 'spell:shield', 'reaction:shield'],
    ],
  },
  {
    file: 'spells.webp', columns: 3, rows: 3,
    xs: [0, 418, 835, 1254], ys: [0, 417, 808, 1254], inset: 2.5,
    ids: [
      'misty-step', 'magic-missile', 'ray-of-frost',
      'lightning-bolt', 'burning-hands', 'sleep',
      'invisibility', 'hold-person', 'counterspell',
    ],
  },
  {
    file: 'movement.webp', columns: 3, rows: 3,
    xs: [0, 418, 836, 1254], ys: [0, 418, 836, 1254], inset: 2.5,
    ids: [
      'drop-prone', 'grapple', 'break-free',
      'steady-nerves', 'extinguish-self', 'extinguish-ally',
      'dash', 'disengage', 'dodge',
    ],
  },
  {
    file: 'support.webp', columns: 3, rows: 3,
    xs: [0, 418, 836, 1254], ys: [0, 418, 836, 1254], inset: 2.5,
    ids: [
      'help', 'awaken', 'stabilize',
      'first-aid', 'ready-action', 'search',
      'use-object', 'arcane-recovery', ['propose-parley', 'parley'],
    ],
  },
  {
    file: 'sun-01.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 311, 625, 938, 1254], inset: 3,
    ids: [
      'acid-splash', 'control-flames', 'mage-hand', 'magic-stone',
      'sword-burst', 'booming-blade', 'friends', 'shillelagh',
      'blade-ward', 'vicious-mockery', 'druidcraft', 'green-flame-blade',
      'lightning-lure', 'chill-touch', 'mold-earth', 'minor-illusion',
    ],
  },
  {
    file: 'sun-02.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 312, 626, 939, 1254], inset: 3,
    ids: [
      'true-strike', 'eldritch-blast', 'infestation', 'frostbite',
      'fire-bolt', 'primal-savagery', 'dancing-lights', 'toll-the-dead',
      'mending', 'thunderclap', 'mind-sliver', 'light',
      'sacred-flame', 'word-of-radiance', 'message', 'resistance',
    ],
  },
  {
    file: 'sun-03.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 312, 625, 939, 1254], inset: 3,
    ids: [
      'create-bonfire', 'produce-flame', 'thorn-whip', 'guidance',
      'spare-the-dying', 'prestidigitation', 'shape-water', 'thaumaturgy',
      'gust', 'shocking-grasp', 'poison-spray', 'hellish-rebuke',
      'silent-image', 'bless', 'divine-favor', 'witch-bolt',
    ],
  },
  {
    file: 'sun-04.webp', columns: 4, rows: 4,
    xs: [0, 313, 626, 940, 1254], ys: [0, 312, 626, 939, 1254], inset: 3,
    ids: [
      'thunderwave', 'jims-magic-missile', 'compelled-duel', 'cause-fear',
      'heroism', 'wrathful-smite', 'hail-of-thorns', 'thunderous-smite',
      'dissonant-whispers', 'armor-of-agathys', 'mage-armor', 'earth-tremor',
      'animal-friendship', 'tasha-s-caustic-brew', 'tasha-s-hideous-laughter', 'protection-from-evil-and-good',
    ],
  },
  {
    file: 'sun-05.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 312, 625, 939, 1254], inset: 3,
    ids: [
      'beast-bond', 'distort-value', 'silvery-barbs', 'catapult',
      'ice-knife', 'frost-fingers', 'healing-word', 'ray-of-sickness',
      'disguise-self', 'hunter-s-mark', 'inflict-wounds', 'guiding-bolt',
      'illusory-script', 'unseen-servant', 'detect-poison-and-disease', 'detect-evil-and-good',
    ],
  },
  {
    file: 'sun-06.webp', columns: 4, rows: 4,
    xs: [0, 313, 626, 940, 1254], ys: [0, 311, 625, 938, 1254], inset: 3,
    ids: [
      'detect-magic', 'faerie-fire', 'identify', 'entangle',
      'ensnaring-strike', 'charm-person', 'purify-food-and-drink', 'feather-fall',
      'searing-smite', 'absorb-elements', 'find-familiar', 'comprehend-languages',
      'bane', 'expeditious-retreat', 'command', 'false-life',
    ],
  },
  {
    file: 'sun-07.webp', columns: 4, rows: 4,
    xs: [0, 313, 626, 940, 1254], ys: [0, 312, 626, 938, 1254], inset: 3,
    ids: [
      'speak-with-animals', 'arms-of-hadar', 'color-spray', 'hex',
      'alarm', 'snare', 'grease', 'longstrider',
      'chaos-bolt', 'create-or-destroy-water', 'tenser-s-floating-disk', 'fog-cloud',
      'sanctuary', 'zephyr-strike', 'chromatic-orb', 'ceremony',
    ],
  },
  {
    file: 'dawn-01.webp', columns: 4, rows: 4,
    xs: [0, 314, 628, 941, 1254], ys: [0, 313, 626, 939, 1254], inset: 3,
    ids: [
      'goodberry', 'shield-of-faith', 'pass-without-trace', 'spiritual-weapon',
      'continual-flame', 'see-invisibility', 'vortex-warp', 'suggestion',
      'air-bubble', 'magic-mouth', 'arcane-lock', 'phantasmal-force',
      'augury', 'blindness-deafness', 'flame-blade', 'shatter',
    ],
  },
  {
    file: 'dawn-02.webp', columns: 4, rows: 4,
    xs: [0, 315, 628, 941, 1254], ys: [0, 313, 626, 939, 1254], inset: 3,
    ids: [
      'barkskin', 'dragon-s-breath', 'beast-sense', 'cordon-of-arrows',
      'borrowed-knowledge', 'protection-from-poison', 'warding-wind', 'maximilian-s-earthen-grasp',
      'healing-spirit', 'branding-smite', 'crown-of-madness', 'levitate',
      'moonbeam', 'ray-of-enfeeblement', 'magic-weapon', 'lesser-restoration',
    ],
  },
  {
    file: 'dawn-03.webp', columns: 4, rows: 4,
    xs: [0, 314, 627, 941, 1254], ys: [0, 313, 626, 939, 1254], inset: 3,
    ids: [
      'melf-s-acid-arrow', 'prayer-of-healing', 'nathair-s-mischief', 'skywrite',
      'gentle-repose', 'nystul-s-magic-aura', 'cloud-of-daggers', 'zone-of-truth',
      'detect-thoughts', 'knock', 'mirror-image', 'warding-bond',
      'scorching-ray', 'spider-climb', 'web', 'aganazzar-s-scorcher',
    ],
  },
  {
    file: 'dawn-04.webp', columns: 4, rows: 4,
    xs: [0, 314, 628, 941, 1254], ys: [0, 313, 626, 940, 1254], inset: 3,
    ids: [
      'pyrotechnics', 'gift-of-gab', 'aid', 'locate-animals-or-plants',
      'find-traps', 'locate-object', 'find-steed', 'gust-of-wind',
      'animal-messenger', 'summon-beast', 'mind-spike', 'tasha-s-mind-whip',
      'flaming-sphere', 'dust-devil', 'spray-of-cards', 'blur',
    ],
  },
  {
    file: 'dawn-05.webp', columns: 4, rows: 4,
    xs: [0, 314, 628, 941, 1254], ys: [0, 313, 626, 940, 1254], inset: 3,
    ids: [
      'heat-metal', 'enthrall', 'jims-glowing-coin', 'rime-s-binding-ice',
      'alter-self', 'snilloc-s-snowball-swarm', 'flock-of-familiars', 'darkvision',
      'shadow-blade', 'silence', 'rope-trick', 'darkness',
      'enlarge-reduce', 'kinetic-jaunt', 'wither-and-bloom', 'earthbind',
    ],
  },
  {
    file: 'dawn-06.webp', columns: 4, rows: 4,
    xs: [0, 314, 627, 941, 1254], ys: [0, 313, 627, 940, 1254], inset: 3,
    ids: [
      'enhance-ability', 'calm-emotions', 'warp-sense', 'spike-growth',
      'aura-of-vitality', 'ashardalon-s-stride', 'fast-friends', 'wall-of-water',
      'revivify', 'animate-dead', 'antagonize', 'gaseous-form',
      'galder-s-tower', 'hypnotic-pattern', 'hunger-of-hadar', 'thunder-step',
    ],
  },
  {
    file: 'dawn-07.webp', columns: 4, rows: 4,
    xs: [0, 314, 627, 941, 1254], ys: [0, 313, 627, 940, 1254], inset: 3,
    ids: [
      'daylight', 'catnap', 'spirit-guardians', 'slow',
      'protection-from-energy', 'stinking-cloud', 'erupting-earth', 'enemies-abound',
      'intellect-fortress', 'tiny-servant', 'leomund-s-tiny-hut', 'magic-circle',
      'crusader-s-mantle', 'beacon-of-hope', 'melf-s-minute-meteors', 'blink',
    ],
  },
  {
    file: 'mist-01.webp', columns: 4, rows: 4,
    xs: [0, 313, 626, 940, 1254], ys: [0, 312, 625, 939, 1254], inset: 4,
    ids: [
      'sleet-storm', 'mass-healing-word', 'lightning-arrow', 'motivational-speech',
      'nondetection', 'major-image', 'blinding-smite', 'glyph-of-warding',
      'life-transference', 'wall-of-sand', 'water-breathing', 'clairvoyance',
      'spirit-shroud', 'fly', 'sending', 'phantom-steed',
    ],
  },
  {
    file: 'mist-02.webp', columns: 4, rows: 4,
    xs: [0, 313, 626, 939, 1254], ys: [0, 313, 626, 939, 1254], inset: 4,
    ids: [
      'summon-undead', 'summon-shadowspawn', 'summon-fey', 'conjure-animals',
      'conjure-barrage', 'call-lightning', 'summon-lesser-demons', 'vampiric-touch',
      'tidal-wave', 'feign-death', 'bestow-curse', 'flame-arrows',
      'speak-with-dead', 'speak-with-plants', 'dispel-magic', 'plant-growth',
    ],
  },
  {
    file: 'mist-03.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 312, 625, 939, 1254], inset: 4,
    ids: [
      'meld-into-stone', 'remove-curse', 'create-food-and-water', 'incite-greed',
      'wind-wall', 'elemental-weapon', 'fear', 'haste',
      'water-walk', 'tongues', 'aura-of-life', 'aura-of-purity',
      'sickening-radiance', 'galder-s-speedy-courier', 'mordenkainen-s-faithful-hound', 'control-water',
    ],
  },
  {
    file: 'mist-04.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 312, 625, 939, 1254], inset: 4,
    ids: [
      'watery-sphere', 'phantasmal-killer', 'greater-invisibility', 'giant-insect',
      'ice-storm', 'spirit-of-death', 'vitriolic-sphere', 'gate-seal',
      'death-ward', 'banishment', 'fabricate', 'stone-shape',
      'mordenkainen-s-private-sanctum', 'stoneskin', 'leomund-s-secret-chest', 'arcane-eye',
    ],
  },
  {
    file: 'mist-05.webp', columns: 4, rows: 4,
    xs: [0, 313, 626, 940, 1254], ys: [0, 312, 625, 939, 1254], inset: 4,
    ids: [
      'hallucinatory-terrain', 'shadow-of-moil', 'staggering-smite', 'wall-of-fire',
      'fire-shield', 'otiluke-s-resilient-sphere', 'charm-monster', 'dimension-door',
      'dominate-beast', 'find-greater-steed', 'locate-creature', 'polymorph',
      'divination', 'summon-greater-demon', 'summon-aberration', 'summon-construct',
    ],
  },
  {
    file: 'mist-06.webp', columns: 4, rows: 4,
    xs: [0, 313, 626, 939, 1254], ys: [0, 312, 626, 939, 1254], inset: 4,
    ids: [
      'summon-elemental', 'conjure-woodland-beings', 'conjure-minor-elementals', 'compulsion',
      'elemental-bane', 'raulothim-s-psychic-lance', 'freedom-of-movement', 'confusion',
      'guardian-of-faith', 'guardian-of-nature', 'storm-sphere', 'blight',
      'grasping-vine', 'evard-s-black-tentacles', 'swift-quiver', 'dream',
    ],
  },
  {
    file: 'mist-07.webp', columns: 4, rows: 4,
    xs: [0, 313, 626, 940, 1254], ys: [0, 312, 625, 939, 1254], inset: 4,
    ids: [
      'control-winds', 'maelstrom', 'greater-restoration', 'wrath-of-nature',
      'far-step', 'bigby-s-hand', 'tree-stride', 'contagion',
      'legend-lore', 'banishing-smite', 'modify-memory', 'infernal-calling',
      'immolation', 'wall-of-stone', 'cone-of-cold', 'circle-of-power',
    ],
  },
  {
    file: 'dusk-01.webp', columns: 4, rows: 4,
    xs: [0, 313, 626, 940, 1254], ys: [0, 312, 628, 940, 1254], inset: 4,
    ids: [
      'teleportation-circle', 'rary-s-telepathic-bond', 'mass-cure-wounds', 'scrying',
      'insect-plague', 'flame-strike', 'enervation', 'geas',
      'cloudkill', 'commune', 'commune-with-nature', 'raise-dead',
      'animate-objects', 'planar-binding', 'danse-macabre', 'dominate-person',
    ],
  },
  {
    file: 'dusk-02.webp', columns: 4, rows: 4,
    xs: [0, 314, 629, 942, 1254], ys: [0, 314, 627, 942, 1254], inset: 4,
    ids: [
      'negative-energy-flood', 'antilife-shell', 'transmute-rock', 'summon-draconic-spirit',
      'summon-celestial', 'conjure-volley', 'conjure-elemental', 'seeming',
      'destructive-wave', 'dawn', 'dispel-evil-and-good', 'reincarnate',
      'contact-other-plane', 'hallow', 'holy-weapon', 'wall-of-force',
    ],
  },
  {
    file: 'dusk-03.webp', columns: 4, rows: 4,
    xs: [0, 314, 627, 942, 1254], ys: [0, 314, 626, 940, 1254], inset: 4,
    ids: [
      'synaptic-static', 'passwall', 'creation', 'creating-spelljamming-helm',
      'wall-of-light', 'telekinesis', 'steel-wind-strike', 'hold-monster',
      'skill-empowerment', 'mislead', 'magic-jar', 'move-earth',
      'drawmij-s-instant-summons', 'programmed-illusion', 'forbiddance', 'true-seeing',
    ],
  },
  {
    file: 'dusk-04.webp', columns: 4, rows: 4,
    xs: [0, 314, 628, 941, 1254], ys: [0, 313, 627, 940, 1254], inset: 4,
    ids: [
      'soul-cage', 'bones-of-the-earth', 'circle-of-death', 'wall-of-ice',
      'arcane-gate', 'mental-prison', 'mass-suggestion', 'otto-s-irresistible-dance',
      'investiture-of-wind', 'investiture-of-stone', 'investiture-of-ice', 'investiture-of-flame',
      'flesh-to-stone', 'otiluke-s-freezing-sphere', 'primordial-ward', 'heroes-feast',
    ],
  },
  {
    file: 'dusk-05.webp', columns: 4, rows: 4,
    xs: [0, 314, 627, 941, 1254], ys: [0, 313, 627, 940, 1254], inset: 4,
    ids: [
      'planar-ally', 'fizban-s-platinum-shield', 'chain-lightning', 'find-the-path',
      'heal', 'harm', 'tasha-s-otherworldly-guise', 'contingency',
      'summon-fiend', 'conjure-fey', 'transport-via-plants', 'eyebite',
      'scatter', 'disintegrate', 'druid-grove', 'word-of-recall',
    ],
  },
  {
    file: 'dusk-06.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 941, 1254], ys: [0, 313, 627, 940, 1254], inset: 4,
    ids: [
      'sunbeam', 'create-homunculus', 'create-undead', 'blade-barrier',
      'guards-and-wards', 'globe-of-invulnerability', 'wall-of-thorns', 'tenser-s-transformation',
      'wind-walk', 'spell:jump', 'spell:awaken', 'spell',
      'class', 'action', 'open-pouch', 'reaction',
    ],
  },
  {
    file: 'kit-01.webp', columns: 4, rows: 4,
    xs: [0, 314, 627, 941, 1254], ys: [0, 313, 627, 940, 1254], inset: 3,
    ids: [
      'spellbook', 'interact', 'short-rest', 'long-rest',
      'custom-action', 'group-vote', 'opportunity-attack', 'nonlethal',
      'look-around', 'swap-weapons', 'unarmed-strike', 'lockpick',
      'leave-scene', 'talk', 'letters', 'turn-based',
    ],
  },
  {
    file: 'kit-02.webp', columns: 4, rows: 4,
    xs: [0, 314, 627, 941, 1254], ys: [0, 313, 627, 928, 1254], inset: 3,
    ids: [
      'common-actions', 'hasted-action', 'free-roll', 'sculpt-spells',
      'end-turn', 'start-combat', 'reaction-mode',
    ],
  },
  {
    file: 'steel-01.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 313, 627, 940, 1254], inset: 3,
    ids: [
      'action-surge', 'bait-and-switch', 'barbarian-put-berserka-beshenstvo', 'barbarian-put-burevestnika-aura-buri',
      'barbarian-put-bushuyuschego-v-boyu-bronya-bushuyuschego-v-boyu', 'barbarian-put-bushuyuschego-v-boyu-nalet-bushuyuschego-v-boyu', 'barbarian-put-dikoy-magii-dikaya-magiya', 'barbarian-put-dikoy-magii-nestabilnaya-otdacha',
      'barbarian-put-fanatika-fanatichnoe-prisutstvie', 'barbarian-put-predka-hranitelya-schit-predkov', 'barbarian-put-totemnogo-voina-totemnyy-duh', 'barbarian-put-velikana-probuzhdenie-moschi',
      'barbarian-put-velikana-stihiynyy-tesak', 'barbarian-put-zverya-forma-zverya', 'barbarian-put-zverya-zaraznaya-yarost', 'bard-kollegiya-doblesti-boevoe-vdohnovenie',
    ],
  },
  {
    file: 'steel-02.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 313, 627, 940, 1254], inset: 3,
    ids: [
      'bard-kollegiya-duhov-istorii-duhov', 'bard-kollegiya-duhov-istorii-s-togo-sveta', 'bard-kollegiya-krasnorechiya-trevozhaschie-slova', 'bard-kollegiya-mechey-roscherk-klinka',
      'bard-kollegiya-ocharovaniya-mantiya-vdohnoveniya', 'bard-kollegiya-ocharovaniya-mantiya-velichiya', 'bard-kollegiya-shepotov-mantiya-shepotov', 'bard-kollegiya-sozidaniya-ozhivlyayuschee-vystuplenie',
      'bard-kollegiya-znaniy-ostroe-slovtso', 'bardic-inspiration', 'brace', 'breath-weapon',
      'careful-spell', 'cleric-bozhestvennyy-kanal-izgnanie-nezhiti', 'cleric-domen-buri-gnev-buri', 'cleric-domen-magii-bozhestvennyy-kanal-ograzhdenie-magiey',
    ],
  },
  {
    file: 'steel-03.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 313, 627, 940, 1254], inset: 3,
    ids: [
      'cleric-domen-mira-zaschitnaya-svyaz', 'cleric-domen-obmana-bozhestvennyy-kanal-dvulichnost', 'cleric-domen-poryadka-golos-avtoriteta', 'cleric-domen-poryadka-voploschenie-zakona',
      'cleric-domen-prirody-sderzhivanie-stihiy', 'cleric-domen-sumerek-shagi-nochi', 'cleric-domen-sveta-zaschischayuschaya-vspyshka', 'cleric-domen-upokoeniya-krug-smerti',
      'cleric-domen-upokoeniya-strazh-na-poroge-smerti', 'cleric-domen-voyny-boevoy-svyaschennik', 'cleric-domen-voyny-bozhestvennyy-kanal-blagoslovenie-boga-voyny', 'cleric-pravednoe-vosstanovlenie',
      'countercharm', 'cunning-dash', 'cunning-disengage', 'cunning-hide',
    ],
  },
  {
    file: 'steel-04.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 313, 627, 940, 1254], inset: 3,
    ids: [
      'disarming-attack', 'distant-spell', 'distracting-strike', 'divine-intervention',
      'divine-sense', 'divine-smite', 'divine-spark', 'druid-krug-dikogo-ognya-prizhigayuschee-plamya',
      'druid-krug-dikogo-ognya-prizyv-duha-dikogo-ognya', 'druid-krug-luny-boevoy-dikiy-oblik', 'druid-krug-pastyrya-totem-duhov', 'druid-krug-snov-skrytye-puti',
      'druid-krug-snov-uteshenie-letnego-dvora', 'druid-krug-spor-gribkovaya-infektsiya', 'druid-krug-spor-oreol-spor', 'druid-krug-spor-rasprostranenie-spor',
    ],
  },
  {
    file: 'steel-05.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 313, 627, 940, 1254], inset: 3,
    ids: [
      'druid-krug-zvezd-kosmicheskoe-znamenie', 'druid-krug-zvezd-zvezdnyy-oblik', 'druid-oblik-zverya', 'empowered-spell',
      'evasive-footwork', 'expeditious-retreat-dash', 'extended-spell', 'extra-attack',
      'favored-foe', 'feinting-attack', 'fighter-kavalerist-derzhat-stroy', 'fighter-kavalerist-nepokolebimaya-metka',
      'fighter-kavalerist-zaschitnyy-manevr', 'fighter-misticheskiy-luchnik-stranstvuyuschaya-strela', 'fighter-misticheskiy-rytsar-boevaya-magiya', 'fighter-misticheskiy-rytsar-svyaz-s-oruzhiem',
    ],
  },
  {
    file: 'blade-01.webp', columns: 4, rows: 4,
    xs: [0, 314, 627, 941, 1254], ys: [0, 314, 627, 941, 1254], inset: 4,
    ids: [
      'fighter-perehvat', 'fighter-psi-voin-adept-telekinetik', 'fighter-psi-voin-psionicheskaya-sila', 'fighter-runnyy-rytsar-mosch-velikana',
      'fighter-runnyy-rytsar-runicheskiy-schit', 'fighter-rytsar-eha-eho-muchenik', 'fighter-rytsar-eha-manifest-eha', 'fighter-rytsar-purpurnogo-drakona-vdohnovlyayuschiy-vsplesk',
      'fighter-samuray-boevoy-duh', 'fighter-varianty-priemov', 'fighter-zaschita', 'flurry-of-blows',
      'font-of-magic', 'goading-attack', 'grappling-strike', 'heightened-spell',
    ],
  },
  {
    file: 'blade-02.webp', columns: 4, rows: 4,
    xs: [0, 314, 627, 941, 1254], ys: [0, 314, 627, 941, 1254], inset: 4,
    ids: [
      'hide-in-plain-sight', 'hunters-mark', 'instinctive-pounce', 'lay-on-hands',
      'lunging-attack', 'maneuvering-attack', 'martial-arts-strike', 'menacing-attack',
      'monk-ataka-nadelennaya-tsi', 'monk-medlennoe-padenie', 'monk-otrazhenie-snaryadov', 'monk-postup-vetra',
      'monk-put-astralnogo-tela-lik-astralnogo-tela', 'monk-put-astralnogo-tela-ruki-astralnogo-tela', 'monk-put-astralnogo-tela-tors-astralnogo-tela', 'monk-put-kenseya-put-kenseya',
    ],
  },
  {
    file: 'blade-03.webp', columns: 4, rows: 4,
    xs: [0, 314, 627, 941, 1254], ys: [0, 314, 627, 941, 1254], inset: 4,
    ids: [
      'monk-put-kenseya-zaostrennyy-klinok', 'monk-put-otkrytoy-ladoni-tehniki-otkrytoy-ladoni', 'monk-put-pyanogo-mastera-pyanaya-pohodka', 'monk-put-solnechnoy-dushi-luch-siyayuschego-solntsa',
      'monk-put-solnechnoy-dushi-udar-pylayuschey-dugi', 'monk-put-teni-shag-teni', 'monk-put-voshodyaschego-drakona-aspekt-virma', 'monk-put-voshodyaschego-drakona-uchenik-drakona',
      'offhand-attack', 'pact-blade', 'pact-chain', 'pact-talisman',
      'pact-tome', 'paladin-klyatva-drevnih-bozhestvennyy-kanal', 'paladin-klyatva-iskupleniya-aura-zaschitnika', 'paladin-klyatva-iskupleniya-bozhestvennyy-kanal',
    ],
  },
  {
    file: 'blade-04.webp', columns: 4, rows: 4,
    xs: [0, 314, 627, 941, 1254], ys: [0, 314, 627, 941, 1254], inset: 4,
    ids: [
      'paladin-klyatva-korony-bozhestvennaya-predannost', 'paladin-klyatva-korony-bozhestvennyy-kanal', 'paladin-klyatva-mesti-bozhestvennyy-kanal', 'paladin-klyatva-mesti-neumolimyy-mstitel',
      'paladin-klyatva-predannosti-bozhestvennyy-kanal', 'paladin-klyatva-slavy-bozhestvennyy-kanal', 'paladin-perehvat', 'paladin-pravednoe-vosstanovlenie',
      'paladin-zaschita', 'parry', 'patient-defense', 'precision-attack',
      'pushing-attack', 'quick-toss', 'quickened-healing', 'quickened-spell',
    ],
  },
  {
    file: 'blade-05.webp', columns: 4, rows: 4,
    xs: [0, 314, 627, 941, 1254], ys: [0, 314, 627, 941, 1254], inset: 4,
    ids: [
      'rage', 'rally', 'ranger-hranitel-roya-izvivayuschayasya-volna', 'ranger-maskirovka-na-vidu',
      'ranger-naezdnik-na-dreyke-dreyk-kompanon', 'ranger-povelitel-zverey-isklyuchitelnaya-dressirovka', 'ranger-povelitel-zverey-pervichnyy-sputnik', 'ranger-povelitel-zverey-sputnik-sledopyta',
      'ranger-povelitel-zverey-zverinaya-yarost', 'ranger-prirodnaya-zavesa', 'ranger-strannik-fey-zamanivayuschiy-tryuk', 'ranger-strannik-gorizonta-efirnyy-shag',
      'ranger-strannik-gorizonta-planarnyy-voin', 'ranger-ubiytsa-chudovisch-dobycha-ubiytsy', 'ranger-ubiytsa-chudovisch-vrag-zaklinatelya', 'ready',
    ],
  },
  {
    file: 'flame-01.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 313, 627, 940, 1254], inset: 3,
    ids: [
      'reckless-attack', 'riposte', 'rogue-fantom-chastitsa-dushi-usopshego', 'rogue-hitroe-deystvie',
      'rogue-klinok-dushi-klinki-dushi', 'rogue-klinok-dushi-psihicheskie-klinki', 'rogue-klinok-dushi-psionicheskaya-sila', 'rogue-kombinator-master-taktiki',
      'rogue-misticheskiy-lovkach-uluchshennaya-volshebnaya-ruka', 'rogue-skaut-zachinschik', 'rogue-syschik-pronitsatelnyy-boy', 'rogue-syschik-vnimatelnyy-vzglyad',
      'rogue-tochnoe-pritselivanie', 'rogue-vor-bystrye-ruki', 'second-wind', 'seeking-spell',
    ],
  },
  {
    file: 'flame-02.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 313, 627, 940, 1254], inset: 3,
    ids: [
      'sneak-attack', 'sorcerer-aberrantnyy-razum-telepaticheskaya-rech', 'sorcerer-dikaya-magiya-podchinenie-udachi', 'sorcerer-lunnoe-charodeystvo-ubyvanie-i-rost',
      'sorcerer-shtormovoe-koldovstvo-burnaya-magiya', 'sorcerer-shtormovoe-koldovstvo-upravlenie-shtormom', 'sorcerer-svobodnoe-zaklinatelstvo', 'sorcerer-tenevaya-magiya-gonchaya-durnogo-znameniya',
      'sorcerer-uskorennoe-zaklinanie', 'sorcerer-zavodnaya-dusha-vosstanovlenie-balansa', 'stand-up', 'steady-aim',
      'step-of-the-wind', 'stillness-of-mind', 'stunning-strike', 'subtle-spell',
    ],
  },
  {
    file: 'flame-03.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 313, 627, 940, 1254], inset: 3,
    ids: [
      'sweeping-attack', 'transmuted-spell', 'trip-attack', 'turn-undead',
      'twinned-spell', 'uncanny-dodge', 'warlock-arhifeya-charuyuschaya-zaschita', 'warlock-arhifeya-feyskoe-prisutstvie',
      'warlock-arhifeya-tumannoe-ischeznovenie', 'warlock-bezdonnyy-schupaltse-iz-glubin', 'warlock-bezdonnyy-zaschitnyy-izgib', 'warlock-bezumnoe-proklyatie',
      'warlock-bezzhalostnoe-proklyatie', 'warlock-dar-mastera-tsepi', 'warlock-dogovor-tsepi', 'warlock-geniy-sosud-geniya',
    ],
  },
  {
    file: 'flame-04.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 313, 627, 940, 1254], inset: 3,
    ids: [
      'warlock-geniy-spasitelnyy-sosud', 'warlock-geniy-stihiynyy-dar', 'warlock-grobnitsa-levistusa', 'warlock-nebozhitel-lechaschiy-svet',
      'warlock-nezhit-omertvevshaya-obolochka', 'warlock-nezhit-uzhasayuschiy-oblik', 'warlock-odin-sredi-teney', 'warlock-plasch-muh',
      'warlock-poritsanie-talismana', 'warlock-vedmovskoy-klinok-proklyatie-vedmovskogo-klinka', 'warlock-vedmovskoy-klinok-proklyatyy-dospeh', 'warlock-velikiy-drevniy-entropicheskaya-opeka',
      'wild-companion', 'wild-shape', 'wizard-magiya-graviturgii-agressivnoe-prityazhenie', 'wizard-magiya-hronurgii-hrono-sdvig',
    ],
  },
  {
    file: 'flame-05.webp', columns: 4, rows: 4,
    xs: [0, 313, 627, 940, 1254], ys: [0, 313, 627, 940, 1254], inset: 3,
    ids: [
      'wizard-orden-pistsov-probuzhdenie-razuma', 'wizard-orden-pistsov-volshebnoe-pero', 'wizard-pesn-klinka-pesn-klinka', 'wizard-pesn-klinka-pesn-zaschity',
      'wizard-shkola-illyuzii-sobstvennaya-illyuzornost', 'wizard-shkola-ocharovaniya-instinktivnoe-ocharovanie', 'wizard-shkola-ograzhdeniya-proektsiya-zaschity', 'wizard-voennaya-magiya-magicheskoe-otrazhenie',
      'fighter-indomitable', 'paladin-aura-of-protection', 'ranger-ohotnik-dobycha-ohotnika',
    ],
  },
]
