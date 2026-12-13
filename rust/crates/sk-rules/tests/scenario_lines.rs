//! Развилка Ломара механикой (план Асстохана, 5.1) через Rules Engine: три
//! исхода — «отговорён», «барьер сломан», «побеждён» — дают три разных
//! состояния мира (лавовый ход, срок оберега, факты леса и башни, награда,
//! уход мага). Исход пишется один раз и переживает replay; кампания без
//! реестра `scenario_lines` живёт по-старому. Эталона JS у правила нет — оно
//! появилось на Rust. Ответ HTTP, проекция и перезапуск — контракт
//! `test/lomar-fork-api.test.mjs`.

use serde_json::{json, Value};
use sk_attention::scenario_attention::scenario_finale_tactics;
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;
use sk_scenario::campaign_scenario::apply_scenario_map_reveals;
use sk_scenario::line_outcomes::{lomar_outcome, SCENARIO_LINES_KEY, SCENARIO_LINE_RESOLVED_EVENT};
use sk_scenario::scenario_lines::{lomar_hidden_route_open, lomar_ward_rounds};
use sk_story::campaign_dialogues::{dialogue_option_for_utterance, scene_dialogues_for_viewer};

/// Кость d20 всегда выпадает наибольшей: проверка Убеждения проходит.
struct Highest;

impl Rng for Highest {
    fn randint(&mut self, _minimum: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(maximum)
    }
}

const LOMAR: &str = "astohan-lomar";
const TOWER: &str = "astohan-lomar-tower";
const HEART: &str = "astohan-eldrin-heart";
const CAVE: &str = "astohan-smugglers-cave";
const LAIR: &str = "astohan-vulkanis-brazier";
const CLUE_PREFIX: &str = "fact:secret:scenario:astohan-dragon-hunt:";

/// Кампания Асстохана: отряд у `location_id` («Башня Ломара» — `place`).
fn astohan(location_id: &str, place: &str) -> Value {
    json!({
        "sessionCode": "LOMAR", "campaign": "Охота на Саргата", "partyMemberIds": ["hero"], "activePlayerId": "hero",
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0",
        "campaignConcept": { "campaign_mode": "adventure", "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
        "players": [{ "id": "hero", "name": "Борен", "character": "Борен", "hp": 20, "maxHp": 20, "armor": 14, "x": 1, "y": 1, "inventory": [] }],
        "enemies": [],
        "scene": { "turn": 1, "title": place, "location": place, "location_id": location_id },
        "social": { "npcs": [
            { "id": LOMAR, "name": "Ломар", "role": "чародей", "location": place, "location_id": location_id, "available": true, "public_summary": "Бледный чародей в сине-зелёной мантии." },
        ] },
        "worldMemory": { "facts": [], "knowledge_revealed": [] },
        "engine_mode": "enforce",
    })
}

/// Герой выслушал хранителя. В журнале `KnowledgeRevealed` слушателя задаёт `hero_id`.
fn knowing(mut state: Value, clues: &[&str]) -> Value {
    let revealed: Vec<Value> = clues.iter().map(|clue| json!({ "fact_id": format!("{CLUE_PREFIX}{clue}"), "hero_id": "hero" })).collect();
    state["worldMemory"]["knowledge_revealed"] = json!(revealed);
    state
}

/// Разговор с Ломаром уже поставил флаги `flags`.
fn with_flags(mut state: Value, flags: &[&str]) -> Value {
    state["dialogues"] = json!({ "astohan-lomar": { "flags": flags, "chosen": {}, "attempted": {}, "granted": [] } });
    state
}

/// Ломар против отряда: бой у башни, у мага `hp` хитов.
fn fighting_lomar(hp: i64) -> Value {
    let mut state = astohan(TOWER, "Башня Ломара");
    state["enemies"] = json!([{ "id": LOMAR, "name": "Ломар", "hp": hp, "maxHp": 96, "armor": 15, "x": 3, "y": 1, "type": "enemy" }]);
    state
}

fn hero() -> Value {
    json!({ "allowedActorIds": ["hero"] })
}

fn gm() -> Value {
    json!({ "isDirector": true, "isAdmin": true, "allowedActorIds": ["hero"] })
}

fn resolve(command: &Value, state: &Value, context: Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(Highest, "lomar"));
    let mut uuid = sequence_uuids("lomar");
    match api::resolve_command(command, state, &mut dice, &Context::from_json(&context), &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => Err("команда не ждёт решения".into()),
        Err(error) => Err(error.to_string()),
    }
}

