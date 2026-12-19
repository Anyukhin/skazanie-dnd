# Игровые правила и проверки по темам

## Действия отряда и окружение

Сценарии для игрока и ограничения собраны в [руководстве](world-actions.md).
Команда `pnpm test:contract` включает проверки лагеря, мультикласса,
осмотра, обмакивания оружия, кражи с тремя владельцами и взаимодействия
трёх стихий на учебной арене.

- Из `rust/` запустите `cargo test --release --locked -p sk-rules --test party_camp --test burning_surface --test terrain_marks --test world_vote --test guard_inquiry --test phb_field --test free_action_outcome --test observed_immunity`.
- Для развития героя проверьте `cargo test --release --locked -p sk-character --test multiclass -p sk-rules --test phb_advancement --test multiclass_magic -p sk-combat-content -p sk-projection --test multiclass_visibility`.
- Для клиента запустите `node --test test/stealth-sight.test.mjs test/multiclass-ui.test.mjs tools/open-world/world-effects.test.mjs`. При проверке на двух аккаунтах отдельно сравните осмотр одной цели до и после личного наблюдения, а также согласие на отдых и отзыв голоса.

## Лента, заклинания и вещи

- `node --test test/ribbon-glyphs.test.mjs test/ribbon-upcast.test.mjs test/ui-ribbon-items.test.mjs test/item-stats.test.mjs test/inventory-pouches.test.mjs` проверяет рисунки, усиление, расходники и разбор стопок.
- На тестовом сервере с `test-hooks` запустите `node eval/ribbon-play.mjs` и `node eval/ribbon-party.mjs`. Сверьте расход выбранной ячейки, настройку числа рядов и [подготовку вне боя](spellbook-preparation.md) у двух героев. Проверка свитков и прав владельца входит в `test/spell-scroll-api.test.mjs`.
- `node eval/marked-sale-browser.mjs` проверяет сундук, продажу, отмену и личный журнал. Мешочки — локальная сортировка. При удалении мешочка содержимое остаётся у героя.
- В `rust/` команда `cargo test --release --locked -p sk-rules --test active_repeat_2014 --test zones_wave_2014 --test summon_wave_2014 --test control_wave_2014` проверяет высоту цилиндров, повторные эффекты, преграды, призывов и управление. Границы видимости проверяет `cargo test --release --locked -p sk-projection --test viewer_projection`.
- `node --test tools/open-world/building-details.test.mjs tools/open-world/mittlayd-streets.test.mjs test/open-world-chest-sites.test.mjs` проверяет фасады, проходы и совпадение координат сундуков. `node tools/open-world/city-geometry.mjs` сверяет геометрию мира с сервером.

Для Митглайда запустите `node --test tools/open-world/mittlayd*.test.mjs`.
Соберите прогулку командой `node tools/open-world/build.mjs --mittlayd`,
затем запустите `node tools/open-world/serve.mjs --mittlayd` на свободном порту.
В адресе задайте `?view=mittlayd`, `?view=market-mitt`, `?view=mill`, `?view=inn-mitt` или `?view=river`.
Проверьте вход с площади, чтение доски с обеих сторон камеры, паузу и повтор помола.
На обоих берегах нажмите E. Проверьте ожидание, посадку, рейс, высадку и возврат.
У прилавков осмотрите товары и убедитесь, что они не закрывают проход.
В партии запустите HTTP-контракт `test/mittlayd-errand-api.test.mjs` с тестовым
Rust-сервером. Сверьте обе развилки и однократное получение пяти серебряных.
Проверьте `test/mittlayd-bread-api.test.mjs` и `test/mittlayd-ferry.test.mjs`.
После сборки клиента и Rust с тестовыми командами запустите
`node eval/open-world-mittlayd-party.mjs`. Два игрока должны разделить
работу, увидеть расчёт в журнале после обновления и независимо пересечь реку.
Для повторяемого замера в прогулке используйте `node eval/mittlayd-walk-profile.mjs after`.

Для режима друзей запустите `node --test test/friends-entry.test.mjs`, затем
с Rust test-hooks выполните `node --test test/friends-mode-api.test.mjs test/guest-invite-api.test.mjs test/table-of-five-api.test.mjs`.
Проверьте вход по личному ярлыку и в другом браузере по приглашению,
возврат после обновления и отказ гостю в административных действиях.

## Город, тактика и разговоры

Команды Cargo запускайте из `rust/`, остальные из корня. Для HTTP и браузера
нужны `SKAZANIE_RUST_SERVER_BIN` с test-hooks и `DND_DATA_DIR` с собранным клиентом.

- **Осмотр и отряд.** `node --test test/open-world-approach.test.mjs test/open-world-group-follow.test.mjs test/party-meeting.test.mjs test/party-coordination.test.mjs`, `cargo test --release --locked -p sk-server --lib streams::coordination`, `node eval/open-world-city-features.mjs`. Сверьте Alt, подписи людей и входов, подход отдельно от входа и разговора, отказ и повтор ответа, 120 секунд, отсутствие перемещения до команды, «Догнать» и возобновление следования.
- **Старые позиции и плен.** `cargo test --release --locked -p sk-rules --test world_walk --test world_captives`, `node --test tools/open-world/resident-patrol.test.mjs test/street-combat-api.test.mjs`, `node eval/open-world-captive.mjs --edge` и `node eval/open-world-captive.mjs --table --walk`. Проверьте выход у стены и прилавка без прохода сквозь мебель, отсутствие пленника у обоих игроков, возврат после освобождения, торговлю и 60 игровых минут после повторного нокаута.
- **Патруль в разговоре.** `node --test test/open-world-conversation-pause.test.mjs test/world-dialogue-api.test.mjs`. Сверьте остановку для двух игроков, отмену подхода, чужой запрос, продление на 75 секунд после подтверждённой реплики, закрытие и обрыв связи.
- **Лента и угроза.** `node --test test/combat-threat-alt.test.mjs test/combat-planning.test.mjs test/ambush.test.mjs test/ui-hotbar-keys.test.mjs test/pickup-choices.test.mjs`, `node eval/combat-choices.mjs` и `node eval/open-world-tactics.mjs`. Сверьте подписи вне боя, удержание Alt, потерю фокуса, туман, неизвестную скорость и досягаемость, C и Z с прицелом и в движении. Отдельно проверьте вручную стоимость прыжка в бою 2014, подбор через U и толчок через V.
- **Броски.** `cargo test --release --locked -p sk-rules --lib throw_weight`, `cargo test --release --locked -p sk-rules --test throw_creature --test throw_item`, `node --test test/throw-motion.test.mjs test/throw-creature-api.test.mjs`, `node eval/throw-actors-browser.mjs` и `node eval/throw-items-browser.mjs`. Через X проверьте предел массы, дальность, стену, согласие, отказ, отзыв и сопротивление. Сверьте расход действия, повтор и восстановление, одну вещь на земле и её подбор без раскрытия чужого инвентаря.
- **Тревога.** `cargo test --release --locked -p sk-rules --test bandit_camp wharf_alarm`, `cargo test --release --locked -p sk-turns --test semantics alarm::`, `node --test test/alarm-bell.test.mjs`, `node eval/alarm-encounter-browser.mjs`. На `salt-wharf` и в заказе соляного обоза выберите рынду по модели и по метке. Проверьте предупреждение, нижнюю кнопку, доступ с 1,5 м, преграду и звон со второго раунда. Подмога приходит один раз.
- **Разговор.** `node --test test/dialogue-advice.test.mjs test/dialogue-check.test.mjs test/dialogue-roll.test.mjs test/dialogue-evidence.test.mjs`, `cargo test --release --locked -p sk-projection --test viewer_projection social_explanation`, `cargo test --release --locked -p sk-story --lib only_known_sources_can_be_pinned_or_cited`, `node eval/dialogue-features-browser.mjs`. Сравните общие реплики и отзыв совета, прогноз до ответа, расчёт в истории и ссылку на известное свидетельство. У второго игрока не должно быть чужого расчёта и частной улики.
- **Продажа.** `node --test test/sale-marks.test.mjs test/stormberg-trade-api.test.mjs`, `node eval/marked-sale-browser.mjs`. Сверьте прирост стопки из сундука, личные метки, изменение количества, цены и списание только при подтверждении.

## Открытый мир и торговля

Для сценариев с сундуком, отрядом и заклинанием выполните `pnpm build` и укажите
`SKAZANIE_RUST_SERVER_BIN` по [инструкции для test-hooks](../rust/AGENTS.md) §4.
Если задана `DND_DATA_DIR`, проверьте, что она указывает на корень этой сборки.
Команды Node запускайте из корня проекта, Cargo — из `rust/`.

