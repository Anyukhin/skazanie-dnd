# Боевые звуки — источники и проверка

Пакет содержит 53 короткие записи в `public/assets/audio/combat`. Это
записи и лицензированные исходники, а не синтезированные осцилляторы. Все
выходные файлы — OGG Vorbis, 44,1 кГц, mono; громкость приведена FFmpeg к
целевому уровню `I=-18 LUFS, TP=-1.5 dBTP, LRA=7`. Обрезка применялась только
к длинным петлям и атмосферным записям, чтобы боевые фазы не держали буфер
несколько секунд.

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
`version: 1`, 53 клипа с фактическими `durationMs`, URL и `sourceId`,
а также профили фаз `cast`, `launch`, `impact`, `miss`,
`critical`, `blocked`. Профили заклинаний покрывают sound families
`flame`, `frost`, `electric`, `thunder`, `acid`, `poison`,
`necrotic`, `radiant`, `force`, `psychic`, `healing`, `ward`,
`control`, `teleport`, `summon`, `earth`, `wind`, `water`,
`swarm`, `weapon`, а также fallback families. Атаки имеют профили
`slash`, `pierce`, `bludgeon`, `unarmed`, `bow`, `crossbow`,
`thrown`, `net`, `natural`, `dart`, `sling`, `firearm`, `wand`.
Для `silence` в manifest есть отдельный пустой профиль: это намеренная тишина
для заклинаний без звукового события, а не подмена тишины одиночным beep.

Один записанный клип может быть кандидатом для нескольких семейств, когда
материал совпадает (например, dissolving slime для кислоты и яда, chime для
radiant/healing). Это не один общий beep: фазы и материалы используют разные
исходники, а manifest сохраняет конкретную связь.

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

## Автоматическая проверка

Проверено 19 сентября 2026:

- 53/53 OGG проходят `ffprobe` decode probe;
- 53/53 имеют ненулевую длительность; диапазон — 167–5400 мс;
- суммарный размер — 803.7 KiB;
- `ffmpeg volumedetect` дал ненулевой `max_volume` для 53/53, диапазон
  пиков — примерно от -18.8 до 0 dB.

Человеческое прослушивание в этой проверке не заявляется; результат основан на
декодировании, длительности и сигнал-метриках FFmpeg.
