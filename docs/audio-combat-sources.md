# Боевые звуки — источники и проверка

Пакет содержит 149 коротких записей в `public/assets/audio/combat`: 53
исходных и 96 записей своего звука заклинаний (раздел «Свой звук
заклинаний» ниже). Это записи и лицензированные исходники, а не
синтезированные осцилляторы. Все выходные файлы — OGG Vorbis, 44,1 кГц, mono;
громкость исходных 53 приведена FFmpeg к целевому уровню
`I=-18 LUFS, TP=-1.5 dBTP, LRA=7`. Обрезка применялась только к длинным петлям
и атмосферным записям, чтобы боевые фазы не держали буфер несколько секунд.

## Источники

| sourceId | Источник | Лицензия | Использование |
| --- | --- | --- | --- |
| `oga-jc-fantasy-sfx-vol1-ccby4` | [JC Sounds — Fantasy SFX Pack Vol 1](https://opengameart.org/content/jc-sounds-fantasy-sfx-pack-vol-1), автор JC Sounds | CC BY 4.0 | Огонь, лёд, электричество, лечение, некротика, щит, телепортация, меч, лук |
| `kenney-sci-fi-sounds-cc0` | [Kenney Sci-fi Sounds](https://kenney.nl/assets/sci-fi-sounds) | CC0 | Кислота и силовое поле |
| `kenney-impact-sounds-cc0` | [Kenney Impact Sounds](https://kenney.nl/assets/impact-sounds) | CC0 | Удар, безоружный бой, металлическое попадание; шаги по камню, дереву и траве, падение тела (звуки действий) |
| `kenney-rpg-audio-cc0` | [Kenney RPG Audio](https://kenney.nl/assets/rpg-audio) | CC0 | Тканевый rustle для сети; шаги, двери, засов, скрип крышки, монеты (звуки действий) |
| `kenney-interface-sounds-cc0` | [Kenney Interface Sounds](https://kenney.nl/assets/interface-sounds) | CC0 | Щелчки, вкладки, подтверждение, отказ, сигнал своего хода |
| `kenney-ui-audio-cc0` | [Kenney UI Audio](https://kenney.nl/assets/ui-audio) | CC0 | Два варианта щелчка кнопки |
| `kenney-casino-audio-cc0` | [Kenney Casino Audio](https://kenney.nl/assets/casino-audio) | CC0 | Бросок кости |
| `oga-various-sfx-cc0` | [Various Sound Effects](https://opengameart.org/content/various-sound-effects-0), автор Spring Spring | CC0 | Гром, взрыв, яд, вода, ветер, рой, копьё, бросок, камень для пращи, записанный выстрел и промах |
| `oga-earth-element-cc0` | [Earth Element Magic Spell](https://opengameart.org/content/earth-element-magic-spell), автор qubodup | CC0 | Земля |
| `oga-fantasy-magic-cc0` | [Fantasy Magic Spell](https://opengameart.org/content/fantasy-magic-spell), автор Almitory | CC0 | Психический импульс |
| `oga-magic-words-cc0` | [Magic Words + Healing Sound Effect](https://opengameart.org/content/magic-words-healing-sound-effect), автор Spring Spring | CC0 | Психический/арканный импульс |
| `oga-short-wind-cc0` | [Short wind sound](https://opengameart.org/content/short-wind-sound), автор remaxim | CC0 | Ветер и промах |

Для CC BY 4.0 требуется указать автора JC Sounds и ссылку на источник при
распространении. Источник Kenney прямо обозначает эти наборы как CC0. Файлы
OpenGameArt взяты только со страниц, где для конкретного материала указана
CC0; материалы с неоднозначной или несовместимой лицензией не включались.

## Runtime

[manifest.json](../public/assets/audio/combat/manifest.json) содержит
`version: 1`, 149 боевых клипов (и 44 клипа действий) с фактическими
`durationMs`, URL и `sourceId` (у склеенных — ещё `sourceIds`), а также
профили фаз `cast`, `launch`, `impact`, `miss`, `critical`, `blocked`,
`complete`. Профили заклинаний покрывают все 34 sound families, их уточнения
по виду показа и 27 своих профилей образцовых заклинаний (раздел ниже), в том числе
`flame`, `frost`, `electric`, `thunder`, `acid`, `poison`,
`necrotic`, `radiant`, `force`, `psychic`, `healing`, `ward`,
`control`, `teleport`, `summon`, `earth`, `wind`, `water`,
`swarm`, `weapon`, а также fallback families. Атаки имеют профили
`slash`, `pierce`, `bludgeon`, `unarmed`, `bow`, `crossbow`,
`thrown`, `net`, `natural`, `dart`, `sling`, `firearm`, `wand`.
Для `silence` в manifest есть отдельный пустой профиль: это намеренная тишина
для заклинаний без звукового события, а не подмена тишины одиночным beep.
Сама «Тишина» площадью с 2026-12-05 звучит своим профилем — щелчок и
глохнущий шорох, когда купол накрывает место.

Один записанный клип может звучать в нескольких профилях, когда материал
совпадает (например, `attack-miss` — промах большинства семей).
С 2026-12-05 у каждой звучащей семьи своя пара «подготовка — удар»: прежде
13 семей повторяли записи соседней целиком.

Пустой `cast` у `bludgeon`, `unarmed`, `crossbow`, `thrown`, `dart`, `sling` и
`firearm` намеренный: для этих атак стартовая фаза не создаёт ранний impact или
второй выстрел. Выстрел огнестрельного оружия звучит только в `launch`, а
попадание — в `impact`; промах использует короткий wind. `spell:environment`
имеет один детерминированный wind fallback, чтобы общий профиль не выбирал
случайный материал воды, земли или роя.
Такие пустые фазы явно перечислены в `silentPhases` и сопровождаются
`silenceReason`; профиль `spell:silence` намеренно молчит на всех трёх фазах.
Сеть использует только тканевый rustle на броске и падении, без металлического
удара или звукового акцента урона.

### Воспроизведение (с 2026-10-01)

Записи не меняются и не синтезируются — меняется только то, как они звучат:

- **уровни фаз:** подготовка −5 дБ, выпуск −3, попадание 0, крит +2, блок −2,
  промах −4; крит без своей записи — запись попадания громче;
- **`criticalLayer`** — необязательный ключ профиля атаки: под критом на −5 дБ
  играет вторая запись-подложка;
- **разброс:** каждое проигрывание получает ±5 % скорости и ±1,5 дБ,
  выведенные из id события (повтор той же реплики звучит одинаково); только что
  звучавший вариант не повторяется, одна запись — не больше двух голосов;
- **без дублей:** если у снаряда запись подготовки совпадает с выпуском, она
  звучит один раз;
- **запасной звук по школе:** заклинание без своей семьи звучит профилем школы
  (воплощение → force, некромантия → necrotic, ограждение → ward…);
- **стерео:** панорама до ±0,7 по месту на экране, подготовка и выпуск — у
  исполнителя, контакт — у цели, событие за кадром вдвое тише;
- **приглушение атмосферы:** громкий контакт на миг опускает петлю места не
  глубже 80 %, с возвратом за 350 мс; в mute ничего не происходит.

Молчат по-прежнему события без записи: наложение состояния, урон вне реплики
заклинания или удара (ловушки, падение). Смерть, шаги и прочие действия
звучат записями раздела ниже.

## Звуки действий (с 2026-12-04)

Этап Д1 `docs/vision-plan.md`. Тот же движок `src/combat-audio.ts` — общая
шина, лимит голосов, mute и громкость «Звуки боя»; нового проигрывателя и
нового ползунка нет. Что и когда звучит, решает чистый модуль
`src/action-audio.ts`; проверки — `test/action-audio.test.mjs`.

**Манифест.** Необязательный раздел `actions` того же `manifest.json`:
`{ "<ключ>": "<id клипа>" | ["<id>", …] }`, id — из общего `clips`. Без
раздела манифест валиден, действия молчат (`playAction` отвечает `false`, без
исключений). Ключ вне словаря `ACTION_AUDIO_KEYS` не звучит. Если у ключа нет
своей записи, ищется запасной внутри семейства: `step:sand` → `step:earth` →
`step`, `ui:confirm` → `ui:click`, `door:break` → `door:open`.

**Воспроизведение.** Варианты одного ключа чередуются без повтора подряд, с
тем же разбросом ±5 % скорости и ±1,5 дБ. Уровень — по семейству
(`COMBAT_AUDIO_ACTION_LEVEL_DB`, относительно попадания): интерфейс −16 дБ,
шаг −14, кость и добыча −9, сундук −7, дверь −6, ход −5, падение −1. Порог
частоты одного семейства (`COMBAT_AUDIO_ACTION_THROTTLE_MS`): щелчок 70 мс,
шаг 90 мс, ход 1,5 с. Действие не приглушает атмосферу, кроме падения.
Пропуск анимации и смена раздела не обрывают уже звучащий щелчок; mute и
скрытая вкладка — обрывают.

**Откуда сигнал.** Звук — следствие подтверждённого сервером; своё нажатие
кнопки — единственное исключение (отклик интерфейса).

| Действие | Ключи | Момент | Где подключено |
| --- | --- | --- | --- |
| Кнопка, вкладка | `ui:click`, `ui:tab`, `ui:confirm`, `ui:deny` | щелчок по кнопке, ссылке, вкладке, флажку; `data-sound="none\|click\|tab\|confirm\|deny"` переопределяет, отключённое молчит, кнопка `type="submit"` — `ui:confirm` | один слушатель `click` (capture) на `document` в `App.tsx`; доска 2D помечена `data-sound="none"` — клетка звучит шагом, а не щелчком |
| Бросок кости | `dice:roll` | кость легла со значением сервера — свой бросок, чужой (`lastDiceRoll`) или проверка | `DiceRollScene` `onSettled` ← `DiceTray` и сцена проверки в `App.tsx` |
| Начало своего хода | `turn:start` | очередь боя перешла к герою зрителя | `turnStartAudioKey` в эффекте сигнала хода `App.tsx` |
| Шаг | `step`, `step:stone` (и мрамор), `step:wood`, `step:earth`, `step:grass`, `step:sand`, `step:metal`, `step:ice`, `step:water`, `step:mud`, `step:rubble` | реплика `move` (событие `ActorMoved` или запись журнала): шаг на каждую клетку маршрута, когда фигурка пересекает середину пути к ней; материал — той клетки, покрытие (вода, грязь, лёд, щебень) сильнее пола | `scheduleSteps` в `TacticalBoard.tsx` (2D, кривая хода ease-out) и `TacticalBoard3D.tsx` (ровный ход, панорама по фигурке) |
| Дверь | `door:open`, `door:close`, `door:unlock`, `door:break` | смена `state` двери в карте проекции: закрыта → открыта, открыта → закрыта, заперта → закрыта (взлом), → выломана | `sceneActionAudioCues` в `DungeonMap.tsx` |
| Сундук, добыча | `chest:open`, `loot:take` | предмет-контейнер (`interaction.kind = container`) сменил состояние на `open` / `taken`; у контейнера добычи (`loot_containers`) убыли вещи или он исчез | там же |
| Падение, смерть | `death:fall` | реплика `death` (`hp_after = 0`, `HeroDied`) | тот же путь боевой реплики: профиля `death` нет — звучит запись `death:fall` |

Телепорт — реплика канала, а не перемещения, и шагов не даёт; прыжок через
несколько клеток внутри маршрута тоже не шаг; при сокращённом движении — один
шаг на финише. Шаг в нераскрытой клетке молчит. Двери, сундуки и добыча
звучат у всех игроков, потому что сигнал — смена общей проекции, а не своя
команда; панорамы у них нет (центр). Перемена при смене места или этажа, дверь,
впервые показанная туманом, и новый контейнер не звучат.

**Записи (с 2026-12-04).** 44 клипа в `public/assets/audio/actions/`, все из наборов
Kenney (CC0), скачанных со страниц `kenney.nl/assets/<набор>` 4 декабря 2026
с согласия владельца. Обработка FFmpeg: сведение в моно, 44,1 кГц, срез
начальной тишины (порог −55 дБ), пик приведён к −2 дБFS, OGG Vorbis `-q:a 5`.
`loudnorm` здесь не применяется: записи длятся 0,04–1,4 с, а интегральную
громкость EBU R128 на таком отрезке измерить нельзя; иерархию задают уровни
семейств выше. Синтеза и склейки нет — каждая запись соответствует одному
исходному файлу.

| Ключ | Вариантов | Набор Kenney и исходные файлы |
| --- | ---: | --- |
| `ui:click` | 3 | Interface Sounds, UI Audio: `click_001`, `click1`, `click3` |
| `ui:tab` | 2 | Interface Sounds: `select_001`, `select_007` |
| `ui:confirm` | 2 | Interface Sounds: `confirmation_001`, `confirmation_003` |
| `ui:deny` | 2 | Interface Sounds: `error_004`, `error_008` |
| `dice:roll` | 3 | Casino Audio: `die-throw-1`, `die-throw-2`, `die-throw-4` |
| `turn:start` | 1 | Interface Sounds: `bong_001` |
| `step` | 4 | RPG Audio: `footstep00`, `footstep01`, `footstep02`, `footstep03` |
| `step:earth` | 3 | RPG Audio: `footstep05`, `footstep06`, `footstep07` |
| `step:stone` | 4 | Impact Sounds: `footstep_concrete_000`, `footstep_concrete_001`, `footstep_concrete_002`, `footstep_concrete_003` |
| `step:wood` | 4 | Impact Sounds: `footstep_wood_000`, `footstep_wood_001`, `footstep_wood_002`, `footstep_wood_003` |
| `step:grass` | 4 | Impact Sounds: `footstep_grass_000`, `footstep_grass_001`, `footstep_grass_002`, `footstep_grass_003` |
| `door:open` | 2 | RPG Audio: `doorOpen_1`, `doorOpen_2` |
| `door:close` | 2 | RPG Audio: `doorClose_1`, `doorClose_2` |
| `door:unlock` | 1 | RPG Audio: `metalLatch` |
| `chest:open` | 2 | RPG Audio: `creak1`, `creak2` |
| `loot:take` | 3 | RPG Audio: `handleCoins`, `handleCoins2`, `handleSmallLeather` |
| `death:fall` | 2 | Impact Sounds: `impactSoft_heavy_000`, `impactSoft_heavy_003` |

Без своей записи остаются `step:sand`, `step:metal`, `step:ice`,
`step:rubble`, `step:mud`, `step:water` и `door:break`: в наборах нет
плеска и треска двери, они звучат запасным ключом семейства. Записи на слух
владельцем ещё не приняты.

## Свой звук заклинаний (с 2026-12-05)

Этап Д2/Г4 `docs/vision-plan.md`. Тот же движок и тот же манифест: нового
проигрывателя нет, добавлены записи, профили и таблица фаз
`src/spell-audio.ts`. Проверки — `test/spell-audio.test.mjs` и
`test/combat-audio.test.mjs`.

**Цепочка профилей.** Реплика заклинания ищет запись по порядку:
`spell-id:<заклинание>` → `spell:<семья>:<вид показа>` → `spell:<семья>`.
Свой профиль берётся, только если у заклинания есть образец
(`SPELL_AUDIO_SIGNATURES`) с тем же видом такта и реплика не переопределяет
семью (`visualFamily`); аура «Духовных стражей» в состоянии «погасла»
(`active: false`) звучит семьёй. Вид показа уточняет семью там, где снаряд или
площадь звучат иначе, чем касание (`spell:flame:burst`,
`spell:acid:projectile` …). Фаза из `silentPhases` обрывает поиск тишиной,
как и раньше; заклинание семьи `silence` другого вида такта по-прежнему
молчит. Без вида урона в реплике берётся вид урона каталога
(«Цветной шарик» без выбора звучит пламенем, как и выглядит).

**Фазы.** Образец задаёт шаги в долях движения эффекта
(`update(progress)` в `src/spell-showcase-3d.ts`). Это `start` (замах,
профиль `cast`), `launch` (выпуск или полёт), `contact` (удар, `impact`,
промах — `miss`, крит — `critical`), `complete` (остаток, −6 дБ). Замах и
выпуск звучат до следующего удара (не короче 120 мс), без удара — полным
хвостом 1,4 с; удар и остаток — 1,4 с. У площадей, которые исходят от
заклинателя (конус, волна), удар — это выход фронта из рук, поэтому он
записан фазой выпуска. Сторож «не раньше картинки» — тест, который водит
эффект по долям и проверяет, что удар не звучит раньше, чем первая частица
дошла до цели. Плашка лаборатории (`?combatLab=1`) показывает фазы своего звука.

В обычном темпе движение ускоряется к середине и плавно затухает.
`spellEffectTime` переводит кадр в момент запуска записи. В 3D учитывается
и жест мага в начале показа. Сбор силы слышен с первого кадра. У семейных
эффектов второй слой вступает ближе к раскрытию рук и гаснет к контакту.
При сжатии очереди доска и звук используют одну и ту же сокращённую длительность.

**Записи.** 96 новых клипов, 1,27 МБ: 60 — образцам (58 `sig-*` и две
`spell-darkness-*`, «Тьма» — единственное заклинание своей семьи), 23 — семьям,
13 — видам показа. Ничего не скачивалось и не синтезировалось: клипы собраны
склейкой и наложением записей с диска — прежнего пакета этого каталога и
наборов Kenney (CC0) из `tmp/asset-src/kenney-audio`, уже перечисленных в
таблице источников. Состав клипа — в поле `sourceIds` манифеста (у прежних
клипов — `sourceId`). Обработка FFmpeg: моно, 44,1 кГц, срез начальной тишины,
длина до 1,8 с с затуханием, OGG Vorbis `-q:a 5`. Громкость: усиление
`min(−2 дБFS − пик, −18 LUFS − I)` — к уровню прежнего пакета, но пик не выше
−2 дБFS; пик меряется `astats` (у `volumedetect` потолок 0 дБ), громкость —
`ebur128` с добивкой тишиной до 0,6 с. Перебор пика после Vorbis
перекодируется; итоговые пики новых клипов — не выше −0,5 дБFS. Сценарий
сборки в git не входит.

| Заклинание | Фазы (доля такта — момент картинки: клип) | Из чего собраны |
| --- | --- | --- |
| Молния (`lightning-bolt`, площадь) | замах 0 — заряд копится у руки: `spell-electric-cast`<br>удар 0.17 — разряд дошёл через линию до цели: `sig-lightning-bolt-impact`<br>остаток 0.74 — искры ползут по клеткам: `sig-lightning-bolt-sparks` | `spell-electric-cast` = прежняя запись пакета<br>`sig-lightning-bolt-impact` = `spell-electric-impact` + `spell-thunder-impact` + `spell-electric-launch`<br>`sig-lightning-bolt-sparks` = `spell-electric-launch` + Interface Sounds `glitch_001` + Interface Sounds `glitch_003` + Interface Sounds `glitch_004` + Interface Sounds `glitch_002` |
| Огненные ладони (`burning-hands`, площадь) | замах 0 — ладони вспыхивают: `spell-flame-cast`<br>выпуск 0.1 — веер пламени ревёт над конусом: `sig-burning-hands-roar`<br>остаток 0.76 — клетки тлеют: `sig-fire-smoulder` | `spell-flame-cast` = прежняя запись пакета<br>`sig-burning-hands-roar` = `spell-flame-launch` + `spell-flame-impact` + `spell-wind-cast`<br>`sig-fire-smoulder` = Casino Audio `card-shuffle` + `spell-flame-impact` |
| Конус холода (`cone-of-cold`, площадь) | замах 0 — вдох холода у рук: `sig-cone-of-cold-inhale`<br>выпуск 0.1 — морозный фронт выходит из рук: `sig-cone-of-cold-blast`<br>остаток 0.52 — ледяные шипы выросли за фронтом: `sig-ice-crackle` | `sig-cone-of-cold-inhale` = `spell-wind-cast` + `spell-frost-cast`<br>`sig-cone-of-cold-blast` = `spell-frost-launch` + `spell-wind-impact` + `spell-frost-impact`<br>`sig-ice-crackle` = Impact Sounds `footstep_snow_000` + Impact Sounds `footstep_snow_001` + Impact Sounds `footstep_snow_002` + Impact Sounds `impactGlass_light_000` + Impact Sounds `impactGlass_light_002` |
| Лечение ран (`cure-wounds`, на цель) | замах 0 — свет собирается в ладони: `spell-healing-cast`<br>удар 0.34 — свет раскрывается на цели: `sig-cure-wounds-bloom` | `spell-healing-cast` = прежняя запись пакета<br>`sig-cure-wounds-bloom` = `spell-healing-impact` + Interface Sounds `glass_004` + Interface Sounds `confirmation_002` |
| Волшебная стрела (`magic-missile`, снаряд) | замах 0 — стрелы кружат у руки: `sig-magic-missile-orbit`<br>выпуск 0.04 — первая стрела уходит: `sig-magic-missile-volley`<br>удар 0.46 — первая стрела бьёт, остальные следом: `sig-magic-missile-impact` | `sig-magic-missile-orbit` = `spell-force-cast` + Interface Sounds `maximize_001`<br>`sig-magic-missile-volley` = `attack-throw-launch`<br>`sig-magic-missile-impact` = `spell-force-impact` + Impact Sounds `impactPunch_medium_000` |
| Огненный снаряд (`fire-bolt`, снаряд) | замах 0 — сгусток разгорается у руки: `spell-flame-cast`<br>выпуск 0.05 — сгусток уходит по дуге: `spell-flame-launch`<br>удар 0.45 — пламя взбегает по цели: `sig-fire-bolt-impact`<br>остаток 0.55 — точка на полу тлеет: `sig-fire-smoulder` | `spell-flame-cast` = прежняя запись пакета<br>`spell-flame-launch` = прежняя запись пакета<br>`sig-fire-bolt-impact` = `spell-flame-impact` + Impact Sounds `impactPunch_heavy_000`<br>`sig-fire-smoulder` = Casino Audio `card-shuffle` + `spell-flame-impact` |
| Направляющий снаряд (`guiding-bolt`, снаряд) | замах 0 — свет собирается у руки: `spell-radiant-cast`<br>выпуск 0.06 — комета уходит по прямой: `sig-guiding-bolt-flight`<br>удар 0.32 — звезда удара на цели: `sig-guiding-bolt-impact`<br>остаток 0.36 — сияющая метка над целью: `sig-guiding-bolt-mark` | `spell-radiant-cast` = `spell-healing-cast` + Impact Sounds `impactBell_heavy_002`<br>`sig-guiding-bolt-flight` = Interface Sounds `maximize_004` + `spell-healing-cast` + `spell-force-cast`<br>`sig-guiding-bolt-impact` = Impact Sounds `impactBell_heavy_002` + `spell-force-impact` + `spell-healing-impact`<br>`sig-guiding-bolt-mark` = Interface Sounds `glass_004` + Interface Sounds `glass_001` |
| Палящий луч (`scorching-ray`, луч) | замах 0 — жар у руки: `spell-flame-cast`<br>выпуск 0.12 — росчерк вылетает: `sig-scorching-ray-shot`<br>удар 0.22 — вспышка на цели: `sig-scorching-ray-impact`<br>остаток 0.26 — подпалина тлеет: `sig-fire-smoulder` | `spell-flame-cast` = прежняя запись пакета<br>`sig-scorching-ray-shot` = `spell-flame-launch` + `attack-bow-launch`<br>`sig-scorching-ray-impact` = `spell-flame-impact` + Impact Sounds `impactGeneric_light_000`<br>`sig-fire-smoulder` = Casino Audio `card-shuffle` + `spell-flame-impact` |
| Мистический заряд (`eldritch-blast`, луч) | замах 0 — тьма собирается у руки: `sig-eldritch-blast-cast`<br>выпуск 0.08 — витой жгут уходит к цели: `sig-eldritch-blast-beam`<br>удар 0.34 — жгут бьёт, кольца отдачи: `sig-eldritch-blast-impact` | `sig-eldritch-blast-cast` = `spell-necrotic-cast` + `spell-force-cast`<br>`sig-eldritch-blast-beam` = `spell-force-cast` + `spell-electric-launch`<br>`sig-eldritch-blast-impact` = `spell-force-impact` + `spell-necrotic-impact` + Impact Sounds `impactPunch_heavy_001` |
| Священное пламя (`sacred-flame`, на цель) | замах 0 — свет собирается над целью: `spell-radiant-cast`<br>удар 0.12 — столб огня падает сверху: `sig-sacred-flame-impact`<br>остаток 0.36 — кольцо свечей у ног: `sig-fire-smoulder` | `spell-radiant-cast` = `spell-healing-cast` + Impact Sounds `impactBell_heavy_002`<br>`sig-sacred-flame-impact` = `spell-flame-launch` + Impact Sounds `impactBell_heavy_001` + `spell-flame-impact`<br>`sig-fire-smoulder` = Casino Audio `card-shuffle` + `spell-flame-impact` |
| Лечащее слово (`healing-word`, на цель) | замах 0 — слово у губ: `sig-healing-word-say`<br>выпуск 0.05 — кольца-волны летят к цели: `sig-healing-word-waves`<br>удар 0.5 — тёплая вспышка на цели: `spell-healing-impact` | `sig-healing-word-say` = Interface Sounds `confirmation_004` + `spell-healing-cast`<br>`sig-healing-word-waves` = Interface Sounds `maximize_003`<br>`spell-healing-impact` = прежняя запись пакета |
| Туманный шаг (`misty-step`, на цель) | замах 0 — фигура рассыпается туманом: `sig-misty-step-vanish`<br>удар 0.62 — туман собирается на месте прибытия: `sig-misty-step-arrive` | `sig-misty-step-vanish` = `spell-teleport-out` + `spell-wind-cast` + Interface Sounds `glass_005`<br>`sig-misty-step-arrive` = `spell-teleport-in` + `spell-wind-impact` + Interface Sounds `glass_006` |
| Божественное оружие (`spiritual-weapon`, на цель) | замах 0 — свет собирается в оружие: `sig-spiritual-weapon-form`<br>выпуск 0.42 — замах от заклинателя: `sig-spiritual-weapon-swing`<br>удар 0.52 — вспышка удара в конце замаха: `sig-spiritual-weapon-strike` | `sig-spiritual-weapon-form` = RPG Audio `drawKnife2` + `spell-summon-cast` + Interface Sounds `glass_004`<br>`sig-spiritual-weapon-swing` = `attack-sword-launch` + `spell-wind-impact`<br>`sig-spiritual-weapon-strike` = Impact Sounds `impactMetal_heavy_001` + Impact Sounds `impactBell_heavy_002` + `attack-blunt-impact` |
| Волна грома (`thunderwave`, площадь) | замах 0 — хлопок у рук: `sig-thunderwave-clap`<br>выпуск 0.08 — стенки воздуха катятся через куб: `sig-thunderwave-boom` | `sig-thunderwave-clap` = Impact Sounds `impactPunch_heavy_002` + Impact Sounds `impactWood_heavy_000` + `spell-thunder-cast`<br>`sig-thunderwave-boom` = `spell-thunder-impact` + `spell-wind-impact` + `spell-earth-impact` |
| Дребезги (`shatter`, площадь) | замах 0 — звонкая сфера сжимается: `sig-shatter-ring`<br>удар 0.36 — сфера лопается, осколки: `sig-shatter-burst`<br>остаток 0.5 — осколки ложатся на пол: `sig-shatter-shards` | `sig-shatter-ring` = Impact Sounds `impactBell_heavy_001` + Interface Sounds `glass_004`<br>`sig-shatter-burst` = Impact Sounds `impactGlass_heavy_000` + Impact Sounds `impactGlass_heavy_001` + `spell-thunder-impact`<br>`sig-shatter-shards` = Impact Sounds `impactGlass_light_000` + Impact Sounds `impactGlass_light_001` + Impact Sounds `impactGlass_light_002` + Impact Sounds `impactGlass_light_003` + Impact Sounds `impactGlass_light_004` |
| Небесный огонь (`flame-strike`, площадь) | замах 0 — венец света в небе: `sig-flame-strike-crown`<br>удар 0.26 — столб огня бьёт в землю: `sig-flame-strike-impact`<br>остаток 0.4 — столб горит и редеет: `sig-fire-smoulder` | `sig-flame-strike-crown` = `spell-healing-cast` + `spell-flame-cast`<br>`sig-flame-strike-impact` = `spell-flame-impact` + `spell-thunder-impact` + Impact Sounds `impactBell_heavy_001` + `spell-flame-launch`<br>`sig-fire-smoulder` = Casino Audio `card-shuffle` + `spell-flame-impact` |
| Град (`ice-storm`, площадь) | замах 0 — туча над областью: `sig-ice-storm-gather`<br>удар 0.15 — первые градины бьют в пол: `sig-ice-storm-hail`<br>остаток 0.5 — град тает на клетках: `sig-ice-crackle` | `sig-ice-storm-gather` = `spell-wind-cast` + `spell-frost-cast`<br>`sig-ice-storm-hail` = `spell-frost-impact` + Impact Sounds `impactGlass_light_002` + Impact Sounds `impactPlate_light_001` + Impact Sounds `impactGlass_light_004` + Impact Sounds `impactPlate_light_003` + Impact Sounds `impactGlass_light_001` + Impact Sounds `impactPlate_light_000` + Impact Sounds `impactGlass_light_003` + Impact Sounds `impactPlate_light_002` + Impact Sounds `impactGlass_light_000` + Impact Sounds `impactPlate_light_004`<br>`sig-ice-crackle` = Impact Sounds `footstep_snow_000` + Impact Sounds `footstep_snow_001` + Impact Sounds `footstep_snow_002` + Impact Sounds `impactGlass_light_000` + Impact Sounds `impactGlass_light_002` |
| Призыв молнии (`call-lightning`, площадь) | замах 0 — туча собирается: `sig-call-lightning-rumble`<br>удар 0.24 — первый удар молнии: `sig-call-lightning-strike`<br>остаток 0.58 — второй удар молнии: `sig-call-lightning-second` | `sig-call-lightning-rumble` = `spell-thunder-cast` + `spell-wind-cast`<br>`sig-call-lightning-strike` = `spell-electric-impact` + `spell-thunder-impact` + `spell-earth-impact`<br>`sig-call-lightning-second` = `spell-electric-impact` + `spell-thunder-impact` |
| Лунный луч (`moonbeam`, площадь) | замах 0 — луч спускается с неба: `sig-moonbeam-descend`<br>удар 0.28 — луч касается пола: `sig-moonbeam-touch` | `sig-moonbeam-descend` = Interface Sounds `glass_004` + `spell-healing-cast`<br>`sig-moonbeam-touch` = `spell-healing-impact` + Impact Sounds `impactBell_heavy_002` + Interface Sounds `glass_001` |
| Усыпление (`sleep`, площадь) | замах 0 — облачко пыльцы раскрывается: `sig-sleep-pollen`<br>удар 0.08 — волна сна расходится по области: `sig-sleep-wave` | `sig-sleep-pollen` = RPG Audio `cloth1` + `spell-psychic-cast`<br>`sig-sleep-wave` = `spell-wind-cast` + Interface Sounds `minimize_004` + `spell-psychic-impact` |
| Паутина (`web`, площадь) | замах 0 — щелчок паутины: `sig-web-snap`<br>удар 0.06 — нити выстреливают к краям: `sig-web-strands`<br>остаток 0.2 — нити сплетаются в сеть: `sig-web-stretch` | `sig-web-snap` = Interface Sounds `pluck_002` + RPG Audio `knifeSlice`<br>`sig-web-strands` = Interface Sounds `pluck_001` + Interface Sounds `pluck_002` + RPG Audio `cloth2`<br>`sig-web-stretch` = RPG Audio `creak3` + RPG Audio `cloth3` + Interface Sounds `pluck_001` |
| Опутывание (`entangle`, площадь) | замах 0 — земля оживает: `sig-entangle-stir`<br>удар 0.04 — побеги лезут из пола: `sig-entangle-grow`<br>остаток 0.3 — побеги стягивают цели: `sig-entangle-bind` | `sig-entangle-stir` = Impact Sounds `footstep_grass_000` + Impact Sounds `footstep_grass_001` + Impact Sounds `footstep_grass_002` + Impact Sounds `footstep_grass_003` + `spell-earth-cast`<br>`sig-entangle-grow` = RPG Audio `creak3` + RPG Audio `cloth4` + Impact Sounds `footstep_grass_004` + Impact Sounds `impactWood_light_000` + Impact Sounds `footstep_grass_001`<br>`sig-entangle-bind` = RPG Audio `creak3` + RPG Audio `clothBelt` + Impact Sounds `impactWood_light_002` |
| Огонь фей (`faerie-fire`, площадь) | замах 0 — искры взлетают: `sig-faerie-fire-sparks`<br>удар 0.34 — искры оседают на цели: `sig-faerie-fire-settle` | `sig-faerie-fire-sparks` = Interface Sounds `glass_002` + Interface Sounds `glass_003` + Interface Sounds `glass_005` + Interface Sounds `glass_006`<br>`sig-faerie-fire-settle` = Interface Sounds `glass_004` + `spell-healing-cast` + Interface Sounds `glass_001` |
| Тьма (`darkness`, площадь) | замах 0 — тьма проступает в точке: `spell-darkness-cast`<br>удар 0.1 — тьма растекается по сфере: `spell-darkness-impact` | `spell-darkness-cast` = `spell-necrotic-cast`<br>`spell-darkness-impact` = `spell-necrotic-impact` + `spell-wind-cast` |
| Тишина (`silence`, площадь) | замах 0 — капля падает в макушку: `sig-silence-drop`<br>удар 0.14 — капля коснулась, купол тишины раскрывается: `sig-silence-hush` | `sig-silence-drop` = Interface Sounds `drop_002` + Interface Sounds `drop_004`<br>`sig-silence-hush` = Impact Sounds `impactSoft_medium_000` + `spell-wind-impact` |
| Огненная стена (`wall-of-fire`, площадь) | замах 0 — искра у основания стены: `spell-flame-cast`<br>удар 0.06 — языки поднимаются вдоль линии: `sig-wall-of-fire-rise`<br>остаток 0.3 — стена гудит жаром: `sig-wall-of-fire-roar` | `spell-flame-cast` = прежняя запись пакета<br>`sig-wall-of-fire-rise` = `spell-flame-launch` + `spell-flame-impact`<br>`sig-wall-of-fire-roar` = `spell-flame-launch` + Casino Audio `card-shuffle` |
| Духовные стражи (`spirit-guardians`, аура) | замах 0 — стражи выходят спиралью из носителя: `sig-spirit-guardians-rise`<br>остаток 0.36 — стражи кружат на орбите: `sig-spirit-guardians-orbit` | `sig-spirit-guardians-rise` = `spell-healing-cast` + Interface Sounds `maximize_004` + `spell-wind-cast`<br>`sig-spirit-guardians-orbit` = `spell-wind-cast` + `spell-healing-cast` + Impact Sounds `impactBell_heavy_001` |

Профили семей и видов показа, которые получили свои записи (прежде 13 семей
звучали в точности записями другой семьи: `radiant`, `light`, `restoration` —
как `healing`; `darkness` — как `necrotic`; `illusion`, `divination`,
`enchantment`, `communication` — как `psychic`; `environment`, `flight` — как
`wind`; `mobility` — как `teleport`; `invisibility` — как `ward`;
`transmutation` — как `earth`; удар `poison` — запись `acid`):

| Профиль | Фаза: клип = исходники |
| --- | --- |
| `spell:radiant` | cast, launch: `spell-radiant-cast` = `spell-healing-cast` + Impact Sounds `impactBell_heavy_002`<br>impact: `spell-radiant-impact` = `spell-healing-impact` + Impact Sounds `impactBell_heavy_000` + `spell-force-impact` |
| `spell:light` | cast, launch: `spell-light-cast` = Interface Sounds `glass_004` + `spell-healing-cast`<br>impact: `spell-light-impact` = Interface Sounds `confirmation_002` + Interface Sounds `glass_001` |
| `spell:restoration` | cast, launch: `spell-restoration-cast` = Interface Sounds `glass_001` + `spell-healing-cast` |
| `spell:darkness` | cast, launch: `spell-darkness-cast` = `spell-necrotic-cast`<br>impact: `spell-darkness-impact` = `spell-necrotic-impact` + `spell-wind-cast` |
| `spell:illusion` | cast, launch: `spell-illusion-cast` = Interface Sounds `maximize_004` + Interface Sounds `glass_005` + `spell-psychic-cast`<br>impact: `spell-illusion-impact` = Interface Sounds `minimize_004` + Interface Sounds `glass_006` + `spell-psychic-impact` |
| `spell:divination` | cast, launch: `spell-divination-cast` = RPG Audio `bookFlip1` + Interface Sounds `glass_002` + `spell-psychic-cast`<br>impact: `spell-divination-impact` = Impact Sounds `impactBell_heavy_002` + Interface Sounds `glass_003` |
| `spell:enchantment` | cast, launch: `spell-enchantment-cast` = Interface Sounds `pluck_001` + Interface Sounds `pluck_002` + `spell-psychic-cast` |
| `spell:communication` | cast, launch: `spell-communication-cast` = RPG Audio `bookOpen` + Interface Sounds `scroll_002` + Interface Sounds `question_001`<br>impact: `spell-communication-impact` = Interface Sounds `question_002` + Interface Sounds `glass_003` |
| `spell:environment` | cast, launch: `spell-environment-cast` = Impact Sounds `footstep_grass_000` + Impact Sounds `footstep_grass_002` + Impact Sounds `footstep_grass_004` + `spell-wind-cast` |
| `spell:flight` | cast, launch: `spell-flight-cast` = RPG Audio `cloth1` + RPG Audio `cloth2` + `spell-wind-cast`<br>impact: `spell-flight-impact` = RPG Audio `cloth3` + `spell-wind-impact` |
| `spell:mobility` | cast, launch: `spell-mobility-cast` = RPG Audio `footstep00` + RPG Audio `footstep01` + RPG Audio `footstep02` + `attack-throw-launch`<br>impact: `spell-mobility-impact` = Impact Sounds `impactSoft_medium_001` + RPG Audio `footstep03` |
| `spell:invisibility` | cast, launch: `spell-invisibility-cast` = Interface Sounds `minimize_004` + `spell-teleport-out` + Interface Sounds `glass_006`<br>impact: `spell-invisibility-impact` = Interface Sounds `minimize_002` + Interface Sounds `glass_005` |
| `spell:transmutation` | cast, launch: `spell-transmutation-cast` = RPG Audio `metalPot2` + `spell-earth-cast` |
| `spell:control` | impact: `spell-control-impact` = RPG Audio `cloth2` + RPG Audio `creak3` + RPG Audio `metalClick` |
| `spell:utility` | cast: `spell-utility-cast` = RPG Audio `beltHandle1` + Interface Sounds `maximize_002` |
| `spell:poison` | impact: `spell-poison-impact` = `spell-acid-impact` + `spell-wind-impact` |
| `spell:flame:burst` | impact: `spell-flame-burst` = `spell-flame-impact` + `spell-thunder-impact` + Impact Sounds `impactPunch_heavy_003` |
| `spell:frost:burst` | impact: `spell-frost-burst` = `spell-frost-impact` + Impact Sounds `impactGlass_heavy_002` + `spell-wind-impact` |
| `spell:electric:burst` | impact: `spell-electric-burst` = `spell-electric-impact` + `spell-thunder-impact` |
| `spell:acid:burst` | impact: `spell-acid-burst` = `spell-acid-impact` + `spell-water-impact` |
| `spell:necrotic:burst` | impact: `spell-necrotic-burst` = `spell-necrotic-impact` + `spell-thunder-impact` |
| `spell:radiant:burst` | impact: `spell-radiant-burst` = `spell-healing-impact` + Impact Sounds `impactBell_heavy_001` + `spell-force-impact` |
| `spell:force:burst` | impact: `spell-force-burst` = `spell-force-impact` + Impact Sounds `impactPunch_heavy_004` + `spell-wind-impact` |
| `spell:acid:projectile` | launch: `spell-acid-launch` = `attack-throw-launch` + `spell-acid-cast` |
| `spell:necrotic:projectile` | launch: `spell-necrotic-launch` = `attack-throw-launch` + `spell-necrotic-cast` |
| `spell:radiant:projectile` | launch: `spell-radiant-launch` = `attack-throw-launch` + `spell-healing-cast` |
| `spell:force:projectile` | launch: `spell-force-launch` = `attack-throw-launch` + `spell-force-cast` |
| `spell:psychic:projectile` | launch: `spell-psychic-launch` = `attack-throw-launch` + `spell-psychic-cast` |
| `spell:poison:projectile` | launch: `spell-poison-launch` = `attack-throw-launch` + `spell-poison-cast` |

Каждая звучащая семья отличается от остальных парой «подготовка — удар»
(тест «семейства звучат различимо»). Записи на слух владельцем ещё не
приняты.

### Каких записей не хватает

Склейка из наборов Kenney и прежнего пакета закрывает фазы, но часть
материалов в них просто нет — их заменяют похожие по характеру записи. Для
замены нужны настоящие записи с открытой лицензией (обычно находятся на
freesound.org и opengameart.org с фильтром CC0; Sonniss GDC Bundle —
royalty-free, но не CC: только решением владельца):

| Что нужно | Для каких заклинаний | Чем заменено сейчас |
| --- | --- | --- |
| треск и гул живого огня, короткий «вдох» пламени | «Огненные ладони», «Огненный снаряд», «Палящий луч», «Стена огня», «Небесный огонь», остаток «Священного пламени» | прежние записи огня и приглушённая перетасовка карт (`card-shuffle`) как тление |
| близкий щелчок молнии и раскат грома | «Молния», «Призыв молнии», «Ведьмин снаряд», «Цепная молния» | электрический импульс пакета, сбои интерфейса (`glitch_*`) как искры |
| шипение кислоты | «Брызги кислоты», «Кислотная стрела Мелфа», «Едкий шар» | растворяющаяся слизь пакета и вода |
| шипение газа, ядовитое облако | «Зловонное облако», «Смертельное облако», «Ядовитые брызги» | слизь и ветер |
| хор, священный гул | «Духовные стражи», семья `radiant`, «Мантия крестоносца» | колокола Impact Sounds и прежний `healing` |
| треск льда, град по камню | «Град», «Конус холода», «Ледяная стена» | шаги по снегу и стекло Impact Sounds |
| шёпот | семьи `psychic`, `communication`, «Диссонирующий шёпот», «Послание» | прежний психический импульс, книги и вопросы интерфейса |
| скрип и треск лоз | «Опутывание», «Терновый кнут» | скрип дерева и ткань RPG Audio |
| липкие нити паутины | «Паутина» | щипки интерфейса (`pluck_*`) |
| капля в тишине, глухой хлопок давления | «Тишина» | стеклянный щелчок и затухающий шорох |

## Автоматическая проверка

Проверено 19 сентября 2026:

- 53/53 OGG проходят `ffprobe` decode probe;
- 53/53 имеют ненулевую длительность; диапазон — 167–5400 мс;
- суммарный размер — 803.7 KiB;
- `ffmpeg volumedetect` дал ненулевой `max_volume` для 53/53, диапазон
  пиков — примерно от -18.8 до 0 dB.

Проверено 5 декабря 2026, после своего звука заклинаний:

- 149/149 OGG декодируются FFmpeg без ошибок (`ffmpeg -v error -f null`);
- длительность 166–5400 мс, суммарный размер — 2,0 МиБ (2 088 697 байт);
- 96 новых клипов: пик по `astats` не выше −0,5 дБFS, громкость −29…−17,5
  LUFS (тихие — намеренно тихие остатки и шорохи, им громкость не
  поднималась выше пика −2 дБFS);
- у прежних клипов пакета пик по `astats` местами выше 0 дБFS
  (`attack-blunt-impact` около +1,7, `spell-thunder-impact` около +1,1 и
  ещё несколько) — `volumedetect` этого не показывает; записи не менялись.

Человеческое прослушивание в этой проверке не заявляется; результат основан на
декодировании, длительности и сигнал-метриках FFmpeg.
