//! Припоминание по всей истории кампании (этап А2 плана `docs/vision-plan.md`):
//! замер «до/после» на длинной кампании настоящим путём рассказчика —
//! `narration_story_context` → (`attach_recalled`) → `narrator_memory_focus`.
//!
//! «До» — рассказчик видит две последние сводки, два последних решения и
//! разговоры с теми, кто рядом, а деталь прошлого выбирает по словам сцены.
//! «После» — к этому добавлено припомненное по словам игрока, месту и
//! собеседникам из всей истории. Тест печатает обе доли и держит порог.

use serde_json::{json, Value};
use sk_agents::narrator::narrator_memory_focus;
use sk_orchestrator::game_orchestrator::{attach_recalled, narration_story_context};

fn npc(id: &str, name: &str, role: &str, location: &str) -> Value {
    json!({ "id": id, "name": name, "role": role, "location": location, "visibility": "party", "available": true })
}

fn talk(index: usize, npc_id: &str, said: &str, reply: &str) -> Value {
    json!({ "id": format!("conversation:{index}"), "npc_id": npc_id, "hero_id": "hero", "player_message": said, "npc_reply": reply, "stance": "guarded", "visibility": "party" })
}

fn summary(index: usize, title: &str, body: &str) -> Value {
    json!({ "id": format!("summary:{index}"), "kind": "scene", "title": title, "summary": body, "visibility": "party", "source_event_ids": [format!("event:{index}")] })
}

fn step(index: usize, title: &str, location: &str, objective: &str, outcome: &str) -> Value {
    json!({ "id": format!("step:{index}"), "title": title, "location": location, "objective": objective, "outcome": outcome })
}