fn events_of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|event| event["event_type"] == kind).collect()
}

fn dissuade() -> Value {
    json!({ "command_type": "ChooseDialogueOption", "command_id": "talk-lomar", "actor_id": "hero", "npc_id": LOMAR, "option_id": "dissuade" })
}

fn break_barrier(id: &str) -> Value {
    json!({ "command_type": "ResolveScenarioLine", "command_id": id, "actor_id": "hero", "line_id": "lomar", "choice": "break_barrier" })
}

fn damage(amount: i64) -> Value {
    json!({ "command_type": "ApplyDamage", "command_id": "strike-lomar", "actor_id": "hero", "target_id": LOMAR, "amount": amount, "damage_type": "slashing", "house_rule_id": "test:damage" })
}

fn condition(name: &str) -> Value {
    json!({ "command_type": "AddCondition", "command_id": format!("lomar-{name}"), "actor_id": "hero", "target_id": LOMAR, "condition": name, "house_rule_id": "test:condition" })
}

/// Записанный исход и его факты после replay.
fn settled(state: &Value, events: &[Value]) -> Value {
    let after = replay_events(state, events).expect("replay");
    assert_eq!(after, replay_events(state, events).expect("replay повтором"), "replay детерминирован");
    after
}

fn party_facts(state: &Value) -> Vec<Value> {
    state["worldMemory"]["facts"].as_array().cloned().unwrap_or_default().into_iter().filter(|fact| fact["id"].as_str().is_some_and(|id| id.starts_with("fact:scenario-line:lomar:"))).collect()
}

/// Карта с лавовым ходом: дорога пещера → Жаровня ещё не найдена.
fn lava_map() -> Value {
    json!({
        "locations": [
            { "id": CAVE, "name": "Пещера Чёрного Эха", "known": false },
            { "id": LAIR, "name": "Жаровня Вулканиса", "known": false },
            { "id": "astohan-redstone", "name": "Редстоуновка", "known": true },
        ],
        "routes": [
            { "from": "astohan-redstone", "to": CAVE, "discovered": false },
            { "from": CAVE, "to": LAIR, "discovered": false },
        ],
    })
}

fn lava_road_open(state: &Value) -> bool {
    let map = apply_scenario_map_reveals(state, &lava_map());
    map["routes"].as_array().into_iter().flatten().any(|route| route["from"] == CAVE && route["to"] == LAIR && route["discovered"] != false)
}

#[test]
fn dissuading_lomar_after_the_tree_story_keeps_the_forest_and_opens_the_lava_path() {
    let state = knowing(astohan(TOWER, "Башня Ломара"), &["eldrin-story"]);
    let events = resolve(&dissuade(), &state, hero()).expect("разговор проходит");
    let resolved = events_of(&events, SCENARIO_LINE_RESOLVED_EVENT);
    assert_eq!(resolved.len(), 1, "{events:#?}");
    assert_eq!(resolved[0]["payload"]["outcome"], "dissuaded");
    assert_eq!(resolved[0]["visibility"], "party");
    assert!(events_of(&events, "NpcSocialProfileUpserted").is_empty() && events_of(&events, "ItemGranted").is_empty(), "маг остаётся, награды нет");
    let after = settled(&state, &events);
    assert_eq!(lomar_outcome(&after), Some("dissuaded"));
    assert_eq!(lomar_hidden_route_open(&after), Some(true));
    assert_eq!(lomar_ward_rounds(&after), Some(10), "оберег — на минуту");
    let facts = party_facts(&after);
    assert_eq!(facts.len(), 2, "факты леса и башни: {facts:#?}");
    assert!(facts.iter().all(|fact| fact["visibility"] == "party" && fact["predicate"] == "lore"));
    assert!(lava_road_open(&after), "лавовый ход открыт даже без улики о нём");
    let map = apply_scenario_map_reveals(&after, &lava_map());
    assert!(map["routes"].as_array().into_iter().flatten().any(|route| route["to"] == CAVE && route["discovered"] != false), "и дорога к пещере, где ход начинается");
    assert!(map["locations"].as_array().into_iter().flatten().filter(|place| place["id"] == CAVE || place["id"] == LAIR).all(|place| place["known"] != false));

    // Без истории Древа вариант не предложен, и исхода нет.
    let blind = astohan(TOWER, "Башня Ломара");
    assert!(resolve(&dissuade(), &blind, hero()).expect_err("варианта нет").contains("DIALOGUE_OPTION_UNAVAILABLE"));
}