- **Общий сундук.** Выполните `cargo test --release --locked -p sk-rules --test world_chests`, `node --test test/open-world-chest-sites.test.mjs` и `node --test test/world-chests-api.test.mjs`. Сверьте подход к сундукам, отказ с другого этажа, из боя и за чужого героя. Вдали содержимое и идентификаторы вещей скрыты в комнате и открытом потоке SSE. Повтор и перезапуск не должны возвращать добычу.
- Запустите `node eval/open-world-chest.mjs`, затем `node eval/open-world-chest.mjs --double`. Два игрока открывают сундук клавишей E. Первый забирает часть стопки, второй видит остаток и забирает всё. В варианте `--double` двойной щелчок по названию переносит одну вещь одной командой и сохраняет выбор в другой стопке.
- **Отряд.** Выполните `node --test test/open-world-group-follow.test.mjs` и `node eval/open-world-party-ribbon.mjs`. Проверьте следование по G и остановку при повторном нажатии, команды только за своего героя, личные вещи на вкладках отряда, масштаб мини-карты и привал. Вручную откройте отряд клавишей Tab и вернитесь повторным нажатием, когда фокус вне элементов управления.
- **Сигнал отряду.** Запустите `node --test test/party-ping-api.test.mjs`. На прогулке и тактической карте поставьте метку сочетанием Alt + ПКМ. Сверьте доставку через SSE ближайшему напарнику, отсутствие метки мира у дальнего игрока и неизменность версии комнаты и журнала.
- **Панель действий.** Выполните `node --test test/ui-hotbar-keys.test.mjs test/hud-tip.test.mjs test/combat-floating-result.test.mjs`. На русской раскладке проверьте оба ряда клавиш `1234567890-=` с Shift и без него. На прогулке сверьте I (вещи), J (задачи), K (заклинания), L (реакции), Shift + Пробел (пошаговый режим). Сверните и разверните ленту, сравните её вид в бою и на прогулке. При вводе текста действия не должны срабатывать.
- **Заклинание вне боя.** Выполните `cargo test --release --locked -p sk-projection --test world_spell`, `node --test test/field-casting.test.mjs test/field-effects.test.mjs` и `node --test test/world-spell-api.test.mjs`. Проверьте видимость заклинателя и обеих точек в комнате и событиях, отказ союзника без расхода ячейки, однократный урон после согласия, повтор и перезапуск.
- **Нападение на улице.** Из `rust/` выполните `cargo test --release --locked -p sk-rules --test world_weapon --test world_cast --test world_bystanders --test world_vote --test world_scorches`. Проверьте дальность до броска, расход стрелы при промахе, безоружный удар, инициативу и отход. Для второго взрыва сверьте новое голосование при угрозе прохожим, урон и след по реальным координатам и этажу. Отказ и смена целей не должны расходовать ресурсы.
- Патруль и свидетелей проверяют `cargo test --release --locked -p sk-rules --lib residents::patrol` и `cargo test --release --locked -p sk-rules --lib world_impact`. Из корня выполните `node --test test/open-world-party.test.mjs tools/open-world/street-reactions.test.mjs tools/open-world/street-camera.test.mjs tools/open-world/resident-patrol.test.mjs`. С сервером test-hooks запустите `node --test test/street-combat-api.test.mjs`. Сверьте повтор, перезапуск и недоступность подробностей для дальнего наблюдателя в комнате, потоке и истории после отхода.
- С собранной игрой, `DND_DATA_DIR` и `SKAZANIE_RUST_SERVER_BIN` запустите `node eval/open-world-free-cast.mjs` по очереди с флагами `--street` (взрыв), `--weapon` (Ctrl + ЛКМ), `--decline` (отказ) и `--aftermath` (пошаговая прогулка без противников). Сверьте сохранение сцены и очередь на ленте.
- Запустите `node eval/open-world-free-cast.mjs`. Сценарий проверяет отмену прицеливания без запроса, звука и расхода ячейки, затем выстрел «Огненным шаром» в свободную точку. Оба игрока видят один взрыв и слышат звук, у заклинателя потрачена одна ячейка, бой не начинается.

- Пошаговое движение, возврат из боя и метры проверяются через `cargo test --release --locked -p sk-rules --test world_walk --test bandit_camp --test city_jobs` из rust/, `node --test test/world-combat-measures.test.mjs test/open-world-party.test.mjs tools/open-world/camp-battle.test.mjs`, а с тестовым сервером через `node --test test/world-travel-api.test.mjs` и `node eval/open-world-manual-turn.mjs`. Проверить выбор точки внутри старой клетки, цену десяти коротких шагов, отставшего союзника, границу отхода, повтор и перезапуск с двумя игроками.
- [План приёмки 13 локаций и переноса механик в генератор](astohan-location-plan.md).

- Для городских занятий и внешности запустите `node --test tools/open-world/resident-activities.test.mjs test/stormberg-wardrobe.test.mjs test/resident-meeting.test.mjs`, затем `node tools/open-world/check-schedule.mjs`.
- Архитектуру, погоду, гавань и склад проверяют `node --test tools/open-world/building-details.test.mjs tools/open-world/weather.test.mjs tools/open-world/harbor-props/dock-life.test.mjs tools/open-world/cellar.test.mjs`. В собранной прогулке 18945 выполните `node tools/open-world/cellar-check.mjs` и `node eval/stormberg-seven.mjs forge docks wharf rain storm`. Для сравнения фасадов с сохранённой сборкой на 18957 запустите `node eval/open-world-facades.mjs`.
- Для «Изменения памяти» проверьте `cargo test --release --locked -p sk-rules --test modify_memory_2014` и `cargo test --release --locked -p sk-projection --test modify_memory` из `rust/` и `node --test test/modify-memory-api.test.mjs` с сервером test-hooks. Проверьте два круга, прерывание описания, частный разговор с жителем, идемпотентность и восстановление подлинной памяти.
- Для молвы используйте `node --test test/world-dialogue-api.test.mjs test/stormberg-errands-api.test.mjs` и `node eval/open-world-rumors.mjs` с сервером test-hooks и собранным клиентом. Два игрока у одного NPC должны получить ответы по собственной репутации, а вопрос кнопкой и текстом — одинаковый ответ.

- Для города запустите `node tools/open-world/check-schedule.mjs`, `node --test tools/open-world/city-interactions.test.mjs tools/open-world/city-model-audit.test.mjs tools/open-world/atmosphere.test.mjs`. С тестовым сервером проверьте `node --test test/stormberg-hours-api.test.mjs test/stormberg-fountain-api.test.mjs` и `node eval/open-world-water.mjs`. Проверьте два героя у фонтана, отказ при отсутствии тары, доступность лавок и диалогов в часы смен.
- На образце 18945 выполните `node eval/open-world-seating.mjs`. Убедитесь, что при посадке камера обходит фонтан, а герой встаёт на прежнем месте. Для парных кадров `eval/open-world-life.mjs` и `eval/open-world-rays.mjs` принимают `before` для локального снимка 18957 и `after` для 18945. Реестр моделей и листы создаёт `node tools/open-world/city-model-audit.mjs`.

- Время суток проверяет `node --test tools/open-world/daylight.test.mjs`. При запущенном образце на 18945 выполните `node eval/open-world-sunset.mjs cycle`. У ратуши должны меняться свет на камне, небо, окна и факелы. Пятое нажатие T возвращает автоматический режим. В сборке сайта с тестовым сервером проверьте `node eval/open-world-keep.mjs --night`. В 22 часа оба игрока должны видеть ночь, а локальная смена света не сдвигает серверное время.
- До изменения сборки выполните `node eval/open-world-sunset.mjs before`. После него по очереди запустите тот же сценарий с `day` и `night`. Не запускайте другие графические тесты и сборки во время замера. Сравните оба прохода по среднему FPS, p95 интервала кадров, максимуму и количеству интервалов дольше 50 мс. Снимки делаются отдельно от движения. Для старых позиций на перестроенной площади проверьте `old_square_positions_can_exit_only_their_own_relocated_obstacle` в наборе Rust `world_walk`.

- После изменения крепости, порта или жителей выполните `node tools/open-world/resident-catalog.mjs`, `node --test tools/open-world/citadel.test.mjs tools/open-world/harbor-props/harbor.test.mjs test/open-world-party.test.mjs`. На 18945 выполните `node eval/open-world-city-video.mjs` для проверки прыжка, подписей, настилов и склада. С сервером test-hooks и собранным сайтом выполните `node --test test/stormberg-errands-api.test.mjs test/world-travel-api.test.mjs`, затем `node eval/open-world-keep.mjs` и `node eval/open-world-errands.mjs`. Допуск одного героя не должен открывать штаб второму.

- Для северной рощи запустите `node --test tools/open-world/northern-lod.test.mjs test/world-graphics-range.test.mjs`, затем `node eval/open-world-scenery.mjs` на образце 18945. Проверьте рассвет, закат и границу леса у южных ворот. Тонкие ветви не должны превращаться в сплошную стену, а трава на склоне висеть в воздухе. В образце `/?view=meadow&time=day` пройдите через высокую траву, остановитесь, поверните камеру. Проверьте короткую примятую полосу и восстановление травы. Параметр `view` доступен только в отдельном просмотре. Для сравнения дальности стеблей без записи экрана запустите `node eval/open-world-meadow.mjs after fps 24 64` на 18945. Команда `node eval/open-world-grass-range.mjs` проверяет независимые настройки травы и деревьев, сохранение после перезагрузки и сброс.
- После изменений зелени выполните `node tools/open-world/check-trees.mjs`, `node tools/open-world/check-guide.mjs` и `node tools/open-world/city-geometry.mjs`. Сверьте проходы у жителей, деревья за восточной башней и переходы между уровнями детализации при перемещении камеры. Для сравнения запустите `node eval/open-world-trees.mjs before` на образце 18945 до новой сборки и `node eval/open-world-trees.mjs after` после. Проверяйте оба берега, поворот над гаванью, вид с площади и землю вблизи.

- На 18945 выполните `node eval/open-world-port.mjs` для двух молов, моряков и маршрута F, затем `node eval/open-world-ao.mjs` для парных кадров с затенением и без. Не запускайте несколько графических замеров одновременно.
- Для суда и тюрьмы выполните `cargo test --release --locked -p sk-rules --lib city_justice` из `rust/`. С тестовым бинарём из корня выполните `node --test test/guard-justice-api.test.mjs test/guard-inquiry-api.test.mjs test/crown-trial-api.test.mjs` и `node eval/open-world-justice.mjs`. Сверьте место заключённого после перезагрузки, доступ к объяснению, побегу, освобождению и независимому ходу второго героя.

- Для Штормберга выполните `node tools/open-world/check-guide.mjs` (подсказки о дорогах и 12 путей с площади). На образце 18945 выполните `node eval/open-world-graphics.mjs` для смены графики и сброса. Для сравнения версий запустите `node eval/open-world-visual.mjs before` и `node eval/open-world-performance.mjs before` до изменения сборки, затем повторите обе команды с `after`. Для сравнимых замеров оставьте один активный прогон.
- Диктовка в общей форме возможна только при настроенном локальном распознавании и разрешении браузера. Проверьте `cargo test --release --locked -p sk-server --lib speech_documents_require_configured_recognition` из `rust/`. Доступ для посторонних документов остаётся закрытым.

