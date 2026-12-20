//! Сверка `adjudicator` и `party_tactics` с эталонами JS
//! (`fixtures/gen-t2.mjs` → `fixtures/t2.json.gz`): вызовы из тестов JS,
//! боевые состояния корпуса с вариантами и заявки `createPlan`. Плюс
//! свойство «план автотактики принимается движком»: команда шага проходит
//! `validate` Rust-движка на той же технической копии, а исполнение плана
//! (`resolveCommand`/`resolvePlan`, кости `fixedDice(10)`) даёт тот же исход,
//! что у движка JS.

use std::io::Read;
use std::sync::{LazyLock, Mutex};

use serde_json::{json, Value};
use sk_core::js;
use sk_dice::{DiceService, FixedRng};
use sk_rules::context::Context;
use sk_rules::dice_record::ServiceDice;
use sk_rules::pause::Halt;
use sk_rules::resolve::api::{resolve_command, validate, RulesEngine};
use sk_tactics::{adjudicator, party_tactics};

struct Fixture {
    states: Vec<Value>,
    cases: Vec<Value>,
}

static FIXTURE: LazyLock<Fixture> = LazyLock::new(|| {
    let mut text = String::new();
    flate2::read::GzDecoder::new(&include_bytes!("../fixtures/t2.json.gz")[..]).read_to_string(&mut text).expect("эталон gzip");
    let mut root: Value = serde_json::from_str(&text).expect("эталон JSON");
    let states = root.get_mut("states").map(Value::take).and_then(|value| if let Value::Array(items) = value { Some(items) } else { None }).expect("states");
    let cases = root.get_mut("cases").map(Value::take).and_then(|value| if let Value::Array(items) = value { Some(items) } else { None }).expect("cases");
    Fixture { states, cases }
});

/// Аргумент со ссылкой `{ "$state": i }` → само состояние.
fn resolve_ref(value: &Value) -> Value {
    match value {
        Value::Object(map) if map.len() == 1 && map.contains_key("$state") => {
            let index = map.get("$state").and_then(Value::as_u64).expect("индекс состояния") as usize;
            FIXTURE.states[index].clone()
        }
        Value::Object(map) => Value::Object(map.iter().map(|(key, field)| (key.clone(), resolve_ref(field))).collect()),
        other => other.clone(),
    }
}

fn args_of(case: &Value) -> Vec<Value> {
    case.get("a").and_then(Value::as_array).map(|items| items.iter().map(resolve_ref).collect()).unwrap_or_default()
}

fn outcome(result: Result<Value, Halt>) -> Value {
    match result {
        Ok(value) => json!({ "ok": value }),
        Err(Halt::Rule(error)) => json!({ "err": [error.code, error.message] }),
        Err(Halt::Fault(fault)) => json!({ "fault": fault.name }),
    }
}

/// Вызов Rust по имени функции JS.
fn run(f: &str, args: &[Value]) -> Value {
    let arg = |index: usize| args.get(index);
    let id = |index: usize| js::s(arg(index));
    match f {
        "healingTargetFor" => outcome(party_tactics::healing_target_for(&args[0], &id(1)).map(|found| found.unwrap_or(Value::Null))),
        "planHeroTurn" => outcome(party_tactics::plan_hero_turn(&args[0], &id(1)).map(|plan| plan.to_json())),
        "planHeroReaction" => outcome(Ok(party_tactics::plan_hero_reaction(&args[0], arg(1)).to_json())),
        "planHeroCombatCommand" => outcome(party_tactics::plan_hero_combat_command(&args[0], &id(1)).map(|step| step.to_json())),
        "difficultyCategoryFor" => {
            let state = arg(1).cloned().unwrap_or_else(|| json!({}));
            outcome(Ok(Value::String(adjudicator::difficulty_category_for(arg(0).filter(|value| !value.is_null()), &state).into())))
        }
        "createPlan" => {
            let input = arg(0);
            let state = input.and_then(|input| input.get("state")).cloned().unwrap_or(Value::Null);
            let intent = input.and_then(|input| input.get("intent")).filter(|value| !value.is_null());
            let rules = input.and_then(|input| input.get("retrievedRules")).filter(|value| !value.is_null());
            outcome(adjudicator::Adjudicator.create_plan(intent, &state, rules))
        }
        other => panic!("неизвестная функция эталона {other}"),
    }
}