#[test]
fn only_a_listener_or_a_hero_with_a_shared_discovery_can_dissuade_lomar() {
    let mut state = knowing(astohan(TOWER, "Башня Ломара"), &["eldrin-story"]);
    state["players"].as_array_mut().unwrap().push(json!({
        "id": "ally", "name": "Лада", "character": "Лада", "hp": 20, "maxHp": 20, "x": 2, "y": 1
    }));
    state["partyMemberIds"] = json!(["hero", "ally"]);
    let entry = &mut state["worldMemory"]["knowledge_revealed"][0];
    entry["entity_id"] = json!("ally");
    let fact_id = entry["fact_id"].clone();
    let option = |state: &Value, id: &str| {
        let view = scene_dialogues_for_viewer(state, Some(&json!(id)));
        view[LOMAR]["options"].as_array().expect("меню Ломара").iter()
            .find(|item| item["id"] == "dissuade").map(|item| item["label"].as_str().unwrap().to_owned())
    };
    let label = option(&state, "hero").expect("слушатель знает историю");
    let ask = |state: &Value, id: &str| dialogue_option_for_utterance(state, LOMAR, id, &label);
    assert_eq!(ask(&state, "hero"), Some(Some("dissuade")));
    let mut command = dissuade();
    command["actor_id"] = json!("ally");
    let choose = |state: &Value| resolve(&command, state, party(&["ally"]));

    // Ни чужая запись, ни запись без слушателя не дают права на реплику.
    let assert_locked = |state: &Value| {
        assert_eq!(option(state, "ally"), None);
        assert_eq!(ask(state, "ally"), Some(None));
        assert!(choose(state).expect_err("Лада не слышала рассказ").contains("DIALOGUE_OPTION_UNAVAILABLE"));
    };
    assert_locked(&state);
    state["worldMemory"]["knowledge_revealed"][0].as_object_mut().unwrap().remove("hero_id");
    assert_locked(&state);

    state["worldMemory"]["facts"] = json!([{
        "id": "found", "predicate": "discovery", "supersedes_fact_id": fact_id, "visibility": "party"
    }]);
    assert_eq!(option(&state, "ally"), Some(label.clone()));
    assert_eq!(ask(&state, "ally"), Some(Some("dissuade")));
    let events = choose(&state).expect("отряд нашёл улику");
    assert_eq!(lomar_outcome(&settled(&state, &events)), Some("dissuaded"));
}

#[test]
fn breaking_the_barrier_for_lomar_closes_the_lava_path_and_sends_him_away() {
    let at_heart = with_flags(astohan(HEART, "Сердце Элдрина"), &["lomar-offer", "lomar-pact"]);
    // Маг уже ушёл к Сердцу ждать, профиль у него свой — уход сцены его читает.
    let events = resolve(&break_barrier("break-1"), &at_heart, hero()).expect("барьер ломается");
    let resolved = events_of(&events, SCENARIO_LINE_RESOLVED_EVENT);
    assert_eq!(resolved.len(), 1, "{events:#?}");
    assert_eq!(resolved[0]["payload"]["outcome"], "barrier_broken");
    let after = settled(&at_heart, &events);
    let lomar = after["social"]["npcs"].as_array().into_iter().flatten().find(|npc| npc["id"] == LOMAR).cloned().unwrap_or_default();
    assert_eq!(lomar["available"], false, "маг уходит: {lomar:#?}");
    assert_eq!(lomar_outcome(&after), Some("barrier_broken"));
    assert_eq!(lomar_hidden_route_open(&after), Some(false));
    assert_eq!(lomar_ward_rounds(&after), Some(100), "оберег — на весь бой");
    assert_eq!(party_facts(&after).len(), 2);
    // Ход закрыт даже с уликой о нём: Древо больше не держит дорогу.
    let told = knowing(after.clone(), &["eldrin-lava-path"]);
    assert!(!lava_road_open(&told), "лавовый ход завален");

    // Отказы: без просьбы мага, не у Сердца, второй раз.
    let unasked = astohan(HEART, "Сердце Элдрина");
    assert!(resolve(&break_barrier("break-2"), &unasked, hero()).expect_err("маг не просил").contains("SCENARIO_LINE_NOT_ASKED"));
    let elsewhere = with_flags(astohan(TOWER, "Башня Ломара"), &["lomar-offer", "lomar-pact"]);
    assert!(resolve(&break_barrier("break-3"), &elsewhere, hero()).expect_err("не у Сердца").contains("SCENARIO_LINE_WRONG_PLACE"));
    assert!(resolve(&break_barrier("break-4"), &after, hero()).expect_err("исход уже есть").contains("SCENARIO_LINE_RESOLVED"));
    let stranger = json!({ "allowedActorIds": [] });
    assert!(resolve(&break_barrier("break-5"), &at_heart, stranger).is_err(), "чужой герой барьер не ломает");
}