- `node tools/open-world/resident-catalog.mjs` сверяет жителей, их имена, место и маршрут с клиентской сценой. `node --test test/dialogue-emotion.test.mjs` проверяет выражения лица и их сброс. С тестовым сервером выполните `node --test test/world-dialogue-api.test.mjs` для прав доступа, близости, недоступного провайдера и контекста разговора.
- В браузерном сценарии проверьте длинный ответ Ареса, историю, дружелюбную и сердитую реакции алхимика. Сравните котировки списка и сетки, переключите вид при непустых корзинах, наведите мышь и откройте действия прикосновением. Необходимы одно и то же предложение, количество и цены.

- Для заказов у ратуши выполните из `rust/` команду `cargo test --release --locked -p sk-rules --test city_jobs --test bandit_camp`. Из корня с сервером `test-hooks` запустите `node --test test/city-jobs-api.test.mjs`. Сверьте четыре предложения первого уровня, ограничение по уровню, путь до улик, доступ второго героя, возврат из лагеря, доказательство в журнале отряда и единственную выплату у портового писаря после перезапуска и полного replay.
- Из корня выполните `node tools/open-world/check.mjs` и `node tools/open-world/city-geometry.mjs`. Они проверяют доступность 47 входов города, дороги, двери, соответствие серверной геометрии рельефу и координатам прилавков.
- В `rust/` выполните `cargo test --release --locked -p sk-rules --test world_walk --test world_travel --test stormberg_trade --test barter`. Проверьте блокировки, цену пути, видимость, повтор перехода и атомарность обеих корзин.
- С сервером `test-hooks` по [инструкции](../rust/AGENTS.md) выполните `node --test test/campaign-dialogues-api.test.mjs test/world-travel-api.test.mjs test/stormberg-trade-api.test.mjs test/barter-api.test.mjs`. Проверьте отъезд после аудиенции, попытку уйти раньше, запрет чужой покупки, отказ издалека, баланс, выдачу, перезапуск, повтор и конфликт при подмене заказа.
- В браузере после `pnpm build` запустите `node eval/open-world-browser.mjs --departure` с тем же серверным бинарём. Для проверок без сервера выполните `node --test test/open-world-party.test.mjs test/merchant-session-ui.test.mjs test/open-world-barter.test.mjs`.

Справочник к [правилам работы](../AGENTS.md) §§4–6. Выбери разделы, которые
затрагивает изменение. Для новой ветки поведения добавь свой пример, даже
если соседние сценарии уже проходят. Для контента и интерфейса сверь
[критерии приёмки](content-acceptance.md) и отметь, где выполнен каждый
сценарий — в партии или в автономном инструменте.

- Пути `sk-…/tests/*.rs` указаны от `rust/crates/`. Например, для проверки
  доступа из `rust/` запусти `cargo test --release --locked -p sk-tactics --test security`.
- В колонке HTTP указаны имена из [списка контрактов](../test/contract-rust.list).
  После [сборки с test-hooks](../rust/AGENTS.md) §4 запусти из корня, например,
  `node --test test/viewer-projection-api.test.mjs`. Примеры — в [наборе тестов](testing.md).
- Сценарий, который проверяет только JS-библиотеку, не подтверждает поведение
  Rust. Модульные JS-тесты ниже записаны полным путём `test/*.test.mjs`.

## Правила, броски и вещи

Для меню и журнала выполните `node --test test/entry-route.test.mjs test/journal-workspace.test.mjs`.
Проверьте обычный вход и возврат по ссылке комнаты, разделение личных записей по читателю,
кампании и герою, сохранение правок при запоздалом подтверждении отправки и поиск по летописи.

Запустите `node --test test/inventory-fitting.test.mjs test/item-images.test.mjs test/dice-renderer.test.mjs`.
Примерка двуручного оружия и оружия второй руки меняет только вид героя.
Сверьте выбор рисунка в инвентаре и лавке, сохранение авторской картинки,
ориентацию граней после остановки и результат 100 для пары `00 + 0`.