/// Эталон и итог Rust совпадают: `ok` — по тексту `JSON.stringify`, `err` —
/// код и сообщение, `fault` — сам факт ошибки не правила.
fn same(expected: &Value, actual: &Value) -> bool {
    match (expected.get("ok"), actual.get("ok")) {
        (Some(left), Some(right)) => js::stringify(left) == js::stringify(right),
        (None, None) => match (expected.get("err"), actual.get("err")) {
            (Some(left), Some(right)) => left == right,
            (None, None) => expected.get("fault").is_some() && actual.get("fault").is_some(),
            _ => false,
        },
        _ => false,
    }
}

/// Намеренная правка поведения: `SK_FIXTURE_DUMP=<файл>` дописывает в файл
/// ответы Rust разошедшихся случаев (`t2` — решение, `t2-accept` —
/// исполнение нового плана). Ими эталон правится данными
/// (`rust/AGENTS.md` §1).
fn dump_line(line: String) {
    use std::io::Write;
    static LOCK: Mutex<()> = Mutex::new(());
    if let Ok(path) = std::env::var("SK_FIXTURE_DUMP") {
        let _guard = LOCK.lock().expect("замок выгрузки");
        if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
            let _ = writeln!(file, "{line}");
        }
    }
}

fn clip(value: &Value) -> String {
    let text = js::stringify(value);
    text.chars().take(1500).collect()
}

fn check_source(prefix: &str) {
    let mut total = 0;
    let mut failures = Vec::new();
    for (index, case) in FIXTURE.cases.iter().enumerate() {
        let source = js::s(case.get("source"));
        if !source.starts_with(prefix) {
            continue;
        }
        total += 1;
        let f = js::s(case.get("f"));
        let args = args_of(case);
        let actual = run(&f, &args);
        let expected = case.get("o").cloned().unwrap_or(Value::Null);
        if !same(&expected, &actual) {
            dump_line(format!("t2\t{index}\t{}", js::stringify(&actual)));
            if std::env::var_os("SK_FIXTURE_DUMP").is_some()
                && case.get("accept").is_some()
                && matches!(f.as_str(), "planHeroCombatCommand" | "planHeroTurn")
            {
                if let Some(plan) = actual.get("ok") {
                    let accepted = engine_acceptance(&f, &args[0], plan);
                    if case["accept"] != accepted {
                        dump_line(format!("t2-accept\t{index}\t{}", js::stringify(&accepted)));
                    }
                }
            }
            failures.push(format!("#{index} {source} {f}\n  JS:   {}\n  Rust: {}", clip(&expected), clip(&actual)));
        }
    }
    assert!(total > 0, "нет случаев {prefix}");
    assert!(failures.is_empty(), "{} из {total} случаев {prefix} расходятся:\n{}", failures.len(), failures.iter().take(12).cloned().collect::<Vec<_>>().join("\n"));
    eprintln!("{prefix}: {total} случаев совпали");
}

#[test]
fn recorded_js_tests_match() {
    check_source("test:");
}

#[test]
fn corpus_hero_turns_match() {
    check_source("corpus:hero");
}

#[test]
fn corpus_variants_match() {
    check_source("corpus:variant");
}

#[test]
fn corpus_reactions_and_other_turns_match() {
    check_source("corpus:reaction");
    check_source("corpus:other");
}

#[test]
fn adjudicator_plans_match() {
    check_source("plan");
}