#[test]
fn lomar_falling_in_battle_or_yielding_defeats_him_but_flight_does_not() {
    let state = fighting_lomar(5);
    let events = resolve(&damage(10), &state, gm()).expect("удар проходит");
    let resolved = events_of(&events, SCENARIO_LINE_RESOLVED_EVENT);
    assert_eq!(resolved.len(), 1, "{events:#?}");
    assert_eq!(resolved[0]["payload"]["outcome"], "defeated");
    let granted = events_of(&events, "ItemGranted");
    assert_eq!(granted.len(), 1, "награда из каталога: {events:#?}");
    assert_eq!(granted[0]["payload"]["item"]["catalog_id"], "srd_5_2_1:ring-of-fire-resistance");
    let after = settled(&state, &events);
    assert_eq!(lomar_outcome(&after), Some("defeated"));
    assert_eq!(lomar_hidden_route_open(&after), Some(true));
    assert_eq!(lomar_ward_rounds(&after), None, "оберега у побеждённого нет — срок каталога");
    let inventory = after["players"][0]["inventory"].as_array().cloned().unwrap_or_default();
    assert!(inventory.iter().any(|item| item["catalog_id"] == "srd_5_2_1:ring-of-fire-resistance"), "{inventory:#?}");

    // Удар, после которого маг ещё стоит, исхода не даёт.
    let scratch = resolve(&damage(2), &state, gm()).expect("удар проходит");
    assert!(events_of(&scratch, SCENARIO_LINE_RESOLVED_EVENT).is_empty());

    // Сдался — пленён: побеждён. Бежал — линия открыта, маг ещё вернётся.
    let yielded = resolve(&condition("surrendered"), &state, gm()).expect("сдаётся");
    assert_eq!(events_of(&yielded, SCENARIO_LINE_RESOLVED_EVENT).first().map(|event| event["payload"]["outcome"].clone()), Some(json!("defeated")), "{yielded:#?}");
    let fled = resolve(&condition("fled"), &state, gm()).expect("бежит");
    assert!(events_of(&fled, SCENARIO_LINE_RESOLVED_EVENT).is_empty(), "{fled:#?}");
}

#[test]
fn the_three_outcomes_leave_three_different_worlds() {
    let dissuaded = {
        let state = knowing(astohan(TOWER, "Башня Ломара"), &["eldrin-story"]);
        settled(&state, &resolve(&dissuade(), &state, hero()).expect("разговор"))
    };
    let broken = {
        let state = with_flags(astohan(HEART, "Сердце Элдрина"), &["lomar-offer", "lomar-pact"]);
        settled(&state, &resolve(&break_barrier("break"), &state, hero()).expect("барьер"))
    };
    let defeated = {
        let state = fighting_lomar(5);
        settled(&state, &resolve(&damage(10), &state, gm()).expect("удар"))
    };
    let digest = |state: &Value| {
        let mut facts: Vec<String> = party_facts(state).iter().map(|fact| fact["summary"].as_str().unwrap_or_default().to_string()).collect();
        facts.sort();
        json!({ "route": lomar_hidden_route_open(state), "ward": lomar_ward_rounds(state), "facts": facts, "registry": state[SCENARIO_LINES_KEY]["lomar"]["outcome"] })
    };
    let worlds = [digest(&dissuaded), digest(&broken), digest(&defeated)];
    assert_ne!(worlds[0], worlds[1]);
    assert_ne!(worlds[1], worlds[2]);
    assert_ne!(worlds[0], worlds[2]);
}