| Что должно сохраниться | Rust и модульные тесты | HTTP |
| --- | --- | --- |
| Владелец выбирает редакцию до первого игрового события. После начала игры она закреплена | `sk-ruleset/tests/campaign_ruleset.rs` | `ruleset-selection-api` |
| Мастер героя в обеих редакциях. Убедись, что видны все классы, навык можно снять при полном лимите, а рисунок и цена предмета относятся к выбранному варианту | `test/character-creation-draft.test.mjs`, `test/hero-creation-art.test.mjs`, `test/hero-equipment-picker.test.mjs` | `character-creation-api`, `world-template-api` |
| Сверь расу, прибавки, рост и сроки развития в обеих редакциях. Для 4к6 проверь четыре грани, отброшенный минимум и итог после возврата | `sk-ruleset/tests/character_creation_catalog.rs`, `test/hero-ability-rolls.test.mjs`, `test/character-catalog-policy.test.mjs` | `character-creation-api` |
| Воин 2014 на уровнях 4–12. Сверь лимит атак до и после «Всплеска действий», «Второе дыхание», толчок от центра фигуры до стены или края карты, модификаторы атак по лежащему, ползание, цену подъёма и повтор без снимка | `sk-rules/tests/fighter_turn_2014.rs` | [fighter-turn-2014-api](../test/fighter-turn-2014-api.test.mjs) |
| В 2014 замени первый или второй удар захватом либо толчком. Проверь кнопку, фразу, отказ при неясной цели, «Ускорение», старый replay и редакцию 2024 | `test/ui-hud-actions.test.mjs` | [attack-replacement-2014-api](../test/attack-replacement-2014-api.test.mjs) |
| Сверь подсветку предметов по Alt с туманом. Опрокинь предмет, проверь поджог с огнём и без него, расход действия и повтор без нового броска | `test/board3d-swings.test.mjs`, `sk-combat-content/tests/scene_hazards.rs` | [scene-object-hazards-api](../test/scene-object-hazards-api.test.mjs) |
| [Базовый каталог 2014](core-catalog-2014.md) закрепляется при новом старте Асстохана. Проверь смену комнаты и аккаунта, доступ класса, старые сохранения и редакцию 2024 | `test/character-catalog-policy.test.mjs`, `test/character-catalog-request.test.mjs`, `test/character-creation-draft.test.mjs` | `core-catalog-policy-api`, `random-hero-start-level-api` |
| Все 114 веток редакции 2014. Сверь вехи развития, выбранный стиль, выдачи домена без повторной оплаты местом подготовки и доступность заклинаний своего покровителя. При смене подкласса исключи чужие заклинания | `test/subclass-levels-2014.test.mjs`, `test/character-creation-class-options.test.mjs`, `test/character-catalog-policy.test.mjs` | `core-catalog-policy-api`, `random-hero-start-level-api` |
| Для нового героя проверь владения и языки от расы, класса и предыстории, допустимые виды врагов следопыта, состав стартового набора и скорость в броне. Повтори старый импорт без дополнительных предметов и даров задним числом | `sk-ruleset/tests/character_creation_catalog.rs`, `sk-ruleset/tests/character_creation_class_options.rs`, `sk-chargen/tests/starter_kit.rs`, `sk-chargen/tests/character_creation_wealth.rs`, `sk-character/tests/character_lifecycle.rs` | `character-creation-api` |
| После перезапуска оба игрока сохраняют ход и выбор реакции без таймера. Проверь ручное завершение и отказ, в том числе при незаконченном повышении уровня, быстрые реакции, запрет ответа за другого и пропуск свободного места | `sk-turns/tests/semantics.rs`, `sk-server/tests/c17_golden.rs` (прежний режим) | `authoritative-combat-api`, `pending-attack-idempotency-api`, `reaction-preferences-api` |
| Серия шагов не вытесняет диалог и итог боя. Открой «Вся лента», прокрути шаги и броски, проверь фильтры и личную сводку паладина у двух игроков | `test/ui-desktop-chronicle.test.mjs` | `combat-sense-ready-api` |
| Измени ширину колонок и высоту нижней панели. После изменения числа рядов проверь доступность действий и независимую прокрутку хроники | `test/ui-hud-table.test.mjs`, `test/ui-desktop-chronicle.test.mjs` | — |
| Повтор атаки с тем же ключом до и после реакции возвращает исходный ответ. Смена цели или источника заявки даёт конфликт. Повтор после перезапуска не расходует ресурсы заново | `sk-server/tests/command_guard.rs` | `pending-attack-idempotency-api` |
| Новый герой требует выборов первого уровня, для 2014 — `phbCreation`. Импортом нельзя перезаписать готового героя | `sk-character/tests/character_lifecycle.rs`, `sk-heroes/tests/character_creation_phb.rs` | `heroes-api` |
| В 2014 сверь перечень и уровень выбора для каждого из 12 классов с [DnD.su, 5e14](https://www.dnd.su/class/). Проверь запись всех допустимых веток, отказ при раннем выборе и подстановке чужой ветки. Отдельно проверяй доступные умения. В 2024 выбери специализацию на третьем уровне. После перезапуска сверь лист и отсутствие механики одноимённого подкласса 2014 | `sk-character/tests/character_lifecycle.rs`, `sk-combat-content/tests/character_build.rs`, `sk-rules/tests/combat_r3.rs`, `test/character-creation-class-options.test.mjs` | `core-catalog-policy-api` |
| В мастере открой будущий уровень и вернись без потери черновика. У минотавра и кентавра сверь портрет, броню и шаг. Старая локальная замена модели героя действует только в лаборатории, превращение на карте имеет приоритет | `test/hero-species.test.mjs`, `test/board3d-ui.test.mjs`, `test/inventory-doll-ui-contract.test.mjs` | `hero-appearance-api` |
| Внешность героя необязательна. Рост ограничен выбранным видом, остальные параметры берутся из каталога. Сверь фигурки двух игроков после смены брони, повышения уровня и перезапуска, а также повтор старого импорта без внешности | `sk-chargen/src/hero_appearance.rs`, `sk-character/tests/character_lifecycle.rs`, `sk-projection/tests/viewer_projection.rs` | `hero-appearance-api` |
| Медальон, карточки отряда и инициатива используют один снимок облика. Проверь смену героя, отсутствие WebGL, приоритет своей картинки и прежний спрайт | `test/game-hero-portrait.test.mjs`, `test/game-session-state.test.mjs` | — |
| В `GET /api/campaigns?view=picker` видны только свои места в каждой партии. Проверь пустое место, повышение уровня, загруженный портрет, администратора без места и завершённую сессию | `sk-server/src/routes/campaigns.rs` | `hero-appearance-api`, `custom-images-api` |
| Для каждого вида и подрасы в обеих редакциях есть три готовых облика. Проверь границы роста, недопустимые поля и восстановление черновика после смены подрасы | `test/hero-appearance-ui.test.mjs`, `test/character-creation-draft.test.mjs` | — |
| Сверь снимки причёсок и бород с портретом героя после смены цвета волос. Для снимков используется одна сцена, которая освобождается при выходе из шага. Без WebGL все варианты доступны по имени | `test/style-preview.test.mjs`, `test/hero-appearance-ui.test.mjs` | — |
| На трёх базовых моделях GLB в мастере и на доске рост учитывается один раз. Сверь форму лица, цвета, нормали, шлем, смену поз и освобождение ресурсов. Фигурки NPC и модели, выбранные вручную, должны сохранить прежний вид | `test/hero-appearance-model.test.mjs` | — |
| Рост до 12-го уровня по PHB 2014 сохраняет ранения и потраченные заряды. Проверь заклинания Мистического рыцаря и Мистического ловкача, воспроизведение старых выборов и отдельные правила SRD 5.2.1 | `sk-rules/tests/phb_advancement.rs`, `sk-rules/tests/r6.rs` | `astohan-pilot-progression-api`, `random-hero-start-level-api` |
| Божественное чувство видно только паладину. Готовность задаёт одно условие, заготовка заклинания списывает ячейку один раз. Проверь срок действия, концентрацию и реакцию | `sk-rules` модуль `combat::divine_sense`, [проверки PHB 2014](combat-sense-ready-2014.md) | `combat-sense-ready-api` |
| В «Подготовке» 2014 выбери условие, оружие или заклинание и круг ячейки. Сверь условие в летописи с выбором | `test/ready-action-ui.test.mjs`, `sk-narration` наборы `combat_narration_behaviour` и `combat_narration_fixtures` | `combat-sense-ready-api` |
| Дополнительный урон паладина с 11-го уровня и варвара с 9-го проверяй на обычном попадании, критическом ударе и на расстоянии. Редакция 2024 сохраняет свои правила | `sk-rules` модуль `resolve::attack` | `combat-class-damage-2014` |
| `MechanicsSupport` допускает к исполнению только `verified` и `partial`. Сохраняй причины отказа | `sk-rules/tests/executable.rs` | — |
| Ярость 2014 истекает через минуту, в том числе при отдыхе между боями. Старый журнал воспроизводится без изменений | `sk-rules/tests/world_time.rs` | `astohan-pilot-progression-api` |
| Старые окна реакции на «Высшее восстановление» и «Призыв залпа» завершаются один раз. Проверь отказ, повтор, чужой ответ и запрет новой заявки с теми же параметрами | `sk-tactics/tests/t2.rs`, `legacy_spell_reactions_finish_once_without_admitting_the_same_fresh_cast` | — |
| Легендарное действие возможно после чужого хода. Цель и каждого участника в области проверяй на перекрытие стены с учётом размера фигур | `sk-turns/tests/semantics.rs`, `sk-turns/tests/n1.rs` | — |
| Чууль 2014 после двух ударов выбирает для щупалец только собственную захваченную цель. Проверь лимит клешней, иммунитеты, повторный спасбросок, освобождение, доступ двух игроков, скрытые СЛ и повтор после перезапуска | `sk-combat-content/tests/combat_lab_monsters.rs`, `sk-turns/tests/semantics.rs` (`chuul_`) | `chuul-combat-api` |
| Тактика стаи требует дееспособного союзника в пяти футах от цели. Сверь прогноз и исход броска, восемь профилей скимитара, две дистанции и число атак трёх разбойников SRD | `sk-turns/tests/semantics.rs` (`pack_tactics_`, `scimitars_`, `srd_raiders_`), `test/bestiary-catalog.test.mjs` | — |
| Кости бросает сервер. Бросок применяется один раз к своей проверке. После сорванного коммита резерв освобождается | `sk-dice`, `sk-infra/tests/roll_registry.rs`, `sk-rules/tests/dice_pause.rs` | `roll-binding`, `roll-reservation-api` |
| Оставшиеся вещи погибшего NPC переходят в контейнер в том же коммите. `LootContainer` переносит весь выбранный набор или ничего. Два игрока не получают один предмет дважды | `sk-director/tests/loot_containers.rs`, `sk-director/tests/loot_containers_rules.rs` | `loot-containers-api` |
| Витрина открывается из разговора рядом с торговцем. Проверь путь, дверь и смену героя. Сервер проверяет владельца, цены и остатки. После потери ответа повтор с прежними ключом и версией цен не списывает монеты дважды и не дублирует запись в летописи | `test/merchant-conversation.test.mjs`, `test/player-experience-ui.test.mjs`, `test/merchant-session-ui.test.mjs` | `merchant-api`, `merchant-lifecycle-api` |

**Жизнь вещи.** `sk-items` хранит тип в `item_catalog`, `sk-economy` ведёт
конкретную вещь и её историю в `item_instances`. Контейнером тела занимается
`sk-director` (`loot_containers`). Награда за встречу проходит отдельно через
`loot_tables` и `sk-character` (`encounter_rewards`).

## Журнал, HTTP и восстановление

| Что должно сохраниться | Rust | HTTP |
| --- | --- | --- |
| Повтор событий даёт то же состояние. Проверяй и восстановление после остановки процесса | `sk-store/tests/event_store.rs`, `sk-rules/tests/replay_corpus.rs`, `sk-server/tests/storage_audit.rs` | `soak-crash-recovery-api` |
| Потеря хвоста журнала или невозможность восстановить версию без начального снимка даёт `CAMPAIGN_RECOVERY_REQUIRED`. Исправный поздний снимок может сохранить доступ к текущей версии. Соседние кампании доступны | `sk-store/tests/event_store.rs`, `sk-server/tests/server_c1.rs`, `sk-server/tests/journal_cli.rs` | `recovery-required-api` |
| Повтор `idempotency_key` с тем же намерением возвращает прежний коммит. Другая цель, команда, актор или маршрут дают `409 IDEMPOTENCY_CONFLICT` | `sk-orchestrator/tests/game_semantics.rs` | `api-integration`, `command-retry-intent-api` |
| Конфликт по `expected_state_version` не даёт затереть чужой ход. Ответ учитывает последнюю версию комнаты | `sk-store/tests/executor.rs`, `sk-store/tests/event_store.rs`, `sk-rules/tests/skeleton.rs`, `sk-server/tests/server_c0.rs` | `loot-containers-api`, `narrate-room-version-race` |
| Тело команды должно быть JSON-объектом. Необработанный сбой маршрута даёт 500 только этому запросу | `sk-server/tests/server_c0.rs` | `map-import-api` |
| Резервное копирование при работающем писателе запрещено без явного `--allow-live` | `sk-infra/tests/backup_service.rs`, `sk-server/tests/storage_backup.rs` | `storage-backup-cli` |

Аудит журнала выполняй на остановленном тестовом хранилище по [инструкции
Rust](../rust/AGENTS.md) §4. Для рабочего тома действует [порядок резервного
копирования](rust-docker.md) и разрешения из §9 корневых правил.

## Права, видимость и поток событий

| Что должно сохраниться | Rust и модульные тесты | HTTP |
| --- | --- | --- |
| Сервер проверяет членство и владельца героя, заново определяет цель, путь и дальность | `sk-tactics/tests/security.rs`, `sk-server/tests/command_guard.rs`, `test/tactical-command-guard.test.mjs` | `api-integration` |
| Гость входит по приглашению и свободному никнейму. Проверь отзыв и срок ссылки, повторный вход, старый аккаунт, одновременное занятие последнего места, личные сведения и команды двух игроков, перезапуск, выход и истечение сессии | `sk-store/tests/accounts.rs`, `test/invite-link.test.mjs` | `guest-invite-api` |
| Лобби и отряд. Проверь готовность каждого, чат, запуск только хозяином, запрет раннего хода, скрытие героев в ответах и SSE до общей аудиенции, согласие на вещи только для запрашивающего, отказ, отзыв и перезапуск | `sk-projection/src/viewer_projection/table.rs`, `sk-server/src/routes/table.rs` | `party-table-api` |
| Доступ к кошельку требует отдельного согласия владельца. Сверь суммы по номиналам, скрытие разрешения от третьего игрока, отзыв в открытом потоке SSE и отказ при устаревшей версии разрешения | `sk-projection/src/viewer_projection/table.rs`, `sk-server/src/routes/table.rs` | `party-table-api` |
| В галерее Штормберга проверь обе створки на входе и одиночную дверь кабинета, туман, паузы Ареса, подход вплотную к столу с WASD, посадку и вставание по E у двух игроков. Сверь библиотеку в восточном архиве | `sk-rules/tests/stormberg_gallery.rs`, `test/board3d-astohan-maps.test.mjs`, `test/astohan-audience.test.mjs` | `council-seats-api`, `authored-map-movement` |
| В бою выбери приём на себя и атаку. При наведении нет маршрута и цены шага, иконка появляется у подходящей цели. После Esc маршрут возвращается без сдвига камеры. При возврате из настроек на той же карте сохраняется холст | `test/spell-targeting.test.mjs`, `test/board3d-ui.test.mjs`, `test/move-preview.test.mjs` | Проверка в браузере с двумя игроками |
| Вне боя с WASD сверяй точную позицию героя 1×1 у двух игроков и после переподключения. Проверь углы, двери, видимость, переходы и повтор ключа. В бою доступны только клетки | `test/exploration-walk.test.mjs`, `sk-rules/src/geometry/walk.rs` | [continuous-walk-api](../test/continuous-walk-api.test.mjs) |
| Хозяин возвращает прежнего гостя на занятое место. Проверь сверку игрока и героя, срок, замену, отмену, одновременное принятие, перезапуск, закрытие прежней сессии и SSE, отказ для чужих прав, нескольких кампаний и архива | `sk-store/tests/accounts.rs`, `test/invite-link.test.mjs` | `guest-recovery-api` |
| На мирной аудиенции виден план всей галереи. Сверь закрытые двери, скрытых персонажей и улики, начало боя и перезапуск с двумя игроками | `sk-projection/tests/viewer_projection.rs` | `astohan-court-api`, `scenario-hostility-api`, `authored-map-movement` |
| При создании кампании игрок видит ту же карту, что при входе в комнату. Закрытые места и маршруты доступны администратору | `sk-projection/tests/viewer_projection.rs` | `world-template-api` |
| Игрок видит только разрешённые сведения. Прогноз не раскрывает скрытую КД через процент попадания. Открытый поток учитывает выход, истечение сессии и смену доступа | `sk-projection/tests/viewer_projection.rs`, `sk-projection/tests/p1.rs`, `sk-tactics/tests/combat_forecast_disclosure.rs` | `viewer-projection-api`, `stream-live-access-api`, `stream-viewer-isolation-api` |
| Два игрока до разведки не получают врага из тумана через комнату, команду, инициативу, журнал, прогноз или открытый поток. После разведки проверь появление цели, порядок хода и раскрытую часть крупной фигуры | `sk-projection/tests/viewer_projection.rs` (`enemy_fog_`, `private_actor_`), `sk-projection/tests/p1.rs` | `enemy-decisions-api` |
| Под туманом и на открытой клетке закрытый враг даёт тот же отказ, что отсутствующая цель. Сверь атаку, опознание, заклинание, боевое действие и предмет, повтор и конфликт ключей. После атаки ведущего имя закрытого врага не попадает в системную строку игрока, собственные заметки не меняются | `sk-server/tests/command_guard.rs` (`private_enemy_`), `sk-projection/tests/viewer_projection.rs` (`private_names_`) | `enemy-decisions-api` |
| Полевой бестиарий. Проверь доступ к архиву, покупку, выписку, ответ Ареса о Саргате (2014) и опознание. Сверь источники без лишних побед, личные наблюдения и заметки, смену героя, повтор, SSE и восстановление | `sk-rules/tests/field_bestiary.rs`, `test/field-bestiary-ui.test.mjs` | `field-bestiary-api` |
| Проверь подход тигра, удар и безопасное отступление в рамках одной скорости. Дробное списание должно сохраниться в прогнозе, а бой с пассивными героями завершиться за 40 шагов | `sk-turns/tests/n1.rs` (`tiger_keeps_its_attack_and_only_retreats_within_the_remaining_speed`) | — |
| Проверь подход крупного врага к цели внутри клетки, отказ за пределами досягаемости, обход воды и атаку без Рывка. Контроль фанатика должен затрагивать только допустимого видимого противника | `sk-turns/tests/semantics.rs` | `enemy-decisions-api`, `npc-turn-fallback-api`, `chuul-combat-api` |
| Личное наблюдение об иммунитете не переходит другому герою. Запас ячеек врага закрыт в комнате, ответе команды и уже открытом потоке | `sk-projection/tests/viewer_projection.rs`, `sk-rules/tests/observed_immunity.rs` | `enemy-decisions-api` |
| У медленного читателя очередь ограничена. Комната и присутствие обновляются до последнего состояния, отзыв доступа доставляется напрямую | `sk-infra/tests/narration_stream.rs` | `stream-backpressure-api` |
| Слова игрока, ход и критическая реплика идут по порядку до автохода врага и переживают устаревшую проекцию и перезапуск | — | `combat-journal-order-api` |
| Личные сведения и черновики не уходят в соседние вкладки. Отзыв доступа закрывает поток, отменяет показ запоздавших ответов и очищает очередь. Повторное вступление открывает один поток | `test/game-session-recovery.test.mjs`, `test/room-stream.test.mjs` | `stream-live-access-api`, `stream-viewer-isolation-api` |
| При входе по прямой ссылке опрос и открытие комнаты используют один первый запрос. Поздний ответ не отменяет изменения от SSE и команд, не применяется после смены игрока, кампании или отзыва доступа | `test/game-session-recovery.test.mjs` | `stream-live-access-api` |

Для нового поля проверь разрешённый и закрытый варианты в ответе команды,
комнате и SSE. Если поле влияет на карту, сравни полную проекцию с состоянием,
восстановленным клиентом из изменений (`test/reveal-transport.test.mjs`).

## Роли модели и повествование

Отдельный [локальный маршрут фоновых реплик](ambient.md) встраивает
`prompts/npc_controller/ambient_v3.txt` и `prompts/npc_controller/ambient_pair_v3.txt`
через `sk-server/src/routes/ambient/speech.rs` и `pair.rs`.
Эти промпты не участвуют в маршрутизации игровых действий и реестре ролей ведущего.

Действующие промпты встраивает `include_str!` в [sk-agents/src](../rust/crates/sk-agents/src/).
В первой колонке указаны файлы этого каталога. Рассказчик также читает
`prompts/narrator/few-shot-v2.json` при сборке.

| Модуль Rust | Промпт | Роль |
| --- | --- | --- |
| `director_agent.rs` | `prompts/director/v4_story.txt`, `prompts/director/v4_chaos.txt` | темп, развилки, переходы. Вариант по `improv_mode` в `choose()` |
| `npc_controller.rs` | `prompts/npc_controller/v1.txt` | мораль и перелом боя NPC |
| `world_dialogue.rs` | `prompts/npc_controller/world_v1.txt` | Житель на прогулке. Публичная карточка, слова героя и до трёх последних пар реплик. Проверки доступа, расхода, повтора и режима без модели — `test/world-dialogue-api.test.mjs` |
| `npc_social_controller.rs`, `npc_social_controller/dialogue.rs` | `prompts/npc_controller/social_v14.txt` | Разговор. Характер и цели (`personality`), отношение к названному персонажу (`npc_bond`), зацепки карты о собеседнике (`public_hooks_naming_npc`), встречные зацепки (`leads`), карточка героя (`speaking_hero`), антиповтор (`already_said`) |
| `narrator.rs` | `prompts/narrator/v16.txt` | ответ на цель и оговорки игрока по видимым событиям, памяти, ориентирам и сценарию |
| `scene_architect.rs` | `prompts/map_architect/v9.txt` | новые области, заготовки (`secrets`), якоря (`map.design.landmarks`) |
| `campaign_bootstrap.rs` | `prompts/campaign_creator/v9.txt` | исходная ситуация, заготовки (`secrets`), якоря первой карты |
| `action_adjudicator.rs` | `prompts/action_adjudicator/v10.txt` | прочтение свободного действия, маршрут (`check`/`travel`/`talk`/`clarify`) и деталь успеха (`success_detail`) |
| `campaign_recap.rs` | `prompts/recap/v1.txt` | рекап «в прошлой серии» |
| `lore_voice.rs` | `prompts/lore_keeper/v2.txt` | порядок известных сведений в ответе «что мы знаем». Текст свидетельства и имя говорящего берутся из материала `answerKnownLore` |
| `hero_hooks.rs` | `prompts/hero_hooks/v1.txt` | зацепки из предысторий героев, скрытые `gm_secret` с `hero_id`, личная нить. Стадия `hero-hooks` после коммита |

У Судьи также встроен короткий вариант `prompts/action_adjudicator/v11.txt`
для `DND_AI_ADJUDICATOR_PROMPT=v11`. Его нет в списке дескрипторов JS.
При смене версии сохрани старый файл для разбора трасс. Сверь путь
в `include_str!`, метки трасс, [реестр](../rust/crates/sk-narration-base/src/prompt_descriptors.rs),
схему ответа и упоминания в `player_request_router`. Его `prompt_id` — метаданные.
Функция `loaded_prompt_ids()` сверяет Рассказчика и речь NPC по встроенным промптам Rust, остальные
роли — по JS-библиотеке и архиву. Поэтому проверяй
встроенный промпт отдельно и пересобирай бинарь. Прогони тесты затронутой роли
и реестра, включая `sk-narration-base/tests/js_fixtures.rs`. Проверь валидный
ответ, отказ модели и ответ, который сервер должен отвергнуть.

| Что должно сохраниться | Rust и модульные тесты | HTTP |
| --- | --- | --- |
| Уровень воды из подтверждённого исхода не считается действием NPC. Если «Вода» — имя собеседника, действуют обычные ограничения. Модель не создаёт события рассказом. Ноль ОЗ сам по себе не подтверждает смерть. Отсутствующие на карте ориентиры нельзя описывать как существующие | `sk-agents/tests/a5_semantics.rs` (`ABSENT_LANDMARK_MENTIONED`) | — |
| Зацепки из предыстории создаются один раз на героя. Режиссёр получает мотивы без тайного текста. Replay совпадает | `sk-agents/tests/a2_semantics.rs`, `sk-society/tests/post_commit_coordinator.rs` | `hero-hooks-api` |
| Все вызовы моделей и генерации картинок проходят учёт расхода. Учитывается и известный расход непригодного ответа | `sk-server/tests/server_guards.rs`, `sk-infra/tests/usage_ledger.rs` | `item-images-api` |
| Ядро не зависит от ролей модели. HTTP-контракты не импортируют JS-библиотеку | `sk-server/tests/crate_layers.rs`, `test/contract-purity.test.mjs` | — |
| Тесты не выходят во внешнюю сеть. `ROUTERAI_API_KEY` пуст либо задан локальный `ROUTERAI_BASE_URL` | `sk-server/tests/config_isolation.rs` | `test-network-isolation` |

`worldkeeper` отбирает известные факты, `lore_voice` проверяет предложенный
порядок ссылок и возвращает исходную сводку при сбое. `game_master` ведёт
механику. Обе роли маршрутизатора обходятся без собственного `prompt_id`.
Для рассказа по событиям без модели используй `DeterministicNarrator`
из `sk-narration-base`. `combat_narration` вызывается напрямую вне реестра.
`CriticalNarrationCoordinator` отвечает только за текст после коммита.

## Мир, NPC и сюжет

Мирный путь проверяй командой `node eval/astohan-playthrough.mjs --impl rust --treaty --seed 2`
со сборкой `test-hooks`. После показаний Гедрика и страницы журнала бот просит
Ареса подписать признание и показывает его Саргату, если открылся такой ответ.
Без подписи остаётся обычная проверка убеждения.
Бот выбирает из открытой карточки отряда. Для обычного
договора это согласие. Когда решается судьба Гедрика, бот предпочитает виру,
затем клятву и только при отсутствии обоих вариантов выбирает выдачу.
Приоритеты стенда проверяет `test/astohan-treaty.test.mjs`. Итог проверки
убеждения и доступность вариантов по-прежнему определяют правила игры.

| Что должно сохраниться | Rust | HTTP |
| --- | --- | --- |
| В «пластине» нет запрета, а «не трогая» и «без шума» сохраняют оговорки. Уточнение продолжает беседу той же пары. Проверь исход обещания, смену героя, опровергнутый слух, досье и проверку ссылок после сокращения ответа. Ведущий отличает слух от факта, попытку от изменения прохода | `cargo test --release --locked -p sk-agents --lib --test npc_personal_memory --test narrator_evidence`, `cargo test --release --locked -p sk-orchestrator --lib constraint_tests`, `cargo test --release --locked -p sk-social --test npc_social_behaviour --test social_memory` | `npc-dialogue-model-api` |
| Личное дело. Проверь обыск с подлинной записью, чужую вещь и одноимённый предмет, два разных долга, обе ветки взятки, оплату, арест, течение времени, повтор, выход, ручную и автоматическую кость, сокрытие данных второго героя | `cargo test --release --locked -p sk-society --test personal_justice --test law_and_order`, `cargo test --release --locked -p sk-rules --test guard_inquiry --test protected_npc`, `node --test test/guard-inquiry-ui.test.mjs` | `guard-justice-api`, `guard-inquiry-api`, `law-api` |
| Прибытие и показания, личный ответ и публичный исход. Сравни объяснение и побег в Штормберге, случайном городе и на рынке. Проверь права второго игрока, SSE, старый ключ, повтор и перезапуск | `cargo test --release --locked -p sk-rules --test guard_inquiry`, `cargo test --release --locked -p sk-projection --lib guard_inquiry`, `node --test test/guard-inquiry-ui.test.mjs` | `guard-inquiry-api`, `guard-response-api` |
| В новом мире проверь фактические посты, доступность каждого маршрута, разные характеры одной профессии, отдельный случай без жителей и повторное посещение | `cargo test --release --locked -p sk-agents --test generated_residents`, `cargo test --release --locked -p sk-npc-world --test generated_posts` | `residents-api`, `guard-inquiry-api` |
| Смена занятия и переход через открытую дверь, занятый стол, возврат к рабочему месту. Караул реагирует на замеченную кражу, обходит людей и возвращается. Проверь туман, запрет прохода, повтор, сохранение и два клиента | `cargo test --release --locked -p sk-npc-world --test resident_journeys --test resident_routines --test guard_response`, `cargo test --release --locked -p sk-rules --test resident_walk`, `cargo test --release --locked -p sk-projection --lib npc_path`, `node --test test/resident-route.test.mjs` | `guard-response-api`, `residents-api` |
| На 3D-доске сравни встречу без события и после замеченной попытки кражи. Два зрителя, разворот, подход, два говорящих, возврат, прерывание боем и занятый маршрут. Проверь прежние посты, отсутствие новых записей и подавление повтора | `cargo test --release --locked -p sk-agents --lib npc_social_controller::bonds`, `node --test test/npc-meeting-motion.test.mjs test/resident-meeting.test.mjs test/resident-motion.test.mjs` | `ambient-api` |
| Участники пары могут относиться друг к другу по-разному. Сверь исход при свидетеле и без него, направление обещания, повтор, истечение часа, неизвестную пару и скрытого жителя. Для разговора соседей проверь обратный порядок и отсутствие причины в открытом сообщении модели | `cargo test --release --locked -p sk-agents --lib npc_social_controller`, `cargo test --release --locked -p sk-agents --test a4_semantics`, `cargo test --release --locked -p sk-server --lib ambient` | `social-memory-api`, `npc-dialogue-model-api`, `ambient-api` |
| У каждого собеседника Асстохана свой характер, цель, речь и поведение в споре и при доверии. После смены отношения или перезапуска портрет сохраняется, меняется тон. В фоновом запросе только безопасная манера, без имени, целей и частной истории | `cargo test --release --locked -p sk-agents --lib npc_social_controller`, `cargo test --release --locked -p sk-server --lib ambient` | `npc-dialogue-model-api`, `ambient-api` |
| NPC знает своё, публичное, увиденное и секреты, хранителем которых назначен. В карточке слух помечен `reported`. В длинной беседе проверь авторство, вторую фразу с условием и встречный отказ. Чужие личные реплики скрыты. Сервер отсеивает повторы. Отказ оставляет зацепку | `sk-social/tests/npc_social_behaviour.rs`, `sk-agents/tests/a4_semantics.rs` | `gm-fallback-api` |
| Речь без модели из `data/npc-voices-v1.json` сохраняет набор открытых фактов и видимость. Только сервер включает `with_living_voice`. Рассказчик не подменяет исход названием навыка или числом броска | `sk-agents/tests/living_voice.rs` | `npc-voices-api` |
| Локальная речь мирных жителей. Проверь общий обмен вопросом и ответом для двух игроков, собственное место ведущего, автономный ответ, видимость соседей друг для друга, туман, стены, владельца героя, отказ модели, выход из сессии, шаг, начало боя и переход во время ожидания. В журнале кампании не должно появиться событий генерации | `cargo test --release --locked -p sk-server --lib ambient`, `test/resident-motion.test.mjs` | `ambient-api` |
| Два героя занимают стулья совета командой и фразой. Убедись, что подход не усаживает героя, шаг освобождает стул, чужая команда отклоняется. Сверь препятствия, туман, опрокидывание, обход придворных, пост Ареса, перезапуск и replay | `sk-rules/tests/stormberg_gallery.rs`, `sk-rules/tests/resident_walk.rs` | [council-seats-api](../test/council-seats-api.test.mjs) |
| Начни бой на расстоянии. Арес должен сойти с поста и дойти до отряда. Проверь занятость соседнего поста, плен выживших, единогласие при выборе побега и защиты, продолжение пути и отсутствие суда при окончательной гибели отряда | `sk-npc-world/tests/npc_positioning_behaviour.rs`, `sk-rules/tests/protected_npc.rs` | [crown-trial-api](../test/crown-trial-api.test.mjs) |
| Проверь жителей в новых кампаниях Асстохана и «Своего мира». Сверь 14 авторских карт, 12 сидов, маршруты 13 жителей, обычный шаг на трёх сидах, остановку в бою, туман, чужие тайны, возвращение и replay старых кампаний | `sk-npc-world/tests/residents.rs`, `sk-npc-world/tests/resident_routes.rs`, `sk-agents/tests/resident_campaign.rs`, `sk-rules/tests/resident_walk.rs`, `sk-projection/tests/viewer_projection.rs`, `test/resident-motion.test.mjs` | `residents-api` |
| На Озере Двух Отражений фоновый житель не подменяет сюжетную подсказку или очевидца. Проверь прямое обращение, выбор хранителя тайны и отсутствие внутренних меток поста и этажа в карточке игрока | `sk-agents/tests/a2_semantics.rs`, `sk-social/tests/npc_social_behaviour.rs` | `director-acts-api`, `residents-api` |
| После пропуска пролога спроси у Ареса «Что делать?», выбери одно из трёх донесений и переспроси. Ответ должен назвать следующего собеседника без выдачи улики. Сравни кнопку, цифру и свободную реплику | `sk-story/tests/campaign_dialogues.rs`, `sk-agents/tests/a4_semantics.rs` | `npc-dialogue-speech-api`, `authored-dialogue-narrate-api` |
| В разговоре проверь историю двух героев и личное уточнение. Для Проницательности сверь одну серверную кость, модификатор, итог и ответ по порядку. Повторный вход не бросает заново | `test/dialogue-roll.test.mjs`, `test/merchant-conversation.test.mjs` | `campaign-dialogues-api`, `npc-dialogue-model-api` |
| Обратись к NPC через окно разговора. До подхода сервер отклоняет реплику без вызова модели. После подхода проверь выбор модели кампании, занятие, знания, память после перезапуска, видимость и источник ответа. Чужой ответ и закрытый факт требуют резервной реплики | `sk-agents/tests/a4_semantics.rs` | `npc-dialogue-model-api`, `npc-dialogue-speech-api` |
| Сразу после ответа NPC переспроси «Какого решения?». Проверь адресата, приватность для второго игрока, повтор ключа и прерывание разговора перемещением. Уточнение не тратит ход | `sk-orchestrator` модуль `request_reading` | `npc-dialogue-model-api` |
| Различай реплику NPC, вопрос ведущему, обещание со сроком и действие. Проверяй расход и журнал событий, в том числе после перезапуска | — | `npc-dialogue-speech-api`, `question-answers-api`, `promises-api`, `social-outcomes-api` |
| Вступление и полные цитаты берутся из видимой памяти. Вопрос о дороге не начинает переход, явно названное направление передаётся на голосование | `sk-agents` модуль `question_answers`, `sk-orchestrator` модуль `request_reading`, `test/eval-lore-trace.test.mjs` | `inquiry-proposal-recall-api`, `travel-phrases-api` |
| Новые факты, убеждения и слухи учитывают вид записи и подлежащего в онтологии. Replay старых событий не зависит от актуального словаря | `sk-memory/tests/world_ontology_write.rs`, `sk-society/tests/world_ontology.rs` | `world-data-flow-api` |
| Повторное чтение донесения о воротах и следах на Пепельной заставе использует только сведения героя. Проверь рассказ Ивары, общую находку, первый осмотр, провал и отдельный вопрос о печати | `sk-agents/tests/inquiry_and_proposals.rs` | `campaign-dialogues-api` |
| Авторская реплика и осмотр улики доступны без модели. Свободный ввод соблюдает те же ограничения знания, видимости и расстояния. Сверь вопросы служанке и Саргату до и после улик, а также меню Тобана при личном знании одного из двух героев. Отговорить Ломара может только герой, знающий историю Элдрина. Проверь меню, точную фразу и прямой выбор для каждого героя после личного и общего раскрытия истории | `sk-story/tests/campaign_dialogues.rs`, [`sk-rules/tests/scenario_lines.rs`](../rust/crates/sk-rules/tests/scenario_lines.rs) | `campaign-dialogues-api`, `authored-dialogue-narrate-api`, `astohan-scene-clues-api`, [`lomar-fork-api`](../test/lomar-fork-api.test.mjs) |
| Личный отказ от службы влияет на снабжение одного героя. Придворные помнят его поступки, а второй герой видит только доступные ему улики | `sk-projection/tests/p1.rs` | `astohan-court-api` |
| Свободная заявка уточняет цель. Вражду с Аресом подтверждают отдельно даже в одиночку. Отказ от службы открывает путь к самостоятельному расследованию | `sk-rules/tests/protected_npc.rs`, `sk-agents/tests/protected_hostile_words.rs` | `astohan-free-intent-api`, `scenario-hostility-api`, `protected-npc-api` |
| Разрыв связи не меняет состав голосующих и не отменяет поданные голоса. Без единогласия задание остаётся активным. После истечения срока можно предложить решение снова | `sk-memory/tests/party_decision.rs`, `sk-rules/tests/scenario_lines.rs` | `quest-vote-recovery` |
| Сервер проверяет путь до голосования и отменяет прерванный боем переход. Отказ от задания, вражда и судьба пленного требуют отдельного решения | `sk-server` модуль `director_transition`, `sk-rules/tests/protected_npc.rs` | `solo-party-exit-api`, `world-route-vote-api`, `scenario-hostility-api`, `protected-npc-api` |
| После поражения у Ареса проверь право на защиту, отказ одного игрока, согласие обоих без таймера, перезапуск, неудачный побег, суд и движение после освобождения. Сверь повтор ключа, смену текста и гибель всего отряда | `sk-rules/tests/protected_npc.rs` | [crown-trial-api](../test/crown-trial-api.test.mjs) |
| Общая улика открывает путь в Пещеру Чёрного Эха всему отряду. Личное знание не раскрывает карту остальным. Письмо нельзя прочитать через дверь | `sk-rules/tests/scenario_map.rs` | `astohan-cave-route-api` |
| Решение о Гедрике, летопись и эпилог различают задаток и полную выплату виры | `sk-scenario/tests/scenario_epilogue.rs`, `sk-rules/tests/treaty_terms.rs` | `treaty-terms-api` |
| Договор до и во время боя требует единогласия. После бегства Саргата переговоры закрыты уже до выдачи награды. Перезапуск сохраняет исход и единственный эпилог | `sk-scenario/tests/campaign_scenario.rs`, `sk-rules/tests/scenario_ending_replay.rs`, `sk-rules/tests/treaty_terms.rs` | `scenario-treaty-completion-api` |
| Внимание главного противника выводится из журнала и скрыто от игрока. Незнакомца ставит и раскрывает сервер. Выдох определяется серверными бросками, засада и внезапность — счётом. Ночное появление рыцаря ограничено временем | `sk-attention/tests/scenario_attention.rs`, `sk-world-story/tests/scenario_knight.rs` | `scenario-knight` |

- **Кампания.** `sk-scenario` читает `data/campaign-scenarios-v1.json`
  ([сюжет Асстохана](astohan-scenario.md)). `AdvanceScene` применяет карточку
  места. Прогресс выводится из состояния, отдельные решения фиксируются
  событиями, например `ScenarioTreatyConcluded`.
- **Режиссёр.** `director_agent` предлагает намерение по контракту
  `sk-world-story` (`autonomous_campaign`). `sk-orchestrator` исполняет его
  через `autonomous_orchestrator`. Политика `sk-story` (`campaign_loop_policy`)
  проверяет предложения и ведёт кампанию без модели.
- **NPC.** В `sk-social` разделены знания и отношения (`npc_social`) и проверки
  навыков (`npc_social_check`). Обычный ход выбирает `sk-turns`, роль
  `NpcMoraleAgent` подключается только в момент проверки морали.
  Пленные и письма относятся к `sk-world-life`, розыск — к `sk-society`,
  досуг в таверне — к `sk-npc-world`. Время доставки писем считает сервер.

## Карты и переходы

`sk-director` (`adventure_director`) отвечает за геометрию, вход в локацию,
память карт и переходы. Для TaleSpire разбор слэба живёт в `sk-scene-base`,
проекция на этажи и комнаты — в `sk-talespire`, библиотека — в `sk-story`
(`map_library`). Команда ведущего — `ImportLocationMap`.

Для нового «Своего мира» проверь [связь карты и истории](story-geography.md)
в `sk-agents/src/campaign_bootstrap/geography.rs` и `sk-agents/tests/a1_semantics.rs`.
Из `rust/` выполни `cargo test --release --locked -p sk-agents --lib --test a1_semantics geography`.
Сравни закрытые и открытые точки у игрока при создании и повторной загрузке
по `test/world-template-api.test.mjs`. Сохранённые миры не перестраивай.

| Что должно сохраниться | Rust | HTTP |
| --- | --- | --- |
| Два героя идут из Штормберга к порту и в «Семь узлов», с этажа входа башни Ломара в обсерваторию и обратно. Проверь голоса, туман, посты жителей, сохранность дверей и replay | `sk-rules/src/scene/astohan.rs` | `astohan-landings-api` |
| Карта играбельна. Комнаты, выходы и окна доступны, мебель остаётся внутри и не перекрывает проходы | `sk-map-core/tests/map_quality.rs` | — |
| Центр, посты и улики достижимы на всех двадцати картах корпуса `test/fixtures/scene-programs/corpus.json`. Неподходящая библиотечная карта отклоняется | `sk-settlements/tests/scene_program_layout.rs`, `sk-story/tests/map_library.rs`, `sk-director/tests/adventure_director.rs` | — |
| В поселении к каждой двери ведёт свободная дорога. Вход соответствует направлению прибытия, центр сцены на площади | `sk-settlements/tests/settlement_generator.rs` (`DOOR_OFF_ROAD`, `PATH_BLOCKED`), `sk-director/tests/adventure_director.rs` | — |
| Лекарь выбирает доступного союзника, бонусное лечение оставляет атаку, заклинатель не отменяет концентрацию, стрелок не пропускает ход без отхода | `sk-turns/tests/semantics.rs`, `sk-turns/tests/n1.rs` | — |
| В D&D 2014 прислужник подходит для лечения или благословляет отряд, фанатик сохраняет концентрацию, колонна меняет цель выстрела. Гончая и волшебник учитывают увиденный иммунитет после перезапуска, плут расходует Отход перед шагом | `sk-turns/tests/semantics.rs`, `sk-turns/tests/n1.rs`, `sk-tactics/tests/t2.rs`, `sk-rules/tests/observed_immunity.rs` | `enemy-decisions-api` |
| Одни и те же 200 опыта дают одиночные и групповые встречи. Проверяются источники профилей и число записей SRD | `sk-encounters/tests/encounter_assembler.rs`, `sk-items-life/tests/content_integrity.rs` | — |
| При наличии места враги появляются по ту же сторону дверей и окон, что и отряд. Проверь также тесную карту без свободной клетки на стороне отряда | `sk-encounters/tests/encounter_assembler.rs` | — |
| Перестройка доступна только ведущему вне боя, голосования и открытой проверки. Схема события совпадает с импортом, replay воспроизводит результат | `sk-rules/tests/map_import_rules.rs` | `map-import-api` |
| Библиотечная постройка пригодна только при исправности всех этажей. Данные карты соответствуют хешу | `sk-story/tests/map_library.rs`, `sk-store/tests/event_store.rs` | — |
| Этаж строится с доступным входом и обратным переходом. Сравнивай результат каждого случая, чтобы улучшение общего счёта не скрыло поломки | `sk-world-time/tests/level_generator.rs` | — |
| Общую отделку карты добавляй в `adventure_director::place_pipeline::finish_place`. На всех путях сборки принимай пожар, затопление, запустение или захват только при сохранении программы сцены и качества карты | `sk-director/tests/place_pipeline.rs`, `sk-props/tests/place_states.rs` | — |

## Контент и ассеты

Сверь [источник и лицензию](content-source-policy.md). Сначала проверь
входные файлы и различия. Создание ассетов и запись хешей — отдельные
операции, выполняй их только при согласованном изменении контента.

| Изменение | Проверка из корня |
| --- | --- |
| Контент и права | `pnpm content:verify` для целостности, перед выпуском `pnpm release:verify` также проверяет готовность к публикации |
| Каталог `data/`, который читает сервер | `skazanie-server check-content --data-dir .` по [правилам Rust](../rust/AGENTS.md) §4 |
| `data/dndsu-spell-mechanics-overrides.json` | Обязательно `pnpm spells:verify` и тесты исполняемого правила в Rust |
| Рисунки `data/authored-maps/` | `node tools/build-ascii-location-maps.mjs --all --check`. Без `--check` обновляется `data/authored-location-maps-v1.json` |
| [24 модели реквизита](scenery-kit.md), обе отделки, размеры, опоры и освобождение ресурсов | `node --test test/scenery-kit.test.mjs` |
| 104 предмета на 14 картах Асстохана. Сверь расстановку, туман, проходы, точки входа и цели взаимодействия | `node --test test/astohan-scenery.test.mjs`. Для просмотра всех локаций без тумана используй [атлас](../tools/astohan-atlas/README.md) |
| Отделка Штормберга и крепи подземелий видны только на открытых участках. Проверь опоры мебели и срез при смене камеры | `node --test test/board3d-astohan-maps.test.mjs tools/stormberg-walk/cavern.test.mjs` |
| Окрестности за краем карты. Проверь повторяемость по сиду, скрытые границы и отсутствие новых целей | `node --test test/board3d-surroundings.test.mjs` |
| Дороги к видимым дверям, обход препятствий и фасады поселений под туманом | `node --test test/board3d-roads.test.mjs test/board3d-roofs.test.mjs` |
| Мебель у очага, утварь Ломара и растительность вдоль дороги | `node --test test/astohan-interiors.test.mjs test/astohan-woodland.test.mjs test/prop-supports.test.mjs` |
| Модели предметов на процедурных картах и объединение неподвижных сеток | `node --test test/board3d-generation.test.mjs test/board3d-batching.test.mjs` |
| Масштаб, рост фигурок, пределы высоты, каталог моделей | `pnpm models:scale` |
| Состав четырёх тем Асстохана, 84 стат-блока 2014, позы и рост в [описи фигурок](3d-figures-roster.md) | `node tools/build-3d-figures-roster.mjs --check` и `node --test test/3d-figures-roster.test.mjs test/astohan-enemy-roster.test.mjs test/model-scale.test.mjs`. При изменении моделей пересобери опись без `--check` и сверь разницу |
| Открытые имена, маскировка и костюмы при движении и без GLB | `node --test test/astohan-npc-figures.test.mjs test/astohan-legends.test.mjs test/astohan-villagers.test.mjs test/astohan-outlaws.test.mjs` |
| Опора, движение суставов и атаки существ обеих редакций | `node --test test/creature-models.test.mjs test/astohan-carving.test.mjs test/astohan-chuul.test.mjs test/astohan-deep-bestiary.test.mjs test/astohan-fauna.test.mjs test/astohan-monstrosities.test.mjs` |
| Облики героев и призывов, выбор по публичным полям и освобождение ресурсов | `node --test test/astohan-actor-figures.test.mjs test/astohan-summon-figures.test.mjs` |
| Пролог, обращение Ареса и жесты двора. Проверь тишину при открытии и повторе, голос каждой роли по кнопке и отмену при пропуске | `node --test test/astohan-audience.test.mjs test/resident-motion.test.mjs` |
| В диалоге сравни озвучку Ареса и другого NPC. Проверь остановку, запоздалый ответ и тишину при повторном входе. После диктовки измени черновик и убедись, что реплика отправляется только по кнопке «Сказать» или при ручном подтверждении | `node --test test/astohan-audience.test.mjs`. Для HTTP проверь [распознавание](../test/speech-input-api.test.mjs) и [отправку реплики](../test/npc-dialogue-speech-api.test.mjs) |
| [Локальные голоса](local-voices.md). Проверь сессию для `GET /api/voices`, предел текста и отказ удалённому клиенту для `POST /api/voices/synthesize` | HTTP с тестовой сборкой по §4 [инструкции сервера](../rust/AGENTS.md) и [test/local-voices.test.mjs](../test/local-voices.test.mjs) |
| Разделители панели, оставшиеся атаки, спасброски, падение и выбор соседней цели | `node --test test/ui-hud-actions.test.mjs test/board3d-combat.test.mjs` |
| Расстановка на стенде, различие хода и записи, громкость боевых эффектов | `node --test test/combat-lab-placement.test.mjs test/combat-lab-timeline.test.mjs test/combat-audio.test.mjs` |
| Из «Задач» открой журнал, события и «Мир». Сверь маршрут, предупреждение перед выходом и подписи на плане города | `node --test test/ui-desktop-details.test.mjs test/world-map-render.test.mjs` |
| Камера карты, качество графики, переход в резервный режим | `node --test test/board3d-ui.test.mjs test/board3d-camera.test.mjs test/board3d-graphics.test.mjs` |
| При удержании WASD проверь смену направления, остановку перед стеной, отпускание во время запроса, смену героя и переход в бой. В Митглайде с двумя игроками отдельно замерь первый отклик и время до подтверждения. Сверь туман, движения фигурки и камеры, повторный разбор GLB при открытии клеток | `node --test test/exploration-walk.test.mjs test/move-steps.test.mjs test/tactical-ui.test.mjs test/prop-model-assets.test.mjs` |
| Тени наземных фигур, туман и основание карты без утечки высот и материалов скрытых клеток | `node --test test/board3d-graphics.test.mjs test/board3d-scene.test.mjs` |
| Опыт героя, порог следующего уровня и вехи отряда | `node --test test/hero-experience.test.mjs` |
| [Библиотека Blender](../tools/blender-figures/README.md), разделение вариантов, целостность GLB, общий кэш, отмена и сохранение позы | `node --test test/blender-figures.test.mjs test/actor-models.test.mjs test/bestiary-catalog.test.mjs` |
| Хват и момент удара героев, видимость и снятие брони | `node --test test/actor-models.test.mjs test/astohan-hero-figures.test.mjs test/equipment-rig.test.mjs test/equipment-models.test.mjs` |
| [Выкройки доспехов и плаща](../tools/blender-figures/README.md#доспехи-и-плащ-героев), привязка к костям и возврат к оболочке при несовместимости | `node --test test/blender-armor.test.mjs test/blender-replacements.test.mjs`. С установленной библиотекой проверь все 26 GLB. На сайте во вкладке «Вещи» сними и надень кольчугу, сверь 3D-модель, класс доспеха и отказ другому игроку при попытке изменить чужое снаряжение. |
| Атлас предметов и фактуры | `pnpm props:atlas --check` и `pnpm terrain:tiles --check`. После намеренной пересборки обнови соответствующие хеши через `pnpm props:rights` или `pnpm terrain:rights` в `data/asset-rights.json` |

Для автономных инструментов отдельно проверь [атлас](../tools/astohan-atlas/README.md),
[бестиарий ведущего](../tools/bestiary/README.md) и [прогулку](../tools/stormberg-walk/README.md).
Из корня выполни `node --test tools/stormberg-walk/lomar.test.mjs tools/stormberg-walk/cavern.test.mjs tools/stormberg-walk/tavern-life.test.mjs`.
Проверь подъём и спуск в башне, восстановление ракурса из заметки,
камеру под сводом и возврат собеседника к занятию в таверне.
Эти тесты не входят в `pnpm verify`.

Регистрация хеша не подтверждает лицензию. `pnpm maps:preview` показывает
результат JS-генератора. Для проверки карты в игре используй тесты Rust
выше и зафиксируй исходный сид при воспроизведении ошибки.

## Заклинания PHB 2014

Наборы Rust запускаются из `rust/` через `cargo test --release --locked -p sk-rules --test <имя>`.
Для HTTP из корня используй `node --test test/<имя>.test.mjs` с актуальным
[бинарём test-hooks](../rust/AGENTS.md#4-команды).

| Что проверяется | Rust | HTTP |
| --- | --- | --- |
| Порядок лучей, суточный лимит существа на залп, материалы и продолжение атаки | `phb_spell_attacks` | `phb-spell-attacks-api` |
| Обе цели «Брызг кислоты» с учётом защиты Ареса и Ивары | `protected_npc` | `phb-spell-attacks-api` для видимости второй цели |
| Согласие владельца на «Охраняющую связь», отказ, отзыв, ответ после перезапуска, запрет подмены. «Героизм» на себя и двух игроков | `warding_bond` | `spell-wave-api` |
| Области защиты, лечение, смерть и её срок при replay | `phb_support` | `phb-support-spells-api` |
| Спасброски, реакции, принудительные действия | `phb_control` | `phb-control-api` |
| Переправа, туман, преграды и телепорт | `phb_field` | `phb-field-api` |
| «Чудотворство», «Волшебная рука» и «Открывание» на соседних дверях. Проверьте дальность, видимость, действие руки, повтор и перезапуск. «Страж веры» исчезает через восемь часов | `phb_field` | `phb-spell-doors-api` |
| Нагрев исходного предмета и смена владельца | `phb_item_spells` | `phb-item-spells-api` |
| Видимость, частные результаты, свет, речь и ритуалы | `divination_2014` | `divination-2014-api` |
| «Творю Лечение ран на Борена» лечит союзника один раз. Вопрос, неясный адресат и чужой герой не расходуют ячейку. Проверь повтор после перезапуска, выбор посоха для «Дубинки» и отдельный разбор SRD 5.2.1 | `sk-agents` модуль `spell_out_of_combat`, `sk-orchestrator/tests/request_reading_exclusivity.rs` | `spells-out-of-combat-api`, `divination-2014-api` |

Совместимость проверяют `r5`, `r9` и `replay_corpus`.
При расхождении сравни события с исходной веткой по [правилам эталонов](../rust/AGENTS.md#1-источник-истины-и-эталоны).

## Эталон приёмки заклинаний

При изменении темпа проверьте `node --test test/combat-effects-lab.test.mjs test/astohan-combat-motion.test.mjs test/astohan-spell-look-2d.test.mjs test/spell-audio.test.mjs test/combat-audio.test.mjs`.
Это проверяет длительность и уменьшенное движение у всех 439 карточек,
сжатие очереди, кадры вылета и удара, вступление второй записи и пропуск.

В `sk-combat-content/tests/spell_acceptance_audit.rs` тест
`fixture_matches_working_tree` сравнивает хеши зависимостей с рабочим деревом.
Если зависимости изменились намеренно, из корня выполни
`node rust/crates/sk-combat-content/tests/spell_acceptance_audit_fixture.mjs`.
Скрипт использует архивный генератор во временном каталоге, рабочую
библиотеку `server/` и индивидуальные сценарии каждой карточки партии.
Проверь diff эталона и повтори из `rust/`
`cargo test --release --locked -p sk-combat-content --test spell_acceptance_audit`.
Вариант `basic:current` проверяет синтетические подтверждения.
В основном отчёте без подтверждений число принятых заклинаний остаётся нулевым.

## Автотактика и иммунитеты в бою 2014

- В `sk-tactics/tests/observed_elements.rs` проверь смену стихии «Цветного
  шарика», замедление без урона, выбор между областью и одиночной целью
  и сохранение реакции и ячейки при отказе от «Адского возмездия».
- В `sk-turns/tests/semantics.rs` (`observed_fire_`) проверь выбор заклинания,
  конус, смешанную атаку и смену цели легендарного действия. Базовый выбор
  и расход применений проверяет `sk-combat-base/tests/legendary_actions.rs`.
- Личное наблюдение, скрытая цель, временная защита и старые события —
  `sk-rules/tests/observed_immunity.rs`. Перезапуск и доступ двух игроков —
  `enemy-decisions-api`.
