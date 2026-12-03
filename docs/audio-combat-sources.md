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
| `kenney-impact-sounds-cc0` | [Kenney Impact Sounds](https://kenney.nl/assets/impact-sounds) | CC0 | Удар, безоружный бой, металлическое попадание |
| `kenney-rpg-audio-cc0` | [Kenney RPG Audio](https://kenney.nl/assets/rpg-audio) | CC0 | Тканевый rustle для сети |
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
получили код (раздел ниже), но не записи.

## Звуки действий (код с 2026-12-04, записей пока нет)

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

**Нужные записи.** Конвейер тот же: OGG моно 44,1 кГц, −18 LUFS, права в
`data/asset-rights.json`. Имена файлов наборов указаны как ожидаемые — сверить
при загрузке.

| Ключ | Вариантов | Какая запись подойдёт |
| --- | --- | --- |
| `ui:click` | 3 | короткий сухой щелчок, Kenney Interface Sounds (`click_*`, `select_*`) |
| `ui:tab` | 2 | мягкое перелистывание или щелчок другого тембра, Kenney Interface Sounds / RPG Audio (`bookFlip*`) |
| `ui:confirm` | 2 | короткое подтверждение, Kenney Interface Sounds (`confirmation_*`) |
| `ui:deny` | 2 | короткий отказ, Kenney Interface Sounds (`error_*`) |
| `dice:roll` | 3 | кость по столу, Kenney Casino Audio (бросок костей) |
| `turn:start` | 1 | заметный, но не громкий сигнал: металлический `metalLatch` или колокольчик, Kenney RPG Audio / Interface Sounds |
| `step` | 4 | общий шаг, Kenney RPG Audio (`footstep0*`) — запасной для всех материалов |
| `step:stone` | 4 | Kenney Impact Sounds (`footstep_concrete_*`) |
| `step:wood` | 4 | Kenney Impact Sounds (`footstep_wood_*`) |
| `step:grass` | 4 | Kenney Impact Sounds (`footstep_grass_*`) |
| `step:earth` | 3 | Kenney Impact Sounds (`footstep_carpet_*` как глухой грунт) или `footstep_snow_*` |
| `step:sand`, `step:metal`, `step:ice`, `step:rubble`, `step:mud` | 0–3 | необязательны: без записи звучат запасным (земля, камень, вода) |
| `step:water` | 3 | плеск шага; в наборах Kenney, вероятно, нет — запасной `step` |
| `door:open` | 2 | Kenney RPG Audio (`doorOpen_*`, `creak*`) |
| `door:close` | 2 | Kenney RPG Audio (`doorClose_*`) |
| `door:unlock` | 1 | щелчок замка, Kenney RPG Audio (`metalLatch`) |
| `door:break` | 1 | треск дерева, Kenney Impact Sounds (`impactPlank_*`); без записи — `door:open` |
| `chest:open` | 2 | скрип крышки, Kenney RPG Audio (`creak*`) |
| `loot:take` | 3 | монеты и ткань, Kenney RPG Audio (`handleCoins*`, `cloth*`, `dropLeather`) |
| `death:fall` | 2 | глухое падение тела, Kenney Impact Sounds (`impactSoft_heavy_*`) или RPG Audio (`dropLeather`) |

Когда записи появятся, тест «Ни один клип manifest не висит без профиля» в
`test/combat-audio.test.mjs` должен учитывать и раздел `actions`: клипы
действий иначе считаются висящими.

## Автоматическая проверка

Проверено 19 сентября 2026:

- 53/53 OGG проходят `ffprobe` decode probe;
- 53/53 имеют ненулевую длительность; диапазон — 167–5400 мс;
- суммарный размер — 803.7 KiB;
- `ffmpeg volumedetect` дал ненулевой `max_volume` для 53/53, диапазон
  пиков — примерно от -18.8 до 0 dB.

Человеческое прослушивание в этой проверке не заявляется; результат основан на
декодировании, длительности и сигнал-метриках FFmpeg.