#[test]
fn an_outcome_is_written_once_even_if_the_journal_carries_a_second_one() {
    let state = knowing(astohan(TOWER, "Башня Ломара"), &["eldrin-story"]);
    let events = resolve(&dissuade(), &state, hero()).expect("разговор");
    let after = settled(&state, &events);
    // Чужая запись исхода в журнале (сбой или правка руками) прежний не переписывает.
    let second = json!({ "event_type": SCENARIO_LINE_RESOLVED_EVENT, "event_id": "scenario-line:lomar:forged", "visibility": "party", "target_ids": [LOMAR], "payload": { "schema_version": 1, "line_id": "lomar", "outcome": "barrier_broken" } });
    let forged = replay_events(&after, &[second]).expect("replay");
    assert_eq!(lomar_outcome(&forged), Some("dissuaded"));
    // Тот же разговор с победой над магом после — тоже не второй исход.
    let mut later = after.clone();
    later["enemies"] = json!([{ "id": LOMAR, "name": "Ломар", "hp": 5, "maxHp": 96, "armor": 15, "x": 3, "y": 1, "type": "enemy" }]);
    let strike = resolve(&damage(10), &later, gm()).expect("удар");
    assert!(events_of(&strike, SCENARIO_LINE_RESOLVED_EVENT).is_empty(), "{strike:#?}");
}

#[test]
fn a_campaign_without_the_registry_keeps_the_old_finale_and_map() {
    // Логово: отряд пришёл из пещеры контрабандистов, счёт внимания средний.
    let lair = |registry: Option<&str>| {
        let mut state = astohan(LAIR, "Жаровня Вулканиса");
        state["adventure"] = json!({ "history": [{ "location_id": CAVE }] });
        state["scenario_attention"] = json!({ "value": 4 });
        if let Some(outcome) = registry {
            state[SCENARIO_LINES_KEY] = json!({ "schema_version": 1, "lomar": { "outcome": outcome } });
        }
        state
    };
    let boss = vec!["astohan-sargat".to_string()];
    let old = scenario_finale_tactics(&lair(None), &boss).expect("тайный ход по-старому");
    assert_eq!((old.surprise, old.reason), ("enemies", "hidden-route"));
    let open = scenario_finale_tactics(&lair(Some("dissuaded")), &boss).expect("ход открыт");
    assert_eq!((open.surprise, open.reason), ("enemies", "hidden-route"), "открытый ход — та же одна внезапность, второй нет");
    assert!(scenario_finale_tactics(&lair(Some("barrier_broken")), &boss).is_none(), "заваленный ход внезапности не даёт");
    // Низкий счёт внимания — своя внезапность, исход линии её не трогает.
    let mut quiet = lair(Some("barrier_broken"));
    quiet["scenario_attention"] = json!({ "value": 1 });
    assert_eq!(scenario_finale_tactics(&quiet, &boss).map(|tactics| tactics.reason), Some("attention-low"));

    // Карта старой кампании: ход открывает только улика, как раньше.
    let plain = astohan("astohan-redstone", "Редстоуновка");
    assert_eq!(lomar_hidden_route_open(&plain), None);
    assert!(!lava_road_open(&plain));
    assert!(lava_road_open(&knowing(plain.clone(), &["eldrin-lava-path"])));
    // Старый журнал без событий развилки реестра не заводит.
    let normalized = sk_rules::normalize::normalize_campaign_state(&plain).expect("нормализация");
    assert!(normalized.get(SCENARIO_LINES_KEY).is_none());
}

#[test]
fn the_registry_survives_normalization_and_the_snapshot_shape() {
    let state = knowing(astohan(TOWER, "Башня Ломара"), &["eldrin-story"]);
    let after = settled(&state, &resolve(&dissuade(), &state, hero()).expect("разговор"));
    let normalized = sk_rules::normalize::normalize_campaign_state(&after).expect("нормализация");
    assert_eq!(normalized[SCENARIO_LINES_KEY], after[SCENARIO_LINES_KEY], "нормализация реестр не трогает");
    assert_eq!(sk_rules::normalize::normalize_campaign_state(&normalized).expect("повтор"), normalized, "неподвижная точка");
    sk_rules::schema::shape::check_campaign_state(&normalized).expect("снимок с реестром проходит форму");
    let mut without = normalized.clone();
    without.as_object_mut().expect("объект").shift_remove(SCENARIO_LINES_KEY);
    sk_rules::schema::shape::check_campaign_state(&without).expect("снимок без реестра проходит форму");
}

