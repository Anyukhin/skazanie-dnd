# Опись 3D-фигурок

Опись версии 1 строится командой node tools/build-3d-figures-roster.mjs. Источники перечитываются при каждом запуске, поэтому таблица не является ручной копией каталога.

В описи 53 видов Асстохана и 84 стат-блоков D&D 5e 2014. Средний рост автоподбираемой гуманоидной модели составляет 1.3 клетки. Рост на доске рассчитан по площади стат-блока и профилю модели, перевод в футы использует тот же ориентир, что и аудит масштаба.

Порядок работ идёт сверху вниз. Сначала перечислены виды Асстохана, затем стат-блоки компендия. В каждой таблице выше стоят виды из большего числа сцен, при равенстве — из большего числа тематических наборов. Общий запасной набор в счёт темы не входит. Числа показывают включение в набор кандидатов, а фактический подбор учитывает сложность встречи и отряд.

## Контракт для съёмочного инструмента

Импортируйте buildFigureCaptureManifest() из tools/build-3d-figures-roster.mjs. Он возвращает стабильный объект с полями version, poses и figures. У каждой записи есть id, label, kind, slug, figure, modelKey, route, size, poses, poseIds, missingPoses и query. Параметр slug/figure — простой slug для «Асстохана» и stat:<полный id стат-блока> для компендия. Все шесть поз idle — стойка, walk — ходьба, attack — атака, hit — попадание, death — смерть, cast — заклинание попадают в query, даже если клип отсутствует.

Порядок поз — `idle`, `walk`, `attack`, `hit`, `death`, `cast`. `✓` отмечает клип с дорожкой сустава или изменение положения части процедурной фигуры при выборке такта, `·` отмечает позу без такого движения, `—` — отсутствие клипа. В последнем случае на листах видна запасная поза рендерера.

## Темы таблицы встреч

| Тема | Стат-блоков | Идентификаторы таблицы |
| --- | ---: | --- |
| goblinoids | 5 | goblin-minion, goblin-warrior, hobgoblin, kobold, bugbear |
| undead | 5 | skeleton, zombie, ghoul, minotaur-skeleton, ogre-zombie |
| beasts | 14 | wolf, dire-wolf, owlbear, giant-rat, giant-wolf-spider, giant-spider, giant-centipede, ankylosaurus, lion, brown-bear, giant-boar, tiger, giant-elk, hippopotamus |
| raiders | 16 | bandit, gnoll-warrior, ogre, orc, goblin-warrior, hobgoblin, bugbear, scout, spy, berserker, bandit-captain, warrior-veteran, ettin, hill-giant, gladiator, tough-boss |
| warband | 16 | gnoll-warrior, ogre, orc, bugbear, hobgoblin, berserker, sahuagin-warrior, bandit-captain, warrior-veteran, ettin, guard-captain, knight, hill-giant, barbed-devil, gladiator, tough-boss |
| law | 5 | scout, spy, warrior-veteran, knight, guard-captain |
| vermin | 7 | giant-rat, kobold, goblin-minion, giant-centipede, violet-fungus, ochre-jelly, giant-scorpion |
| ambush | 13 | bandit, kobold, goblin-minion, giant-wolf-spider, wolf, dire-wolf, scout, spy, lion, tiger, bandit-captain, wyvern, manticore |
| crypt | 9 | skeleton, zombie, ghoul, giant-rat, minotaur-skeleton, giant-centipede, ogre-zombie, animated-armor, ochre-jelly |
| cave | 21 | kobold, giant-spider, giant-rat, bugbear, ghoul, ogre, owlbear, giant-centipede, violet-fungus, minotaur-skeleton, brown-bear, ettin, awakened-tree, ogre-zombie, earth-elemental, hill-giant, xorn, animated-armor, ochre-jelly, barbed-devil, giant-scorpion |
| wilderness | 19 | wolf, dire-wolf, owlbear, gnoll-warrior, giant-spider, giant-wolf-spider, scout, ankylosaurus, lion, brown-bear, giant-boar, tiger, awakened-tree, giant-elk, hippopotamus, hill-giant, giant-scorpion, wyvern, manticore |
| cult | 4 | bandit, spy, bandit-captain, tough-boss |
| generic | 64 | goblin-minion, goblin-warrior, skeleton, zombie, wolf, giant-rat, giant-wolf-spider, giant-spider, orc, hobgoblin, kobold, bugbear, bandit, dire-wolf, ghoul, gnoll-warrior, ogre, owlbear, scout, spy, giant-centipede, violet-fungus, minotaur-skeleton, ankylosaurus, berserker, lion, brown-bear, giant-boar, tiger, sahuagin-warrior, bandit-captain, warrior-veteran, ettin, guard-captain, awakened-tree, giant-elk, ogre-zombie, knight, hippopotamus, earth-elemental, hill-giant, xorn, animated-armor, ochre-jelly, barbed-devil, gladiator, giant-scorpion, wyvern, manticore, tough-boss, giant-crocodile, guard, tough, pirate, priest-acolyte, priest, cultist-fanatic, wight, ghast, minotaur-of-baphomet, hell-hound, mammoth, basilisk, imp |