#[test]
fn even_sized_target_can_be_reached_and_attacked() {
    // Сова 2×2 за двумя лежащими героями. Из центра любой свободной
    // клетки удар не достаёт даже при свободном подходе к телу.
    let args = args_of(&FIXTURE.cases[10]);
    let mut state = args[0].clone();
    assert_eq!(state["mechanics"]["positions"]["owl"], json!({"x":4,"y":4}));
    let step = party_tactics::plan_hero_combat_command(&state, "fighter").unwrap();
    assert_eq!(step.command["command_type"], "MoveActor", "{:?}", step.command);
    assert!(step.command["combat_point"].is_object());
    assert!(engine_acceptance("planHeroCombatCommand", &state, &step.to_json())["ok"].is_number());
    let mut position = step.command["to"].clone();
    position["combat_point"] = step.command["combat_point"].clone();
    state["mechanics"]["positions"]["fighter"] = position;
    let attack = party_tactics::plan_hero_combat_command(&state, "fighter").unwrap();
    assert_eq!(attack.command["command_type"], "MakeAttack");
    assert_eq!(attack.command["target_id"], "owl");
    // В проекции противника нет ОЗ. При исполнении сервер их знает.
    assert!(state["enemies"][0].get("hp").is_none());
    let resolved = engine_acceptance("planHeroCombatCommand", &technical_copy(&state), &attack.to_json());
    assert!(resolved["ok"].is_number(), "{resolved}");
}

fn dice() -> ServiceDice<DiceService<FixedRng>> {
    ServiceDice::new(DiceService::deterministic(FixedRng(10), "test-roll"))
}

fn accepted(result: Result<usize, Halt>) -> Value {
    match result {
        Ok(count) => json!({ "ok": count }),
        Err(Halt::Rule(error)) => json!({ "err": [error.code, error.message] }),
        Err(_) => json!({ "fault": true }),
    }
}

/// Свойство: каждый план автотактики принимается движком Rust так же, как
/// движком JS, а выбранная команда шага проходит `validate` на технической
/// копии состояния (той, на которой её проверял сам планировщик).
/// В прежнем эталоне маг проходил огненную стену и завершал ход.
/// Теперь первая клетка стены открывает окно до получения урона.
#[test]
fn crossing_fire_interrupts_the_plan_before_end_turn() {
    let case = &FIXTURE.cases[1785];
    let state = &args_of(case)[0];
    let commands = &case["o"]["ok"]["commands"];
    assert_eq!(commands[1]["command_type"], "EndTurn");
    let context = Context::from_json(&json!({ "isDirector": true, "serverAuthoritativeCombat": true, "allowedActorIds": ["mage", "brute"] }));
    let mut engine = RulesEngine { dice: Box::new(dice()), uuid: Box::new(sk_rules::context::sequence_uuids("t2")), terrain_marks: false };
    let result = engine.resolve_plan(&json!({ "proposed_commands": commands }), state, &context).unwrap();
    assert_eq!(result.events.len(), 1);
    let event = &result.events[0];
    assert_eq!(event["event_type"], "ReactionWindowOpened");
    assert_eq!(event["payload"]["trigger"], "spell-area-damage");
    assert_eq!(event["payload"]["actor_id"], "mage");
    assert_eq!(event["payload"]["action_ids"], json!(["cast:absorb-elements"]));
}