#[test]
fn the_ward_lasts_a_minute_when_dissuaded_and_the_whole_fight_when_the_barrier_broke() {
    let ward = sk_items::item_catalog::materialize_catalog_item("scenario_astohan:lomar-ward", Some(&json!({ "quantity": 1, "origin": "gifted" })));
    let with_ward = |mut state: Value| {
        let mut item = ward.clone();
        item["id"] = json!("ward-1");
        state["players"][0]["inventory"] = json!([item]);
        state
    };
    let burn = json!({ "command_type": "UseItem", "command_id": "burn-ward", "actor_id": "hero", "target_id": "hero", "item_id": "ward-1" });
    let rounds = |state: &Value| -> String {
        let events = resolve(&burn, state, hero()).unwrap_or_else(|error| panic!("оберег сжигается: {error}"));
        let added = events_of(&events, "ConditionAdded").into_iter().find(|event| event["payload"]["condition"] == "lomar-ward").cloned().unwrap_or_else(|| panic!("{events:#?}"));
        added["payload"]["duration"].as_str().unwrap_or_default().to_string()
    };
    let plain = with_ward(astohan(TOWER, "Башня Ломара"));
    assert_eq!(rounds(&plain), "rounds:10", "без исхода — срок каталога");
    let talked = {
        let state = knowing(astohan(TOWER, "Башня Ломара"), &["eldrin-story"]);
        with_ward(settled(&state, &resolve(&dissuade(), &state, hero()).expect("разговор")))
    };
    assert_eq!(rounds(&talked), "rounds:10");
    let broken = {
        let state = with_flags(astohan(HEART, "Сердце Элдрина"), &["lomar-offer", "lomar-pact"]);
        with_ward(settled(&state, &resolve(&break_barrier("break"), &state, hero()).expect("барьер")))
    };
    assert_eq!(rounds(&broken), "rounds:100");
}

#[test]
fn line_rewards_come_from_the_item_catalog() {
    let state = astohan(TOWER, "Башня Ломара");
    for outcome in sk_scenario::line_outcomes::LOMAR_OUTCOMES {
        let rules = sk_scenario::scenario_lines::lomar_outcome_rules(&state, outcome).unwrap_or_else(|| panic!("исход {outcome} в данных"));
        if let Some(catalog_id) = rules["reward"]["catalog_id"].as_str() {
            assert!(sk_items::item_catalog::catalog_item(catalog_id).is_some(), "{outcome}: {catalog_id} — запись каталога");
        }
    }
    // Факты исхода проходят онтологию мира: предание (`lore`) о месте.
    for fact in [json!({ "subject_id": "astohan-wild-forest", "predicate": "lore" })] {
        assert_eq!(sk_society::world_ontology::ontology_violation("fact", fact["predicate"].as_str().unwrap_or_default(), "location"), None, "{fact}");
    }
}

// --- Р17: слом барьера решением отряда ----------------------------------------

fn propose(id: &str, actor: &str) -> Value {
    json!({ "command_type": "ProposeScenarioLine", "command_id": id, "actor_id": actor, "line_id": "lomar", "choice": "break_barrier" })
}

/// Сердце Элдрина, маг просил; в отряде `heroes`.
fn at_heart_with(heroes: &[&str]) -> Value {
    let mut state = with_flags(astohan(HEART, "Сердце Элдрина"), &["lomar-offer", "lomar-pact"]);
    let template = state["players"][0].clone();
    let players: Vec<Value> = heroes
        .iter()
        .enumerate()
        .map(|(index, id)| {
            let mut hero = template.clone();
            hero["id"] = json!(id);
            hero["name"] = json!(format!("Герой {id}"));
            hero["character"] = hero["name"].clone();
            hero["x"] = json!(1 + index as i64);
            hero
        })
        .collect();
    state["players"] = json!(players);
    state["partyMemberIds"] = json!(heroes);
    state
}

fn party(heroes: &[&str]) -> Value {
    json!({ "allowedActorIds": heroes, "scenarioTreatyNow": 1000 })
}

fn vote_events(state: &Value, hero: &str, option: &str) -> Vec<Value> {
    let interaction = state["agentInteraction"]["id"].clone();
    let cast = sk_memory::party_decision::resolve_party_vote(state, &json!({ "interactionId": interaction, "heroId": hero, "optionId": option })).expect("голос принят");
    cast["events"].as_array().cloned().unwrap_or_default()
}