/// Кампания на двенадцать сцен: герой сейчас в `location`, рядом — `present`.
fn campaign(location: &str, present: &[&str]) -> Value {
    let place = |id: &str, home: &str| if present.contains(&id) { location.to_string() } else { home.to_string() };
    let mut conversations = vec![
        talk(1, "oren", "Называю Орена лжецом: он прячет страницу журнала", "Я это запомню. Хочешь говорить дальше — начни с извинения."),
        talk(2, "lars", "Спрашиваю перевозчика, кому он светит плошкой", "По ночам через реку уходят лодки, а с того берега отвечают сигнальным огнём."),
        talk(3, "ivara", "Что было в донесении с Пепельной заставы?", "В донесении сказано: ворота заставы открыли изнутри, засов цел."),
        talk(4, "toban", "Откуда на мельнице стрижи?", "Стрижей держат в клетке за жерновом: ими носят записки в горы."),
    ];
    conversations[0]["deed"] = json!("insult");
    for index in 5..12 {
        conversations.push(talk(index, "mira", "Сколько стоит верёвка и факелы?", "Верёвка — серебряный, факелы — медяк за пару."));
    }
    let summaries: Vec<Value> = [
        ("Аудиенция в Штормберге", "Король Арес поручил отряду найти молодого красного дракона и дал кошель на сборы."),
        ("Пепельная застава", "Среди пепла отряд нашёл обгоревший журнал сборщика налогов и следы когтей на воротах."),
        ("Митглайд: переправа", "Перевозчик Ларс проговорился о ночных лодках; отряд пообещал молчать."),
        ("Редстоуновка: мельница", "На дворе старой мельницы нашлась клетка со стрижами и записка в горы."),
        ("Башня Ломара", "Маг Ломар рассказал о барьере Дикого леса и попросил не трогать Древо."),
        ("Дикий лес", "Трент пропустил отряд к Сердцу леса, когда герои сложили оружие."),
        ("Замок Забытых Скал", "Призрачная служанка показала фрески о казни рыцаря Каэлана."),
        ("Лагерь Гедрика", "Комендант Гедрик признался, что видел кладку яиц и промолчал."),
        ("Шахта контрабандистов", "В заброшенной шахте нашёлся тайник Пепельной сети с письмами."),
        ("Дорога к перевалу", "Отряд переждал бурю в пастушьей хижине и починил снаряжение."),
        ("Привал у ручья", "Тихий вечер: герои делили припасы и спорили о дороге."),
        ("Обсидиановый перевал", "У перевала отряд увидел оплавленные скалы и свежие кости скота."),
    ]
    .iter()
    .enumerate()
    .map(|(index, (title, body))| summary(index + 1, title, body))
    .collect();
    let history = vec![
        step(1, "Пленный налётчик", "Пепельная застава", "Решить судьбу пленного налётчика", "Отряд пощадил пленного налётчика и отпустил его без оружия."),
        step(2, "Склад у пристани", "Митглайд", "Что делать со складом контрабандистов", "Отряд сжёг склад контрабандистов у пристани."),
        step(3, "Барьер Древа", "Башня Ломара", "Помочь ли магу сломать барьер", "Отряд отказался ломать барьер Великого Древа."),
        step(4, "Письма сети", "Шахта контрабандистов", "Кому отдать письма Пепельной сети", "Письма Пепельной сети отряд оставил себе."),
        step(5, "Ночлег", "Дорога к перевалу", "Где переждать бурю", "Отряд заночевал в пастушьей хижине."),
        step(6, "Тропа", "Обсидиановый перевал", "Каким путём идти к логову", "Отряд выбрал верхнюю тропу над осыпью."),
    ];
    json!({
        "sessionCode": "RECALL", "campaign": "Охота на Саргата", "partyMemberIds": ["hero"], "activePlayerId": "hero",
        "ruleset_id": "dnd_5e_2014",
        "players": [{ "id": "hero", "name": "Мирель", "character": "Мирель", "hp": 30, "maxHp": 30, "x": 1, "y": 1, "inventory": [] }],
        "enemies": [], "actors": [],
        "scene": { "turn": 40, "title": location, "location": location, "location_id": format!("place:{location}") },
        "adventure": { "history": history },
        "social": {
            "npcs": [
                npc("ares", "Король Арес", "король Валедора", &place("ares", "Штормберг")),
                npc("ivara", "Маршал Ивара Тейн", "командующая гарнизоном", &place("ivara", "Штормберг")),
                npc("oren", "Орен Фаль", "хранитель архива", &place("oren", "Штормберг")),
                npc("lars", "Ларс", "перевозчик", &place("lars", "Митглайд")),
                npc("toban", "Тобан", "мельник", &place("toban", "Редстоуновка")),
                npc("mira", "Мира", "торговка", &place("mira", "Обсидиановый перевал")),
            ],
            "conversations": conversations,
            "promises": [
                { "id": "promise:ares", "npc_id": "ares", "hero_id": "hero", "direction": "party_to_npc", "text": "вернуться с головой дракона", "status": "open", "due_hint": "", "visibility": "party" },
                { "id": "promise:lars", "npc_id": "lars", "hero_id": "hero", "direction": "party_to_npc", "text": "молчать о ночных лодках", "status": "broken", "due_hint": "", "visibility": "party" },
                { "id": "promise:mira", "npc_id": "mira", "hero_id": "hero", "direction": "party_to_npc", "text": "принести горные травы", "status": "fulfilled", "due_hint": "", "visibility": "party" },
            ],
            "relationships": [],
        },
        "worldMemory": {
            "entities": [{ "id": "entity:halvar", "name": "Дозорный Хальвар", "kind": "npc" }],
            "facts": [
                { "id": "fact:scale", "subject_id": "entity:gate", "subject": "Ворота заставы", "predicate": "discovery", "summary": "В пепле у ворот лежит чешуйка красного дракона с клеймом-печатью.", "status": "active", "visibility": "party" },
                { "id": "fact:halvar", "subject_id": "entity:halvar", "predicate": "died", "summary": "Дозорный Хальвар погиб при налёте.", "status": "active", "visibility": "party" },
                { "id": "fact:secret", "subject_id": "entity:gate", "predicate": "gm_secret", "summary": "Ворота открыл человек Ивары.", "status": "active", "visibility": "gm_only" },
            ],
            "summaries": summaries, "quests": [], "threads": [], "relationships": [], "epistemic_claims": [], "knowledge_ledger": [],
        },
        "world_deeds": { "deeds": [
            { "id": "deed:theft", "kind": "theft", "actor_ids": ["hero"], "actor_names": ["Мирель"], "subject": "кошель торговца", "location_id": "place:Митглайд", "location_name": "Митглайд", "witness_ids": ["lars"], "summary": "Мирель украла кошель у торговца на рынке, и это видели." },
            { "id": "deed:fight", "kind": "violence", "actor_ids": ["hero"], "actor_names": ["Мирель"], "subject": "мельник Тобан", "location_id": "place:Редстоуновка", "location_name": "Редстоуновка", "witness_ids": [], "summary": "Мирель ударила мельника Тобана при всех." },
        ] },
        "mechanics": { "conditions": {}, "active_effects": [], "combat": { "active": false, "round": 0, "initiative": [], "active_index": 0, "action_economy": {} } },
    })
}

struct Probe {
    /// Что говорит игрок.
    text: &'static str,
    location: &'static str,
    present: &'static [&'static str],
    /// Слова, которые должны прозвучать в припомненном; пусто — вспоминать нечего.
    expect: &'static [&'static str],
}