#[test]
fn spells_selected_without_enemy_hp_resolve_on_the_full_state() {
    // Вариант без хитов проверяет выбор игрока. Для исполнения сервер
    // располагает полным состоянием этой же сцены.
    for (full, projected) in [(617, 625), (659, 668), (1280, 1286), (1873, 1882)] {
        let original = args_of(&FIXTURE.cases[full]);
        let public = args_of(&FIXTURE.cases[projected]);
        let selected = run("planHeroCombatCommand", &public);
        assert_eq!(selected, run("planHeroCombatCommand", &original), "выбор #{projected}");
        let plan = &selected["ok"];
        assert_eq!(plan["command"]["command_type"], "CastSpell");
        let target = &plan["command"]["target_id"];
        let enemy = public[0]["enemies"].as_array().unwrap().iter().find(|enemy| enemy["id"] == *target).unwrap();
        assert!(enemy.get("hp").is_none() && enemy.get("maxHp").is_none());
        let resolved = engine_acceptance("planHeroCombatCommand", &original[0], plan);
        assert!(resolved["ok"].as_u64().is_some_and(|count| count > 0), "#{projected} на #{full}: {resolved}");
        assert_eq!(engine_acceptance("planHeroCombatCommand", &public[0], plan)["err"][0], "INVALID_SPELL_TARGET");
    }
}