/// Голос героя `hero` за `option`, применённый к состоянию.
fn vote(state: &Value, hero: &str, option: &str) -> Value {
    settled(state, &vote_events(state, hero, option))
}

fn execute_with(state: &Value, context: Value) -> Result<Vec<Value>, String> {
    let command = json!({ "command_type": "ResolveScenarioLineDecision", "command_id": "line-decision", "interaction_id": state["agentInteraction"]["id"] });
    resolve(&command, state, context)
}

fn execute(state: &Value) -> Result<Vec<Value>, String> {
    execute_with(state, json!({ "isDirector": true }))
}

#[test]
fn a_lone_hero_breaks_the_barrier_after_answering_a_one_vote_decision() {
    let state = at_heart_with(&["hero"]);
    let events = resolve(&propose("ask-1", "hero"), &state, party(&["hero"])).expect("предложение принято");
    assert_eq!(events.len(), 1, "{events:#?}");
    assert_eq!(events[0]["event_type"], "PartyDecisionOpened");
    let open = settled(&state, &events);
    let card = &open["agentInteraction"];
    assert_eq!(card["scenarioLine"], json!({ "schemaVersion": 1, "actorId": "hero", "lineId": "lomar", "choice": "break_barrier" }));
    assert_eq!(card["requiredVotes"], 1, "один голос: {card:#?}");
    assert_eq!(card["description"], "Ломар просит разорвать связь барьера Древа с лесом. Барьер не восстановить. Ломаете?");
    assert_eq!(lomar_outcome(&open), None, "до ответа исхода нет");
    // Пока решение открыто, второе предложение и исполнение — отказ.
    assert!(resolve(&propose("ask-2", "hero"), &open, party(&["hero"])).expect_err("решение уже открыто").contains("PARTY_DECISION_CONFLICT"));
    assert!(execute(&open).expect_err("решение не завершено").contains("PARTY_DECISION_REQUIRED"));

    let answer = vote_events(&open, "hero", "break_barrier");
    let answered = settled(&open, &answer);
    assert_eq!(answered["agentInteraction"]["status"], "resolved");
    // Исполняет только сервер: ведущий и игрок — отказ.
    assert!(execute_with(&answered, json!({ "isAdmin": true, "allowedActorIds": ["hero"] })).expect_err("ведущий не исполняет").contains("PARTY_DECISION_FORBIDDEN"));
    assert!(execute_with(&answered, hero()).expect_err("игрок не исполняет").contains("PARTY_DECISION_FORBIDDEN"));
    let done = execute(&answered).expect("решение исполняется");
    let resolved = events_of(&done, SCENARIO_LINE_RESOLVED_EVENT);
    assert_eq!(resolved.len(), 1, "{done:#?}");
    assert_eq!(resolved[0]["payload"]["outcome"], "barrier_broken");
    assert_eq!(resolved[0]["payload"]["party_decision_id"], answered["agentInteraction"]["id"]);
    assert_eq!(resolved[0]["actor_id"], "hero");
    let consumed = events_of(&done, "PartyDecisionConsumed");
    assert_eq!(consumed.len(), 1);
    assert_eq!(consumed[0]["house_rule_id"], "skazanie:scenario-line-decision:v1");
    let after = settled(&answered, &done);
    assert_eq!(lomar_outcome(&after), Some("barrier_broken"));
    assert!(after["agentInteraction"].is_null(), "карточка закрыта: {:#?}", after["agentInteraction"]);
    assert_eq!(lomar_hidden_route_open(&after), Some(false));
    // Тот же мир, что у прямой команды ведущего: факты, оберег, уход мага.
    let direct = settled(&state, &resolve(&break_barrier("direct"), &state, gm()).expect("барьер"));
    assert_eq!(party_facts(&after).len(), party_facts(&direct).len());
    assert_eq!(lomar_ward_rounds(&after), lomar_ward_rounds(&direct));
    // Replay всего пути сходится.
    let mut all = events.clone();
    all.extend(answer);
    all.extend(done);
    assert_eq!(settled(&state, &all), after);
}