const PROBES: [Probe; 12] = [
    Probe { text: "Кланяюсь королю и спрашиваю о нашем уговоре", location: "Штормберг", present: &["ares"], expect: &["головой дракона"] },
    Probe { text: "Здороваюсь с хранителем архива", location: "Штормберг", present: &["oren"], expect: &["оскорбление", "лжецом"] },
    Probe { text: "Вспоминаю, что перевозчик говорил про лодки и сигнальный огонь", location: "Обсидиановый перевал", present: &[], expect: &["лодки"] },
    Probe { text: "Что было сказано в донесении с заставы про засов?", location: "Обсидиановый перевал", present: &[], expect: &["засов цел"] },
    // В Митглайде живёт Ларс: вспомнить можно и кражу на рынке, и нарушенное ему слово.
    Probe { text: "Иду на рынок за припасами", location: "Митглайд", present: &[], expect: &["украла кошель", "молчать о ночных лодках"] },
    Probe { text: "Достаю чешуйку дракона и рассматриваю клеймо", location: "Обсидиановый перевал", present: &[], expect: &["чешуйка"] },
    Probe { text: "Думаю о пленном налётчике, которого мы пощадили", location: "Обсидиановый перевал", present: &[], expect: &["пощадил"] },
    Probe { text: "Рассказываю спутникам о мельнице и стрижах в клетке", location: "Обсидиановый перевал", present: &[], expect: &["стриж"] },
    Probe { text: "Подхожу к перевозчику", location: "Митглайд", present: &["lars"], expect: &["молчать о ночных лодках"] },
    Probe { text: "Поминаю дозорного Хальвара добрым словом", location: "Обсидиановый перевал", present: &[], expect: &["Хальвар"] },
    // Вспоминать нечего: ложной памяти быть не должно.
    Probe { text: "Проверяю подпругу и поправляю плащ", location: "Сторожевой брод", present: &[], expect: &[] },
    Probe { text: "Сажусь у костра и молчу", location: "Сторожевой брод", present: &[], expect: &[] },
];

/// Фокус памяти рассказчика для пробы: `recall` — с припоминанием или без.
fn focus_for(probe: &Probe, recall: bool) -> Option<Value> {
    let state = campaign(probe.location, probe.present);
    let viewer = json!({ "playerId": "hero", "isPartyMember": true });
    let mut story = narration_story_context(&state, &viewer, &[]).expect("контекст истории");
    if recall {
        attach_recalled(&mut story, &state, probe.text, &[]);
    }
    let brief = json!({ "known_environment": { "scene": { "title": probe.location, "location": probe.location, "objective": "" }, "story_context": story }, "player_intent": { "action": probe.text } });
    narrator_memory_focus(&brief)
}

fn hit(probe: &Probe, focus: Option<&Value>) -> bool {
    let told = focus.map(|focus| format!("{} {}", focus["label"].as_str().unwrap_or(""), focus["cue"].as_str().unwrap_or(""))).unwrap_or_default();
    if probe.expect.is_empty() {
        return focus.is_none();
    }
    let told = told.to_lowercase();
    probe.expect.iter().any(|needle| told.contains(&needle.to_lowercase()))
}

#[test]
fn narrator_recalls_the_whole_campaign_not_the_last_two_scenes() {
    let mut before = 0;
    let mut after = 0;
    let mut misses = Vec::new();
    for probe in &PROBES {
        let old = focus_for(probe, false);
        let new = focus_for(probe, true);
        before += usize::from(hit(probe, old.as_ref()));
        if hit(probe, new.as_ref()) {
            after += 1;
        } else {
            misses.push(format!("«{}» → {}", probe.text, new.map_or("ничего".to_string(), |focus| focus["cue"].to_string())));
        }
    }
    println!("припоминание: до {before} из {}, после {after} из {}", PROBES.len(), PROBES.len());
    assert!(after == PROBES.len(), "после: {after} из {}; промахи:\n{}", PROBES.len(), misses.join("\n"));
    assert!(before <= 4, "до: {before} — замер перестал различать «до» и «после»");
}

#[test]
fn nothing_private_or_from_this_very_turn_is_recalled() {
    let state = campaign("Штормберг", &["ivara"]);
    let viewer = json!({ "playerId": "hero", "isPartyMember": true });
    // Тайна ведущего о воротах отряду не видна — и не вспоминается.
    let mut story = narration_story_context(&state, &viewer, &[]).expect("контекст истории");
    attach_recalled(&mut story, &state, "Кто открыл ворота заставы изнутри?", &[]);
    let told = story["recalled"].to_string();
    assert!(!told.contains("человек Ивары"), "{told}");
    // Разговор этого же хода — не воспоминание.
    let fresh = json!({ "event_type": "NpcConversationRecorded", "payload": { "conversation": { "id": "conversation:3", "npc_id": "ivara" } } });
    let mut story = narration_story_context(&state, &viewer, &[fresh.clone()]).expect("контекст истории");
    attach_recalled(&mut story, &state, "Что было в донесении с Пепельной заставы?", &[fresh]);
    assert!(!story["recalled"].to_string().contains("conversation:3"), "{}", story["recalled"]);
    // Без повода ключа нет вовсе.
    let quiet = campaign("Сторожевой брод", &[]);
    let mut story = narration_story_context(&quiet, &viewer, &[]).expect("контекст истории");
    attach_recalled(&mut story, &quiet, "Сажусь у костра и молчу", &[]);
    assert!(story.get("recalled").is_none());
}