## Авторские столкновения сценария

Всего встреч с тематическим набором — 7.

| Локация | Название | Тема | Сложность |
| --- | --- | --- | --- |
| astohan-ash-watch | Глава 1 · Пепельная застава | wilderness | medium |
| astohan-wild-forest | Линия Древа · Дикий лес | wilderness | medium |
| astohan-mirror-lake | Озеро Двух Отражений | wilderness | hard |
| astohan-cursed-woods | Проклятый лес | undead | hard |
| astohan-smugglers-cave | Пещера Чёрного Эха | raiders | medium |
| astohan-obsidian-pass | Обсидиановый перевал | wilderness | hard |
| astohan-vulkanis-brazier | Жаровня Вулканиса, условная засада | warband | medium |

Механики сюжетных NPC из campaign-worlds-v1.json сохранены для сверки.

| NPC | Локация | Подпись | Сложность |
| --- | --- | --- | --- |
| astohan-ares | — | Король Арес | deadly |
| astohan-ivara | — | Маршал Ивара Тейн | hard |
| astohan-oren | — | Орен Фаль | medium |
| astohan-mira | — | Мира Венн | hard |
| astohan-lomar | — | Ломар | deadly |
| astohan-eldrin | — | Элдрин | deadly |
| astohan-kaelan | — | Каэлан Вердант | deadly |
| astohan-sargat | — | Саргат | deadly |

## Виды «Асстохана»