#[test]
fn two_of_three_cannot_break_the_barrier() {
    let heroes = ["hero", "ally", "third"];
    let state = at_heart_with(&heroes);
    let open = settled(&state, &resolve(&propose("ask", "hero"), &state, party(&heroes)).expect("предложение"));
    assert_eq!(open["agentInteraction"]["requiredVotes"], 3);
    let two = vote(&vote(&open, "hero", "break_barrier"), "ally", "break_barrier");
    assert_eq!(two["agentInteraction"]["status"], "open");
    let split = vote(&two, "third", "decline");
    assert!(execute(&split).expect_err("единогласия нет").contains("PARTY_DECISION_REQUIRED"));
    let all = vote(&split, "third", "break_barrier");
    let done = execute(&all).expect("все согласны");
    assert_eq!(lomar_outcome(&settled(&all, &done)), Some("barrier_broken"));
}

#[test]
fn two_heroes_break_the_barrier_only_together_and_a_refusal_leaves_the_line_open() {
    let state = at_heart_with(&["hero", "ally"]);
    let open = settled(&state, &resolve(&propose("ask", "ally"), &state, party(&["hero", "ally"])).expect("предложение"));
    assert_eq!(open["agentInteraction"]["requiredVotes"], 2, "{:#?}", open["agentInteraction"]);
    let one = vote(&open, "ally", "break_barrier");
    assert_eq!(one["agentInteraction"]["status"], "open", "одного голоса мало");
    let both = vote(&one, "hero", "break_barrier");
    let done = execute(&both).expect("исполнение");
    assert_eq!(events_of(&done, SCENARIO_LINE_RESOLVED_EVENT)[0]["actor_id"], "ally", "ломает предложивший");
    assert_eq!(lomar_outcome(&settled(&both, &done)), Some("barrier_broken"));

    // Оба против — исхода нет, линия открыта, можно предложить снова.
    let declined = vote(&vote(&open, "ally", "decline"), "hero", "decline");
    let done = execute(&declined).expect("отказ исполняется");
    assert!(events_of(&done, SCENARIO_LINE_RESOLVED_EVENT).is_empty(), "{done:#?}");
    assert_eq!(events_of(&done, "PartyDecisionConsumed")[0]["payload"]["resolved_option_id"], "decline");
    let after = settled(&declined, &done);
    assert_eq!(lomar_outcome(&after), None);
    assert!(resolve(&propose("again", "hero"), &after, party(&["hero", "ally"])).is_ok(), "предложить можно снова");
}

#[test]
fn a_proposal_is_refused_where_the_barrier_cannot_be_broken() {
    let elsewhere = with_flags(astohan(TOWER, "Башня Ломара"), &["lomar-offer", "lomar-pact"]);
    assert!(resolve(&propose("p1", "hero"), &elsewhere, hero()).expect_err("не у Сердца").contains("SCENARIO_LINE_WRONG_PLACE"));
    let unasked = astohan(HEART, "Сердце Элдрина");
    assert!(resolve(&propose("p2", "hero"), &unasked, hero()).expect_err("маг не просил").contains("SCENARIO_LINE_NOT_ASKED"));
    let state = at_heart_with(&["hero"]);
    let broken = settled(&state, &resolve(&break_barrier("b"), &state, hero()).expect("барьер"));
    assert!(resolve(&propose("p3", "hero"), &broken, hero()).expect_err("исход есть").contains("SCENARIO_LINE_RESOLVED"));
    assert!(resolve(&propose("p4", "stranger"), &state, json!({ "allowedActorIds": ["stranger"] })).is_err(), "не герой отряда");
    let mut plain = state.clone();
    plain["campaignConcept"] = json!({ "campaign_mode": "adventure" });
    assert!(resolve(&propose("p5", "hero"), &plain, hero()).expect_err("кампания без линии").contains("SCENARIO_LINE_ABSENT"));
    // Ставшее невозможным к исполнению (отряд ушёл от Сердца до подсчёта) — без исхода, с причиной.
    let open = settled(&state, &resolve(&propose("p6", "hero"), &state, party(&["hero"])).expect("предложение"));
    let mut answered = vote(&open, "hero", "break_barrier");
    answered["scene"]["location_id"] = json!(TOWER);
    let done = execute(&answered).expect("исполнение");
    assert!(events_of(&done, SCENARIO_LINE_RESOLVED_EVENT).is_empty(), "{done:#?}");
    let reason = events_of(&done, "PartyDecisionConsumed")[0]["payload"]["unavailable"].clone();
    assert!(reason.as_str().is_some_and(|text| text.contains("Сердца")), "{reason}");
    assert_eq!(lomar_outcome(&settled(&answered, &done)), None);
}