#[test]
fn tactic_plans_are_accepted_by_the_engine() {
    // Исполнение плана движком — самая дорогая часть корпуса: случаи делятся
    // между потоками, итог не зависит от порядка.
    let threads = std::thread::available_parallelism().map_or(4, |count| count.get()).clamp(1, 16);
    let indices: Vec<usize> = (0..FIXTURE.cases.len()).collect();
    let chunk = indices.len().div_ceil(threads).max(1);
    let mut tally = Tally::default();
    std::thread::scope(|scope| {
        let workers: Vec<_> = indices.chunks(chunk).map(|part| scope.spawn(move || {
            let mut local = Tally::default();
            for index in part {
                check_plan(*index, &FIXTURE.cases[*index], &mut local);
            }
            local
        })).collect();
        for worker in workers {
            let local = worker.join().expect("поток проверки");
            tally.checked += local.checked;
            tally.validated += local.validated;
            tally.accepted += local.accepted;
            for (key, count) in local.rejected {
                *tally.rejected.entry(key).or_default() += count;
            }
            tally.failures.extend(local.failures);
        }
    });
    assert!(tally.checked > 0 && tally.validated > 0);
    assert!(tally.failures.is_empty(), "{} расхождений:
{}", tally.failures.len(), tally.failures.iter().take(12).cloned().collect::<Vec<_>>().join("
"));
    eprintln!("планов исполнено движком: {} (приняты обоими движками: {}); команд шага прошли validate: {}; отказы обоих движков: {:?}", tally.checked, tally.accepted, tally.validated, tally.rejected);
}

#[derive(Default)]
struct Tally {
    checked: usize,
    validated: usize,
    accepted: usize,
    rejected: std::collections::BTreeMap<String, usize>,
    failures: Vec<String>,
}

fn check_plan(index: usize, case: &Value, tally: &mut Tally) {
    let f = js::s(case.get("f"));
    if f != "planHeroTurn" && f != "planHeroCombatCommand" {
        return;
    }
    let Some(ok) = case.get("o").and_then(|o| o.get("ok")) else { return };
    let args = args_of(case);
    let state = &args[0];
    if f == "planHeroCombatCommand" {
        let command = ok.get("command").cloned().unwrap_or(Value::Null);
        let reason = js::s(ok.get("reason"));
        let fallback = reason.starts_with("Герой не может") || reason.starts_with("Сейчас ход") || reason.starts_with("Нет безопасной") || reason.starts_with("Реакция:");
        if !fallback {
            let actor_id = js::s(command.get("actor_id"));
            let technical = technical_copy(state);
            // Стенд исполняет эти шаги с metricCombat (combat_lab/runner.rs).
            let context = Context::from_json(&json!({ "serverAuthoritativeCombat": true, "metricCombat": true, "allowedActorIds": [actor_id] }));
            let mut uuid = sk_rules::context::sequence_uuids("t2");
            match validate(&command, &technical, &context, &mut uuid) {
                Ok(_) => tally.validated += 1,
                Err(error) => tally.failures.push(format!("#{index} validate {}: {error}", clip(&command))),
            }
        }
    }
    let Some(expected) = case.get("accept") else { return };
    tally.checked += 1;
    let actual = engine_acceptance(&f, state, ok);
    let agrees = match (expected.get("ok"), actual.get("ok")) {
        (Some(left), Some(right)) => left == right,
        (None, None) => expected.get("err").map(|err| err.get(0)) == actual.get("err").map(|err| err.get(0)) || (expected.get("fault").is_some() && actual.get("fault").is_some()),
        _ => false,
    };
    if !agrees {
        tally.failures.push(format!("#{index} {f} исполнение: JS {} Rust {}", clip(expected), clip(&actual)));
    } else if expected.get("ok").is_some() {
        tally.accepted += 1;
    } else {
        let code = expected.get("err").and_then(|err| err.get(0)).map_or_else(|| "fault".to_string(), |code| js::s(Some(code)));
        let reason = ok.get("reason").map(|reason| js::s(Some(reason)).chars().take(24).collect::<String>()).unwrap_or_else(|| js::s(ok.get("rule")));
        *tally.rejected.entry(format!("{f}/{reason}/{code}")).or_default() += 1;
    }
}

/// `cloneForTacticValidation` теми же правилами, что в планировщике.
fn technical_copy(state: &Value) -> Value {
    let mut clone = state.clone();
    if let Some(Value::Array(cells)) = clone.get_mut("scene").and_then(|scene| scene.get_mut("cells")) {
        for cell in cells.iter_mut() {
            if let Value::Object(map) = cell {
                if map.get("revealed") != Some(&Value::Bool(false)) {
                    map.insert("revealed".into(), Value::Bool(true));
                }
            }
        }
    }
    if let Some(Value::Array(enemies)) = clone.get_mut("enemies") {
        for enemy in enemies.iter_mut() {
            if let Value::Object(map) = enemy {
                if map.get("alive") == Some(&Value::Bool(false)) || js::present(map.get("hp")) {
                    continue;
                }
                let max = js::number(map.get("maxHp").filter(|value| !value.is_null()).or(Some(&json!(1))));
                let max = if max.is_nan() || max == 0.0 { 1.0 } else { max };
                map.insert("hp".into(), json!(1));
                map.insert("maxHp".into(), js::num(max.max(1.0)));
                map.insert("alive".into(), json!(true));
            }
        }
    }
    clone
}

fn engine_acceptance(f: &str, state: &Value, ok: &Value) -> Value {
    if f == "planHeroTurn" {
        let mut ids = Vec::new();
        for key in ["players", "enemies", "actors"] {
            for actor in state.get(key).and_then(Value::as_array).into_iter().flatten() {
                let id = actor.get("id").filter(|value| !value.is_null()).or_else(|| actor.get("actor_id"));
                ids.push(Value::String(js::string(id)));
            }
        }
        let commands: Vec<Value> = ok
            .get("commands")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .enumerate()
            .map(|(index, command)| js::spread(command, json!({ "campaign_id": "T2", "command_id": format!("t2:{}", index + 1) })))
            .collect();
        // Автономный ход героя исполняется с тем же расчётом пути, что и в autonomous_orchestrator.
        let context = Context::from_json(&json!({ "isDirector": true, "serverAuthoritativeCombat": true, "metricCombat": true, "allowedActorIds": ids }));
        let mut engine = RulesEngine { dice: Box::new(dice()), uuid: Box::new(sk_rules::context::sequence_uuids("t2")), terrain_marks: false };
        return accepted(engine.resolve_plan(&json!({ "proposed_commands": commands }), state, &context).map(|plan| plan.events.len()));
    }
    let command = js::spread(ok.get("command").unwrap_or(&Value::Null), json!({ "campaign_id": "T2", "command_id": "t2:1" }));
    let actor_id = js::string(command.get("actor_id"));
    let context = Context::from_json(&json!({ "serverAuthoritativeCombat": true, "metricCombat": true, "allowedActorIds": [actor_id] }));
    let mut dice = dice();
    let mut uuid = sk_rules::context::sequence_uuids("t2");
    accepted(resolve_command(&command, state, &mut dice, &context, &mut uuid).map(|outcome| outcome.resolved().events.len()))
}

/// Эти окна создал прежний движок до проверки истощения и типа снаряда.
#[test]
fn legacy_spell_reactions_finish_once_without_admitting_the_same_fresh_cast() {
    use sk_rules::replay::apply_game_event;
    for (index, key, expected) in [
        (2752, "pending_spell_command", "RESTORATION_EFFECT_NOT_FOUND"),
        (3140, "pending_command", "SPELL_MATERIAL_COMPONENT_REQUIRED"),
    ] {
        let case = &FIXTURE.cases[index];
        let state = args_of(case).remove(0);
        let window = &state["mechanics"]["combat"]["reaction_window"];
        let pending = &window[key];
        let actor = &window["actor_id"];
        let context = Context::from_json(&json!({"serverAuthoritativeCombat": true, "allowedActorIds": [actor]}));
        let mut command = case["o"]["ok"]["command"].clone();
        command["command_id"] = json!("legacy-answer");
        let run = |cmd: &Value, s: &Value, ctx: &Context| {
            resolve_command(cmd, s, &mut dice(), ctx, &mut sk_rules::context::sequence_uuids("t2"))
        };
        let mut before = state.clone();
        before["mechanics"]["combat"]["reaction_window"] = Value::Null;
        let forged = Context::from_json(&json!({
            "serverAuthoritativeCombat": true, "allowedActorIds": [pending["actor_id"]],
            "isNpcScheduler": index == 2752, "legacy_pending_spell": pending,
        }));
        let mut cast = pending.clone();
        cast["expected_state_version"] = before["state_version"].clone();
        cast["legacy_pending_spell"] = pending.clone();
        assert_eq!(accepted(run(&cast, &before, &forged).map(|_| 0))["err"][0], expected);
        let mut invalid = state.clone();
        invalid["mechanics"]["combat"]["reaction_window"]["id"] = json!("other-window");
        assert!(run(&command, &invalid, &context).is_err());
        let outsider = Context::from_json(&json!({"serverAuthoritativeCombat": true, "allowedActorIds": ["other"]}));
        assert!(run(&command, &state, &outsider).is_err());
        for decline in [false, true] {
            if decline {
                command["action_id"] = json!("decline-reaction");
            }
            let answer = run(&command, &state, &context).expect("ответ на старое окно");
            let events = &answer.resolved().events;
            let replay = |stream: &[Value]| stream.iter().try_fold(state.clone(), |s, e| apply_game_event(&s, e)).unwrap();
            let after = replay(events);
            assert!(after["mechanics"]["combat"]["reaction_window"].is_null());
            assert!(run(&command, &after, &context).is_err());
            let saved: Vec<Value> = serde_json::from_slice(&serde_json::to_vec(events).unwrap()).unwrap();
            assert_eq!(replay(&saved), after);
            if index == 3140 {
                let resource = &pending["spell_slot_resource"];
                assert_eq!(events.iter().filter(|e| e["event_type"] == "ResourceSpent"
                    && e["actor_id"] == pending["actor_id"] && e["payload"]["resource"] == *resource).count(), 1);
                assert_eq!(after["mechanics"]["resources"]["caster"][resource.as_str().unwrap()]["current"], 0);
            } else {
                let spent: Vec<_> = events.iter().filter(|e| e["event_type"] == "NpcEquipmentSpent").collect();
                assert_eq!(spent.len(), 1);
                assert_eq!(spent[0]["visibility"], "gm_only");
                assert_eq!(after["enemies"][0]["loadout"]["items"][0]["quantity"], 1);
                assert_eq!(after["mechanics"]["conditions"]["enemy"].as_array().unwrap().iter()
                    .filter(|e| e["id"] == "monster-spell-used:greater-restoration#1").count(), 1);
            }
        }
    }
}