| Вид | Название | Размер | Чем рисуется | Ключ модели | Позы | Рост против категории | Сцен / тем | Темы / авторские сцены |
| --- | --- | --- | --- | --- | --- | --- | ---: | --- |
| ettin | Эттин | large | сборка из примитивов | astohan-figure-ettin | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 6 / 4 | raiders, warband, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-smugglers-cave (medium), astohan-obsidian-pass (hard), astohan-vulkanis-brazier (medium) |
| hill-giant | Холмовой великан | huge | сборка из примитивов | astohan-figure-hill-giant | ✓✓✓✓✓✓ | 3.48 кл, 15.39 фт / 22 фт (×0.7) | 6 / 4 | raiders, warband, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-smugglers-cave (medium), astohan-obsidian-pass (hard), astohan-vulkanis-brazier (medium) |
| ogre | Огр | large | сборка из примитивов | astohan-figure-ogre | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 6 / 4 | raiders, warband, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-smugglers-cave (medium), astohan-obsidian-pass (hard), astohan-vulkanis-brazier (medium) |
| gnoll | Гнолл | medium | сборка из примитивов | astohan-figure-gnoll | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 6 / 3 | raiders, warband, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-smugglers-cave (medium), astohan-obsidian-pass (hard), astohan-vulkanis-brazier (medium) |
| banshee | Баньши | medium | сборка из примитивов | astohan-figure-banshee | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 5 / 3 | undead, crypt, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-cursed-woods (hard), astohan-obsidian-pass (hard) |
| giant-rat | Гигантская крыса | small | GLB | rat | ✓✓✓✓✓— | 0.73 кл, 3.23 фт / 3.5 фт (×0.923) | 4 / 5 | beasts, vermin, crypt, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| spider | Паук | tiny | GLB | spider | ✓✓✓✓✓— | 0.45 кл, 1.99 фт / 1.5 фт (×1.327) | 4 / 4 | beasts, vermin, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| brown-bear | Бурый медведь | large | сборка из примитивов | astohan-figure-brown-bear | ✓✓✓✓✓✓ | 1.38 кл, 6.1 фт / 11 фт (×0.555) | 4 / 3 | beasts, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| dire-wolf | Лютый волк | large | сборка из примитивов | astohan-figure-dire-wolf | ✓✓✓✓✓✓ | 1.18 кл, 5.22 фт / 11 фт (×0.474) | 4 / 3 | beasts, ambush, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| giant-spider | Гигантский паук | large | сборка из примитивов | astohan-figure-giant-spider | ✓✓✓✓✓✓ | 0.78 кл, 3.45 фт / 11 фт (×0.314) | 4 / 3 | beasts, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| jackal | Шакал | small | сборка из примитивов | astohan-figure-jackal | ✓✓✓✓✓✓ | 0.65 кл, 2.88 фт / 3.5 фт (×0.821) | 4 / 3 | beasts, vermin, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| lion | Лев | large | сборка из примитивов | astohan-figure-lion | ✓✓✓✓✓✓ | 1.13 кл, 5 фт / 11 фт (×0.454) | 4 / 3 | beasts, ambush, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| owlbear | Совомед | large | сборка из примитивов | astohan-figure-owlbear | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 3 | beasts, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| wolf | Волк | medium | GLB | wolf | ✓✓✓✓✓— | 0.8 кл, 3.54 фт / 5.75 фт (×0.615) | 4 / 3 | beasts, ambush, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| chimera | Химера | large | сборка из примитивов | astohan-figure-chimera | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 2 | cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| cyclops | Циклоп | huge | сборка из примитивов | astohan-figure-cyclops | ✓✓✓✓✓✓ | 3.48 кл, 15.39 фт / 22 фт (×0.7) | 4 / 2 | cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| giant-boar | Гигантский кабан | large | сборка из примитивов | astohan-figure-giant-boar | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 11 фт (×0.503) | 4 / 2 | beasts, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| hell-hound | Адская гончая | medium | сборка из примитивов | astohan-figure-hell-hound | ✓✓✓✓✓✓ | 0.62 кл, 2.74 фт / 5.75 фт (×0.477) | 4 / 2 | cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| hyena | Гиена | medium | сборка из примитивов | astohan-figure-hyena | ✓✓✓✓✓✓ | 0.74 кл, 3.27 фт / 5.75 фт (×0.569) | 4 / 2 | beasts, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| manticore | Мантикора | large | сборка из примитивов | astohan-figure-manticore | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 2 | ambush, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| troll | Тролль | large | сборка из примитивов | astohan-figure-troll | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 2 | cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| wyvern | Виверна | large | сборка из примитивов | astohan-figure-wyvern | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 2 | ambush, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| air-elemental | Воздушный элементаль | large | сборка из примитивов | astohan-figure-air-elemental | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| awakened-shrub | Пробуждённый куст | small | сборка из примитивов | astohan-figure-awakened-shrub | ✓✓✓✓✓✓ | 0.72 кл, 3.18 фт / 3.5 фт (×0.91) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| basilisk | Василиск | medium | сборка из примитивов | astohan-figure-basilisk | ✓✓✓✓✓✓ | 0.8 кл, 3.54 фт / 5.75 фт (×0.615) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| couatl | Коатль | medium | сборка из примитивов | astohan-figure-couatl | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| displacer-beast | Ускользающий зверь | large | сборка из примитивов | astohan-figure-displacer-beast | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| gorgon | Горгона | large | сборка из примитивов | astohan-figure-gorgon | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| harpy | Гарпия | medium | сборка из примитивов | astohan-figure-harpy | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| red-dragon-wyrmling | Вирмлинг красного дракона | medium | GLB | astohan-red-dragon | ✓✓✓✓✓— | 1.5 кл, 6.63 фт / 5.75 фт (×1.154) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| water-elemental | Водяной элементаль | large | сборка из примитивов | astohan-figure-water-elemental | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| young-red-dragon | Молодой красный дракон | large | GLB | astohan-red-dragon | ✓✓✓✓✓— | 2.4 кл, 10.62 фт / 11 фт (×0.965) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| bandit-captain | Капитан разбойников | medium | модель человека | traveler | ✓✓✓✓✓✓ | 1.32 кл, 5.84 фт / 5.75 фт (×1.015) | 2 / 4 | raiders, warband, ambush, cult, generic / astohan-smugglers-cave (medium), astohan-vulkanis-brazier (medium) |
| bugbear | Багбир | medium | сборка из примитивов | astohan-figure-bugbear | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 2 / 4 | goblinoids, raiders, warband, cave, generic / astohan-smugglers-cave (medium), astohan-vulkanis-brazier (medium) |
| hobgoblin | Хобгоблин | medium | сборка из примитивов | astohan-figure-hobgoblin | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 2 / 4 | goblinoids, raiders, warband, cave, generic / astohan-smugglers-cave (medium), astohan-vulkanis-brazier (medium) |
| veteran | Ветеран | medium | модель человека | traveler | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 2 / 4 | raiders, warband, law, cave, generic / astohan-smugglers-cave (medium), astohan-vulkanis-brazier (medium) |
| orc | Орк | medium | сборка из примитивов | astohan-figure-orc | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 2 / 3 | raiders, warband, cave, generic / astohan-smugglers-cave (medium), astohan-vulkanis-brazier (medium) |
| berserker | Берсерк | medium | модель человека | traveler | ✓✓✓✓✓✓ | 1.36 кл, 6.02 фт / 5.75 фт (×1.046) | 2 / 2 | raiders, warband, generic / astohan-smugglers-cave (medium), astohan-vulkanis-brazier (medium) |
| goblin | Гоблин | small | GLB | goblin-quaternius | ✓✓✓✓✓— | 0.95 кл, 4.2 фт / 3.5 фт (×1.201) | 1 / 5 | goblinoids, raiders, vermin, ambush, cave, generic / astohan-smugglers-cave (medium) |
| bandit | Разбойник | medium | модель человека | traveler | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | raiders, ambush, cult, generic / astohan-smugglers-cave (medium) |
| crawling-claw | Ползающая рука | tiny | сборка из примитивов | astohan-figure-crawling-claw | ······ | 0.3 кл, 1.33 фт / 1.5 фт (×0.885) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| flameskull | Пылающий череп | tiny | сборка из примитивов | astohan-figure-flameskull | ✓✓✓✓✓✓ | 0.48 кл, 2.12 фт / 1.5 фт (×1.415) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| ghast | Вурдалак | medium | сборка из примитивов | astohan-figure-ghast | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| ghost | Привидение | medium | сборка из примитивов | astohan-figure-ghost | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| ghoul | Упырь | medium | сборка из примитивов | astohan-figure-ghoul | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| minotaur-skeleton | Скелет минотавра | large | сборка из примитивов | astohan-figure-minotaur-skeleton | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| specter | Спектр | medium | сборка из примитивов | astohan-figure-specter | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| vampire-spawn | Порождение вампира | medium | сборка из примитивов | astohan-figure-vampire-spawn | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| wight | Умертвие | medium | сборка из примитивов | astohan-figure-wight | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| barbed-devil | Шипастый дьявол | medium | сборка из примитивов | astohan-figure-barbed-devil | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 2 | warband, cave, generic / astohan-vulkanis-brazier (medium) |
| mummy | Мумия | medium | сборка из примитивов | astohan-figure-mummy | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 2 | undead, crypt, generic / astohan-cursed-woods (hard) |
| skeleton | Скелет | medium | GLB | skeleton-quaternius | ✓✓✓✓✓— | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 2 | undead, crypt, generic / astohan-cursed-woods (hard) |
| zombie | Зомби | medium | сборка из примитивов | astohan-figure-zombie | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 2 | undead, crypt, generic / astohan-cursed-woods (hard) |

## Стат-блоки D&D 5e 2014

| Вид | Название | Размер | Чем рисуется | Ключ модели | Позы | Рост против категории | Сцен / тем | Темы / авторские сцены |
| --- | --- | --- | --- | --- | --- | --- | ---: | --- |
| ettin | Эттин | large | сборка из примитивов | astohan-figure-ettin | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 6 / 4 | raiders, warband, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-smugglers-cave (medium), astohan-obsidian-pass (hard), astohan-vulkanis-brazier (medium) |
| hill-giant | Холмовой великан | huge | сборка из примитивов | astohan-figure-hill-giant | ✓✓✓✓✓✓ | 3.48 кл, 15.39 фт / 22 фт (×0.7) | 6 / 4 | raiders, warband, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-smugglers-cave (medium), astohan-obsidian-pass (hard), astohan-vulkanis-brazier (medium) |
| ogre | Огр | large | сборка из примитивов | astohan-figure-ogre | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 6 / 4 | raiders, warband, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-smugglers-cave (medium), astohan-obsidian-pass (hard), astohan-vulkanis-brazier (medium) |
| gnoll | Гнолл | medium | сборка из примитивов | astohan-figure-gnoll | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 6 / 3 | raiders, warband, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-smugglers-cave (medium), astohan-obsidian-pass (hard), astohan-vulkanis-brazier (medium) |
| banshee | Баньши | medium | сборка из примитивов | astohan-figure-banshee | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 5 / 3 | undead, crypt, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-cursed-woods (hard), astohan-obsidian-pass (hard) |
| giant-rat | Гигантская крыса | small | GLB | rat | ✓✓✓✓✓— | 0.73 кл, 3.23 фт / 3.5 фт (×0.923) | 4 / 5 | beasts, vermin, crypt, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| spider | Паук | tiny | GLB | spider | ✓✓✓✓✓— | 0.45 кл, 1.99 фт / 1.5 фт (×1.327) | 4 / 4 | beasts, vermin, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| brown-bear | Бурый медведь | large | сборка из примитивов | astohan-figure-brown-bear | ✓✓✓✓✓✓ | 1.38 кл, 6.1 фт / 11 фт (×0.555) | 4 / 3 | beasts, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| dire-wolf | Лютый волк | large | сборка из примитивов | astohan-figure-dire-wolf | ✓✓✓✓✓✓ | 1.18 кл, 5.22 фт / 11 фт (×0.474) | 4 / 3 | beasts, ambush, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| giant-spider | Гигантский паук | large | сборка из примитивов | astohan-figure-giant-spider | ✓✓✓✓✓✓ | 0.78 кл, 3.45 фт / 11 фт (×0.314) | 4 / 3 | beasts, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| jackal | Шакал | small | сборка из примитивов | astohan-figure-jackal | ✓✓✓✓✓✓ | 0.65 кл, 2.88 фт / 3.5 фт (×0.821) | 4 / 3 | beasts, vermin, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| lion | Лев | large | сборка из примитивов | astohan-figure-lion | ✓✓✓✓✓✓ | 1.13 кл, 5 фт / 11 фт (×0.454) | 4 / 3 | beasts, ambush, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| owlbear | Совомед | large | сборка из примитивов | astohan-figure-owlbear | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 3 | beasts, cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| wolf | Волк | medium | GLB | wolf | ✓✓✓✓✓— | 0.8 кл, 3.54 фт / 5.75 фт (×0.615) | 4 / 3 | beasts, ambush, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| chimera | Химера | large | сборка из примитивов | astohan-figure-chimera | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 2 | cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| cyclops | Циклоп | huge | сборка из примитивов | astohan-figure-cyclops | ✓✓✓✓✓✓ | 3.48 кл, 15.39 фт / 22 фт (×0.7) | 4 / 2 | cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| giant-boar | Гигантский кабан | large | сборка из примитивов | astohan-figure-giant-boar | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 11 фт (×0.503) | 4 / 2 | beasts, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| hell-hound | Адская гончая | medium | сборка из примитивов | astohan-figure-hell-hound | ✓✓✓✓✓✓ | 0.62 кл, 2.74 фт / 5.75 фт (×0.477) | 4 / 2 | cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| hyena | Гиена | medium | сборка из примитивов | astohan-figure-hyena | ✓✓✓✓✓✓ | 0.74 кл, 3.27 фт / 5.75 фт (×0.569) | 4 / 2 | beasts, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| manticore | Мантикора | large | сборка из примитивов | astohan-figure-manticore | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 2 | ambush, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| troll | Тролль | large | сборка из примитивов | astohan-figure-troll | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 2 | cave, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| wyvern | Виверна | large | сборка из примитивов | astohan-figure-wyvern | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 2 | ambush, wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| air-elemental | Воздушный элементаль | large | сборка из примитивов | astohan-figure-air-elemental | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| awakened-shrub | Пробуждённый куст | small | сборка из примитивов | astohan-figure-awakened-shrub | ✓✓✓✓✓✓ | 0.72 кл, 3.18 фт / 3.5 фт (×0.91) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| basilisk | Василиск | medium | сборка из примитивов | astohan-figure-basilisk | ✓✓✓✓✓✓ | 0.8 кл, 3.54 фт / 5.75 фт (×0.615) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| couatl | Коатль | medium | сборка из примитивов | astohan-figure-couatl | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| displacer-beast | Ускользающий зверь | large | сборка из примитивов | astohan-figure-displacer-beast | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| gorgon | Горгона | large | сборка из примитивов | astohan-figure-gorgon | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| harpy | Гарпия | medium | сборка из примитивов | astohan-figure-harpy | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| red-dragon-wyrmling | Вирмлинг красного дракона | medium | GLB | astohan-red-dragon | ✓✓✓✓✓— | 1.5 кл, 6.63 фт / 5.75 фт (×1.154) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| water-elemental | Водяной элементаль | large | сборка из примитивов | astohan-figure-water-elemental | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| young-red-dragon | Молодой красный дракон | large | GLB | astohan-red-dragon | ✓✓✓✓✓— | 2.4 кл, 10.62 фт / 11 фт (×0.965) | 4 / 1 | wilderness, generic / astohan-ash-watch (medium), astohan-wild-forest (medium), astohan-mirror-lake (hard), astohan-obsidian-pass (hard) |
| bandit-captain | Капитан разбойников | medium | модель человека | traveler | ✓✓✓✓✓✓ | 1.32 кл, 5.84 фт / 5.75 фт (×1.015) | 2 / 4 | raiders, warband, ambush, cult, generic / astohan-smugglers-cave (medium), astohan-vulkanis-brazier (medium) |
| bugbear | Багбир | medium | сборка из примитивов | astohan-figure-bugbear | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 2 / 4 | goblinoids, raiders, warband, cave, generic / astohan-smugglers-cave (medium), astohan-vulkanis-brazier (medium) |
| hobgoblin | Хобгоблин | medium | сборка из примитивов | astohan-figure-hobgoblin | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 2 / 4 | goblinoids, raiders, warband, cave, generic / astohan-smugglers-cave (medium), astohan-vulkanis-brazier (medium) |
| veteran | Ветеран | medium | модель человека | traveler | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 2 / 4 | raiders, warband, law, cave, generic / astohan-smugglers-cave (medium), astohan-vulkanis-brazier (medium) |
| orc | Орк | medium | сборка из примитивов | astohan-figure-orc | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 2 / 3 | raiders, warband, cave, generic / astohan-smugglers-cave (medium), astohan-vulkanis-brazier (medium) |
| berserker | Берсерк | medium | модель человека | traveler | ✓✓✓✓✓✓ | 1.36 кл, 6.02 фт / 5.75 фт (×1.046) | 2 / 2 | raiders, warband, generic / astohan-smugglers-cave (medium), astohan-vulkanis-brazier (medium) |
| goblin | Гоблин | small | GLB | goblin-quaternius | ✓✓✓✓✓— | 0.95 кл, 4.2 фт / 3.5 фт (×1.201) | 1 / 5 | goblinoids, raiders, vermin, ambush, cave, generic / astohan-smugglers-cave (medium) |
| bandit | Разбойник | medium | модель человека | traveler | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | raiders, ambush, cult, generic / astohan-smugglers-cave (medium) |
| crawling-claw | Ползающая рука | tiny | сборка из примитивов | astohan-figure-crawling-claw | ······ | 0.3 кл, 1.33 фт / 1.5 фт (×0.885) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| flameskull | Пылающий череп | tiny | сборка из примитивов | astohan-figure-flameskull | ✓✓✓✓✓✓ | 0.48 кл, 2.12 фт / 1.5 фт (×1.415) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| ghast | Вурдалак | medium | сборка из примитивов | astohan-figure-ghast | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| ghost | Привидение | medium | сборка из примитивов | astohan-figure-ghost | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| ghoul | Упырь | medium | сборка из примитивов | astohan-figure-ghoul | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| minotaur-skeleton | Скелет минотавра | large | сборка из примитивов | astohan-figure-minotaur-skeleton | ✓✓✓✓✓✓ | 2.125 кл, 9.4 фт / 11 фт (×0.854) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| specter | Спектр | medium | сборка из примитивов | astohan-figure-specter | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| vampire-spawn | Порождение вампира | medium | сборка из примитивов | astohan-figure-vampire-spawn | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| wight | Умертвие | medium | сборка из примитивов | astohan-figure-wight | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 3 | undead, crypt, cave, generic / astohan-cursed-woods (hard) |
| barbed-devil | Шипастый дьявол | medium | сборка из примитивов | astohan-figure-barbed-devil | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 2 | warband, cave, generic / astohan-vulkanis-brazier (medium) |
| mummy | Мумия | medium | сборка из примитивов | astohan-figure-mummy | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 2 | undead, crypt, generic / astohan-cursed-woods (hard) |
| skeleton | Скелет | medium | GLB | skeleton-quaternius | ✓✓✓✓✓— | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 2 | undead, crypt, generic / astohan-cursed-woods (hard) |
| zombie | Зомби | medium | сборка из примитивов | astohan-figure-zombie | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 1 / 2 | undead, crypt, generic / astohan-cursed-woods (hard) |
| kobold | Кобольд | small | сборка из примитивов | astohan-figure-kobold | ✓✓✓✓✓✓ | 0.85 кл, 3.76 фт / 3.5 фт (×1.074) | 0 / 4 | goblinoids, vermin, ambush, cave, generic / — |
| giant-fire-beetle | Гигантский огненный жук | small | сборка из примитивов | astohan-figure-giant-fire-beetle | ✓✓✓✓✓✓ | 0.4 кл, 1.77 фт / 3.5 фт (×0.505) | 0 / 3 | beasts, vermin, cave, generic / — |
| animated-armor | Оживлённый доспех | medium | сборка из примитивов | astohan-figure-animated-armor | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 0 / 2 | crypt, cave, generic / — |
| scorpion | Скорпион | tiny | сборка из примитивов | astohan-figure-scorpion | ✓✓✓✓✓✓ | 0.28 кл, 1.24 фт / 1.5 фт (×0.826) | 0 / 2 | beasts, vermin, generic / — |
| acolyte | Прислужник | medium | модель человека | astohan-figure-acolyte | ✓✓✓✓✓✓ | 1.17 кл, 5.17 фт / 5.75 фт (×0.9) | 0 / 1 | cult, generic / — |
| black-pudding | Чёрная слизь | large | сборка из примитивов | astohan-figure-black-pudding | ······ | 1.13 кл, 5 фт / 11 фт (×0.454) | 0 / 1 | cave, generic / — |
| chuul | Чууль | large | сборка из примитивов | astohan-figure-chuul | ✓✓✓✓✓✓ | 1.67 кл, 7.39 фт / 11 фт (×0.672) | 0 / 1 | cave, generic / — |
| cult-fanatic | Фанатик культа | medium | модель человека | astohan-figure-cult-fanatic | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 0 / 1 | cult, generic / — |
| cultist | Культист | medium | модель человека | astohan-figure-cultist | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 0 / 1 | cult, generic / — |
| drider | Драук | large | сборка из примитивов | astohan-figure-drider | ✓✓✓✓✓✓ | 1.78 кл, 7.87 фт / 11 фт (×0.716) | 0 / 1 | cave, generic / — |
| earth-elemental | Земляной элементаль | large | сборка из примитивов | astohan-figure-earth-elemental | ✓✓✓✓✓✓ | 1.86 кл, 8.23 фт / 11 фт (×0.748) | 0 / 1 | cave, generic / — |
| gelatinous-cube | Студенистый куб | large | сборка из примитивов | astohan-figure-gelatinous-cube | ······ | 1.65 кл, 7.3 фт / 11 фт (×0.663) | 0 / 1 | cave, generic / — |
| guard | Стражник | medium | модель человека | astohan-figure-guard | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 0 / 1 | law, generic / — |
| homunculus | Гомункул | tiny | сборка из примитивов | astohan-figure-homunculus | ✓✓✓✓✓✓ | 0.47 кл, 2.08 фт / 1.5 фт (×1.386) | 0 / 1 | cave, generic / — |
| imp | Бес | tiny | сборка из примитивов | astohan-figure-imp | ✓✓✓✓✓✓ | 0.56 кл, 2.48 фт / 1.5 фт (×1.651) | 0 / 1 | cave, generic / — |
| mammoth | Мамонт | huge | сборка из примитивов | astohan-figure-mammoth | ✓✓✓✓✓✓ | 2.07 кл, 9.16 фт / 22 фт (×0.416) | 0 / 1 | beasts, generic / — |
| mimic | Мимик | medium | сборка из примитивов | astohan-figure-mimic | ✓✓✓✓✓✓ | 0.78 кл, 3.45 фт / 5.75 фт (×0.6) | 0 / 1 | cave, generic / — |
| minotaur | Минотавр | large | сборка из примитивов | astohan-figure-minotaur | ✓✓✓✓✓✓ | 1.88 кл, 8.32 фт / 11 фт (×0.756) | 0 / 1 | cave, generic / — |
| commoner | Обыватель | medium | модель человека | astohan-figure-commoner | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 0 / 0 | generic / — |
| fire-elemental | Огненный элементаль | large | сборка из примитивов | astohan-figure-fire-elemental | ✓✓✓✓·✓ | 2.12 кл, 9.38 фт / 11 фт (×0.852) | 0 / 0 | generic / — |
| flesh-golem | Мясной голем | medium | сборка из примитивов | astohan-figure-flesh-golem | ✓✓✓✓✓✓ | 1.5 кл, 6.63 фт / 5.75 фт (×1.154) | 0 / 0 | generic / — |
| helmed-horror | Шлемоносный ужас | medium | сборка из примитивов | astohan-figure-helmed-horror | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 0 / 0 | generic / — |
| lemure | Лемур | medium | сборка из примитивов | astohan-figure-lemure | ✓✓✓✓✓✓ | 0.92 кл, 4.07 фт / 5.75 фт (×0.708) | 0 / 0 | generic / — |
| mage | Маг | medium | модель человека | astohan-figure-mage | ✓✓✓✓✓✓ | 1.25 кл, 5.53 фт / 5.75 фт (×0.962) | 0 / 0 | generic / — |
| medusa | Медуза | medium | сборка из примитивов | astohan-figure-medusa | ✓✓✓✓✓✓ | 1.38 кл, 6.1 фт / 5.75 фт (×1.062) | 0 / 0 | generic / — |
| succubus | Суккуб / Инкуб | medium | сборка из примитивов | astohan-figure-succubus | ✓✓✓✓✓✓ | 1.42 кл, 6.28 фт / 5.75 фт (×1.092) | 0 / 0 | generic / — |
| vrock | Врок | large | сборка из примитивов | astohan-figure-vrock | ✓✓✓✓✓✓ | 1.86 кл, 8.23 фт / 11 фт (×0.748) | 0 / 0 | generic / — |
| wererat | Веркрыса | medium | сборка из примитивов | astohan-figure-wererat | ✓✓✓✓✓✓ | 1.08 кл, 4.78 фт / 5.75 фт (×0.831) | 0 / 0 | generic / — |
| werewolf | Вервольф | medium | сборка из примитивов | astohan-figure-werewolf | ✓✓✓✓✓✓ | 1.43 кл, 6.33 фт / 5.75 фт (×1.1) | 0 / 0 | generic / — |
| young-brass-dragon | Молодой латунный дракон | large | сборка из примитивов | astohan-figure-young-brass-dragon | ✓✓✓✓✓✓ | 1.57 кл, 6.94 фт / 11 фт (×0.631) | 0 / 0 | generic / — |
| young-white-dragon | Молодой белый дракон | large | сборка из примитивов | astohan-figure-young-white-dragon | ✓✓✓✓✓✓ | 1.57 кл, 6.94 фт / 11 фт (×0.631) | 0 / 0 | generic / — |

Ключ модели вычисляет `resolveModelProfile`, шкалу высоты — `figureHeightFor`. Если у модели GLB нет готового клипа попадания, опись учитывает движение, которое загрузчик строит по известным суставам. Модель человека включает гуманоидный GLB с накладками или общий гуманоидный профиль. Для строки «нет отдельной фигуры» ключ указывает на запасную модель. Состав тематических наборов 2014 вычисляется через `classicMonstersForTheme` с теми же правилами отбора, что и в Rust. Таблица наборов SRD 5.2.1 выше взята из `THEME_ROSTERS` и `srd_5_2_1_monsters.json`. Шесть авторских столкновений используют `location.encounter`, финальная засада — `attention.finale.ready_ambush`.
