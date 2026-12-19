//! Смысловые проверки тестов JS (`test/npc-turn-scheduler.test.mjs`,
//! `test/combat-turn-coordinator.test.mjs`), перенесённые на крейт: цикл
//! планировщика на настоящем хранилище, мораль, конец боя, восстановление
//! стабилизированного отряда, часы хода, авто-пропуск, повтор с задержкой и
//! удержание автохода.

#[path = "semantics/alarm.rs"]
mod alarm;

use std::cell::{Cell, RefCell};
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::task::{Context as TaskContext, Poll, Wake, Waker};

use serde_json::{json, Value};
use sk_core::js;
use sk_dice::{DiceError, DiceService, Rng, SequenceRng};
use sk_rules::constants::GAME_STATE_PROJECTOR_VERSION;
use sk_rules::dice_record::{RulesDice, ServiceDice};
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::pause::{Fault, Halt};
use sk_rules::replay::{apply_game_event, with_retention_mode, RETENTION_REDUCER_VERSION};
use sk_rules::resolve::api::RulesEngine;
use sk_store::executor::Journal;
use sk_store::{CommitRequest, CommitResult, EventStore, InitializeRequest, Loaded, Reducer, RetentionMode, StoreError, StoreOptions, StoreResult};
use sk_turns::combat_turn_coordinator::{combat_turn_clock, turn_activity_key, ClockOptions, CombatTurnCoordinator, CoordinatorHost, CoordinatorSettings, HostFuture, TimerAction, ACTIVE_TURN_LIMIT_FACTOR};
use sk_turns::npc_turn_scheduler::{npc_behavior_policies, plan_npc_turn, run_npc_turn_scheduler, DecisionFuture, NpcController, NpcRulesEngine, NpcTurnJournal, SchedulerError, SchedulerOptions, SchedulerResult};

// --- окружение ---------------------------------------------------------------------------

struct ThreadWaker(std::thread::Thread);

impl Wake for ThreadWaker {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }
}

fn block_on<F: Future>(future: F) -> F::Output {
    let mut future = Box::pin(future);
    let waker = Waker::from(Arc::new(ThreadWaker(std::thread::current())));
    let mut context = TaskContext::from_waker(&waker);
    loop {
        if let Poll::Ready(value) = future.as_mut().poll(&mut context) {
            return value;
        }
        std::thread::park();
    }
}

/// Один шаг будущего: `Some` — готово.
fn poll_once<F: Future>(future: &mut std::pin::Pin<Box<F>>) -> Option<F::Output> {
    let waker = Waker::from(Arc::new(ThreadWaker(std::thread::current())));
    let mut context = TaskContext::from_waker(&waker);
    match future.as_mut().poll(&mut context) {
        Poll::Ready(value) => Some(value),
        Poll::Pending => None,
    }
}

struct GameReducer;

fn mode_name(mode: RetentionMode) -> &'static str {
    match mode {
        RetentionMode::Legacy => "legacy",
        RetentionMode::Current => "current",
    }
}

impl Reducer for GameReducer {
    fn reducer_version(&self) -> i64 {
        RETENTION_REDUCER_VERSION
    }

    fn snapshot_projector_version(&self) -> i64 {
        GAME_STATE_PROJECTOR_VERSION
    }

    fn normalize(&self, state: Value, mode: RetentionMode) -> Value {
        match with_retention_mode(mode_name(mode), || normalize_campaign_state(&state)) {
            Ok(Ok(normalized)) => normalized,
            _ => state,
        }
    }

    fn apply(&self, state: Value, event: &Value, mode: RetentionMode) -> Result<Value, String> {
        with_retention_mode(mode_name(mode), || apply_game_event(&state, event))?.map_err(|error| error.to_string())
    }
}

fn store_at(clock_ms: Arc<AtomicU64>) -> EventStore {
    let serial = Arc::new(AtomicU64::new(0));
    let options = StoreOptions {
        clock: Arc::new(move || clock_ms.load(Ordering::SeqCst) as i64),
        id_factory: Arc::new(move || format!("turn-event-{}", serial.fetch_add(1, Ordering::SeqCst) + 1)),
        ..StoreOptions::default()
    };
    EventStore::in_memory(Arc::new(GameReducer), options).expect("хранилище")
}

fn store() -> EventStore {
    store_at(Arc::new(AtomicU64::new(ms("2026-07-12T00:00:00.000Z") as u64)))
}

fn ms(iso: &str) -> i64 {
    sk_core::clock::parse_iso(iso).expect("момент")
}

fn engine_with(dice: Box<dyn RulesDice>) -> RefCell<RulesEngine> {
    let mut uuid = 0u64;
    RefCell::new(RulesEngine {
        dice,
        uuid: Box::new(move || {
            uuid += 1;
            format!("uuid-{uuid}")
        }),
        terrain_marks: false,
    })
}

fn dice(values: &[i64]) -> RefCell<RulesEngine> {
    engine_with(Box::new(ServiceDice::new(DiceService::deterministic(SequenceRng::new(values.to_vec()), "roll"))))
}

/// `boundedDice()`: d20 — 15, прочие кости — не больше 3.
struct Bounded;

impl Rng for Bounded {
    fn randint(&mut self, minimum: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(if maximum == 20 { 15 } else { maximum.min(3).max(minimum) })
    }
}

fn bounded() -> RefCell<RulesEngine> {
    engine_with(Box::new(ServiceDice::new(DiceService::deterministic(Bounded, "bounded-roll"))))
}

fn cells(width: i64, height: i64) -> Vec<Value> {
    (0..width * height).map(|index| json!({ "x": index % width, "y": index / width, "type": "floor", "revealed": true })).collect()
}

/// `fixture()` из `test/npc-turn-scheduler.test.mjs`.
fn fixture() -> Value {
    let state = json!({
        "sessionCode": "NPC-UNIT",
        "partyMemberIds": ["hero"],
        "players": [{
            "id": "hero", "hp": 30, "maxHp": 30, "armor": 12, "speed": 30, "proficiency": 2,
            "abilities": { "str": 16, "dex": 14, "con": 12, "int": 10, "wis": 10, "cha": 10 },
            "attackBonus": 7, "damageDice": 6, "damageBonus": 2, "x": 0, "y": 1,
        }],
        "enemies": [{
            "id": "wolf", "hp": 20, "maxHp": 20, "armor": 11, "speed": 10, "attackBonus": 4, "damageDice": 4, "damageBonus": 1,
            "abilities": { "str": 14, "dex": 12, "con": 12, "int": 4, "wis": 12, "cha": 6 }, "x": 3, "y": 1, "alive": true,
        }],
        "scene": { "turn": 1, "cells": cells(9, 3) },
        "mechanics": {
            "combat": {
                "active": true, "round": 1, "active_index": 0,
                "initiative": [{ "actor_id": "hero", "total": 20 }, { "actor_id": "wolf", "total": 10 }],
                "action_economy": {
                    "hero": { "action": true, "bonus_action": true, "reaction": true, "movement": true, "movement_spent": 0 },
                    "wolf": { "action": true, "bonus_action": true, "reaction": true, "movement": true, "movement_spent": 0 },
                },
            },
        },
    });
    let state = normalize_campaign_state(&state).expect("нормализация");
    normalize_campaign_state(&state).expect("нормализация")
}

fn initialize(journal: &EventStore, campaign: &str, state: Value) {
    journal.initialize_campaign(InitializeRequest::new(campaign, state)).expect("кампания");
}

#[test]
fn legendary_action_requires_another_actors_completed_turn() {
    let mut state = fixture();
    state["enemies"][0]["legendary"] = json!({"uses": 3, "actions": [{"id":"tail", "range_feet":15, "damage_expression":"1d6"}]});
    let command = json!({"command_type":"UseLegendaryAction", "actor_id":"wolf", "target_id":"hero", "legendary_action_id":"tail"});
    let context = sk_rules::context::Context::from_json(&json!({"isNpcScheduler":true}));
    let check = |state: &Value, expected: bool| {
        let plan = sk_turns::npc_turn_scheduler::plan_legendary_action(state, "wolf").expect("план");
        let result = sk_rules::combat::monsters::validate_legendary_action_command(&command, state, &context);
        assert_eq!(plan.is_some(), expected, "план при {:?}", state["battleLog"]);
        assert_eq!(result.is_ok(), expected, "проверка команды: {result:?}");
    };
    state["mechanics"]["combat"]["combat_instance_id"] = json!("combat:boss");
    // В начале боя первым ходит герой. Конец хода из прошлого боя не подходит.
    state["battleLog"] = json!([{"type":"turn-end","actorId":"hero"},{"type":"combat-start","round":1}]);
    check(&state, false);
    // Босс выиграл инициативу и пропустил ход из-за внезапности.
    state["mechanics"]["combat"]["initiative"] = json!([{"actor_id":"wolf"},{"actor_id":"hero"}]);
    state["mechanics"]["combat"]["active_index"] = json!(1);
    state["battleLog"].as_array_mut().unwrap().push(json!({"type":"turn-end","actorId":"wolf","round":1}));
    check(&state, false);
    // При смене раунда ход завершил другой участник, хотя текущий индекс равен нулю.
    state["mechanics"]["combat"]["initiative"] = json!([{"actor_id":"hero"},{"actor_id":"wolf"},{"actor_id":"ally"}]);
    state["mechanics"]["combat"]["active_index"] = json!(0);
    state["mechanics"]["combat"]["round"] = json!(2);
    state["battleLog"].as_array_mut().unwrap().push(json!({"type":"turn-end","actorId":"ally","round":1}));
    check(&state, true);
    state["mechanics"]["conditions"]["wolf"] = json!([{"id":"legendary-action-used:1:r2i0"}]);
    check(&state, false);
    state["battleLog"] = json!([]);
    check(&state, false);
    state["mechanics"]["conditions"]["wolf"] = json!([]);
    check(&state, false);
    // У старого снимка без границ ходов остаётся только маркер траты.
    state["mechanics"]["combat"]["combat_instance_id"] = Value::Null;
    check(&state, true);
    state["mechanics"]["conditions"]["wolf"] = json!([{"id":"legendary-action-used:1:r2i0"}]);
    check(&state, false);
}

#[test]
fn legendary_attack_needs_a_clear_path_between_footprints() {
    let mut state = fixture();
    state["enemies"][0]["legendary"] = json!({"uses": 3, "actions": [{"id":"tail", "range_feet":15, "damage_expression":"1d6"}]});
    state["mechanics"]["combat"]["round"] = json!(2);
    state["battleLog"] = json!([{"type":"turn-end","actorId":"ally","round":1}]);
    let command = json!({"command_type":"UseLegendaryAction", "actor_id":"wolf", "target_id":"hero", "legendary_action_id":"tail"});
    let context = json!({"isNpcScheduler":true, "serverAuthoritativeCombat":true, "allowedActorIds":["wolf"]});
    let engine = bounded();
    let resolve = |state: &Value| engine.resolve_plan(std::slice::from_ref(&command), state, &context);
    let plan = |state: &Value| sk_turns::npc_turn_scheduler::plan_legendary_action(state, "wolf").expect("план");
    let trajectory = |state: &Value| {
        assert!(plan(state).is_some());
        let result = resolve(state).expect("свободная траектория");
        let events = result["events"].as_array().unwrap();
        events.iter().find(|e| e["event_type"] == "AttackResolved").unwrap()["payload"]["trajectory"].clone()
    };
    assert_eq!(trajectory(&state)[0], json!({"x":3,"y":1}));
    // Стена закрывает прямую линию. После смещения цели проверяем второй проход.
    state["scene"]["cells"][11]["type"] = json!("wall");
    assert!(plan(&state).is_none());
    assert_eq!(resolve(&state).unwrap_err().code(), Some("TRAJECTORY_BLOCKED"));
    state["enemies"][0]["footprint"] = json!({"version":1,"size":2});
    state["players"][0]["x"] = json!(1);
    state["players"][0]["y"] = json!(2);
    state["mechanics"]["positions"]["hero"] = json!({"x":1,"y":2});
    let path = trajectory(&state);
    assert_eq!(path[0], json!({"x":3.5,"y":1.5}));
    assert!(!path.as_array().unwrap().contains(&json!({"x":2,"y":1})));
    state["scene"]["cells"][20]["type"] = json!("wall");
    assert!(plan(&state).is_none());
    assert_eq!(resolve(&state).unwrap_err().code(), Some("TRAJECTORY_BLOCKED"));
}

#[test]
fn legendary_area_does_not_hit_a_second_target_behind_a_wall() {
    let mut state = fixture();
    state["enemies"][0]["legendary"] = json!({"uses": 3, "actions": [{"id":"wings", "kind":"save", "save_dc":20, "radius_feet":15, "damage_expression":"1d6"}]});
    state["mechanics"]["combat"]["round"] = json!(2);
    state["battleLog"] = json!([{"type":"turn-end","actorId":"ally","round":1}]);
    state["players"].as_array_mut().unwrap().push(json!({"id":"ally","hp":30,"maxHp":30,"x":4,"y":1}));
    state["partyMemberIds"] = json!(["hero","ally"]);
    state["mechanics"]["positions"]["ally"] = json!({"x":4,"y":1});
    let command = json!({"command_type":"UseLegendaryAction", "actor_id":"wolf", "target_id":"ally", "legendary_action_id":"wings"});
    let context = json!({"isNpcScheduler":true, "serverAuthoritativeCombat":true, "allowedActorIds":["wolf"]});
    let hits = |state: &Value| {
        let result = bounded().resolve_plan(std::slice::from_ref(&command), state, &context).expect("взмах крыльями");
        result["events"].as_array().unwrap().iter().filter(|e| e["event_type"] == "DamageApplied").map(|e| e["target_ids"][0].clone()).collect::<Vec<_>>()
    };
    assert_eq!(hits(&state), ["hero", "ally"]);
    state["scene"]["cells"][11]["type"] = json!("wall");
    assert_eq!(hits(&state), ["ally"]);
    assert!(sk_turns::npc_turn_scheduler::plan_legendary_action(&state, "wolf").expect("план").is_none());
}

fn run<'a>(campaign: &'a str, journal: &'a dyn NpcTurnJournal, engine: &'a dyn NpcRulesEngine, controller: Option<&'a dyn NpcController>) -> SchedulerOptions<'a> {
    let mut options = SchedulerOptions::new(campaign, journal, engine);
    options.npc_controller = controller;
    options
}

fn event_types(events: &[Value]) -> Vec<String> {
    events.iter().map(|event| js::s(event.get("event_type"))).collect()
}

/// Контроллер морали с постоянным решением и счётчиком вызовов.
struct FixedController {
    calls: Cell<usize>,
    decision: Value,
}

impl NpcController for FixedController {
    fn decide<'a>(&'a self, _state: &'a Value, _enemy_id: &'a str) -> DecisionFuture<'a> {
        self.calls.set(self.calls.get() + 1);
        let decision = self.decision.clone();
        Box::pin(async move { Some(decision) })
    }
}

// --- планировщик -----------------------------------------------------------------------

#[test]
fn behavior_dictionary_exposes_only_named_policies() {
    assert_eq!(
        npc_behavior_policies(),
        json!({ "multiattack": "multiattack", "keepDistance": "keep-distance", "charge": "charge", "bloodiedFrenzy": "bloodied-frenzy", "relentlessPursuit": "relentless-pursuit" })
    );
}

/// Журнал, который на любой ключ отвечает прежним коммитом без прогресса.
struct DuplicateJournal {
    state: Value,
    lookups: Cell<usize>,
}

impl Journal for DuplicateJournal {
    fn load(&self, campaign_id: &str) -> StoreResult<Loaded> {
        Ok(Loaded { campaign_id: campaign_id.into(), state_version: 41, current_state_version: 41, state: std::sync::Arc::new(self.state.clone()), reducer_version: 1, metadata: json!({}), events_applied: 0 })
    }

    fn commit(&self, _request: CommitRequest) -> StoreResult<CommitResult> {
        Err(StoreError::new("UNEXPECTED_COMMIT", "коммита быть не должно"))
    }

    fn get_by_idempotency_key(&self, campaign_id: &str, key: &str) -> StoreResult<Option<CommitResult>> {
        self.lookups.set(self.lookups.get() + 1);
        Ok(Some(CommitResult {
            campaign_id: campaign_id.into(),
            state_version: 41,
            current_state_version: 41,
            state: std::sync::Arc::new(self.state.clone()),
            metadata: json!({}),
            events: vec![json!({ "event_type": "TurnEnded", "actor_id": "wolf", "payload": { "round": 1 } })],
            duplicate: true,
            idempotency_key: key.into(),
            command_id: key.into(),
        }))
    }
}

impl NpcTurnJournal for DuplicateJournal {}

#[test]
fn scheduler_exits_a_duplicate_commit_without_progress() {
    let mut state = fixture();
    state["state_version"] = json!(41);
    state["mechanics"]["combat"]["initiative"] = json!([{ "actor_id": "wolf", "total": 20 }, { "actor_id": "hero", "total": 10 }]);
    state["mechanics"]["combat"]["active_index"] = json!(0);
    state["mechanics"]["combat"]["combat_instance_id"] = json!("combat-started:duplicate");
    let journal = DuplicateJournal { state, lookups: Cell::new(0) };
    let engine = dice(&[]);
    let mut options = run("NPC-DUPLICATE", &journal, &engine, None);
    options.max_turns = 4;
    let result = block_on(run_npc_turn_scheduler(options)).expect("планировщик");
    assert_eq!(journal.lookups.get(), 1);
    assert!(result.turns.is_empty());
    assert_eq!(result.state_version, 41);
}

#[test]
fn scheduler_moves_attacks_and_returns_control_to_a_living_hero() {
    let mut state = fixture();
    state["mechanics"]["combat"]["active_index"] = json!(1);
    let journal = store();
    initialize(&journal, "NPC-UNIT", state);
    let engine = dice(&[15, 3]);
    let controller = FixedController { calls: Cell::new(0), decision: json!({ "disposition": "surrender", "provider": "test" }) };
    let result = block_on(run_npc_turn_scheduler(run("NPC-UNIT", &journal, &engine, Some(&controller)))).expect("планировщик");
    assert_eq!(controller.calls.get(), 0, "вне момента морали контроллер не зовётся");
    assert_eq!(result.turns.len(), 1);
    assert_eq!(result.turns[0]["commands"], json!(["MoveActor", "MakeAttack", "EndTurn"]));
    assert_eq!(result.turns[0]["tactic"], json!("сокращает дистанцию"));
    assert_eq!(result.turns[0]["target_id"], json!("hero"));
    assert_eq!((result.state["enemies"][0]["x"].clone(), result.state["enemies"][0]["y"].clone()), (json!(1), json!(1)));
    assert_eq!(result.state["players"][0]["hp"], json!(26));
    assert_eq!(result.state["activePlayerId"], json!("hero"));
    let wolf: Vec<Value> = result.events.iter().filter(|event| event["actor_id"] == json!("wolf")).cloned().collect();
    assert_eq!(event_types(&wolf), ["CombatRoundTimeMarked", "ActorMoved", "AttackResolved", "DieRolled", "DamageApplied", "TurnEnded", "TimeAdvanced", "TurnStarted"]);
    assert_eq!(sk_rules::world_clock::world_time_seconds(&result.state), 6.0);
}

fn two_targets_on_npc_turn() -> Value {
    let mut state = fixture();
    let mut second = state["players"][0].clone();
    second["id"] = json!("second");
    second["x"] = json!(4);
    state["players"][0]["x"] = json!(2);
    state["players"].as_array_mut().expect("герои").push(second);
    state["partyMemberIds"] = json!(["hero", "second"]);
    state["mechanics"]["positions"]["hero"] = json!({ "x": 2, "y": 1 });
    state["mechanics"]["positions"]["second"] = json!({ "x": 4, "y": 1 });
    state["mechanics"]["combat"]["active_index"] = json!(1);
    state["mechanics"]["combat"]["initiative"].as_array_mut().expect("очередь").push(json!({ "actor_id": "second", "total": 5 }));
    state
}

struct BlockedAttacks<'a> {
    inner: RefCell<RulesEngine>,
    target: Option<String>,
    changed_head: Option<(&'a EventStore, &'a str)>,
    attempts: RefCell<Vec<String>>,
}

impl NpcRulesEngine for BlockedAttacks<'_> {
    fn resolve_plan(&self, commands: &[Value], state: &Value, context: &Value) -> Result<Value, Halt> {
        if let Some(attack) = commands.iter().find(|command| command["command_type"] == "MakeAttack") {
            let target = js::s(attack.get("target_id"));
            self.attempts.borrow_mut().push(target.clone());
            if self.target.as_ref().is_none_or(|rejected| rejected == &target) {
                if let Some((journal, campaign)) = self.changed_head {
                    journal.commit(CommitRequest {
                        campaign_id: campaign.into(), expected_state_version: 0, idempotency_key: "concurrent".into(),
                        events: vec![json!({ "event_type": "ObjectiveUpdated", "payload": { "objective": "Другая команда" } })],
                        ..Default::default()
                    }).expect("параллельный коммит");
                }
                return Err(Halt::Rule(sk_core::RuleError::new("TRAJECTORY_BLOCKED", "Путь атаки закрыт")));
            }
        }
        self.inner.resolve_plan(commands, state, context)
    }
}

#[test]
fn rejected_attack_tries_the_other_legal_target() {
    let code = "NPC-TRY-OTHER";
    let journal = store();
    let state = two_targets_on_npc_turn();
    let planned = plan_npc_turn(&state, "wolf").expect("первый план");
    let first_target = planned.iter().find_map(|command| command.get("target_id")).and_then(Value::as_str).expect("цель").to_string();
    initialize(&journal, code, state);
    let rules = BlockedAttacks { inner: bounded(), target: Some(first_target.clone()), changed_head: None, attempts: RefCell::new(Vec::new()) };
    let outcome = block_on(run_npc_turn_scheduler(run(code, &journal, &rules, None))).expect("план с другой целью");
    let attempts = rules.attempts.borrow();
    assert_eq!(attempts.len(), 2);
    assert_eq!(attempts[0], first_target);
    assert_ne!(attempts[0], attempts[1]);
    let attack = outcome.events.iter().find(|event| event["event_type"] == "AttackResolved").expect("атака");
    assert_eq!(attack["target_ids"][0], attempts[1]);
}

#[test]
fn scheduler_exhausts_alternatives_then_ends_the_npc_turn_once() {
    let code = "NPC-NO-TARGET";
    let journal = store();
    initialize(&journal, code, two_targets_on_npc_turn());
    let rules = BlockedAttacks { inner: bounded(), target: None, changed_head: None, attempts: RefCell::new(Vec::new()) };
    let outcome = block_on(run_npc_turn_scheduler(run(code, &journal, &rules, None))).expect("конечный ход");
    assert_eq!(rules.attempts.borrow().len(), 2);
    assert!(!event_types(&outcome.events).contains(&"AttackResolved".into()));
    let ended: Vec<_> = outcome.events.iter().filter(|event| event["event_type"] == "TurnEnded").collect();
    assert_eq!(ended.len(), 1);
    assert_eq!(ended[0]["payload"]["auto_skip_reason"], "npc-no-target");
    let repeated = block_on(run_npc_turn_scheduler(run(code, &journal, &rules, None))).expect("повтор");
    assert!(repeated.events.is_empty());
    assert_eq!(rules.attempts.borrow().len(), 2);
}

#[test]
fn scheduler_leaves_a_newer_turn_version_in_place_after_a_refused_plan() {
    let code = "NPC-CONFLICT";
    let journal = store();
    initialize(&journal, code, two_targets_on_npc_turn());
    let rules = BlockedAttacks { inner: bounded(), target: Some("hero".into()), changed_head: Some((&journal, code)), attempts: RefCell::new(Vec::new()) };
    let result = block_on(run_npc_turn_scheduler(run(code, &journal, &rules, None)));
    assert_eq!(result.expect_err("устаревшие варианты не исполняются").code(), Some("STATE_VERSION_CONFLICT"));
    let events = journal.get_events(code, 0, None).expect("журнал");
    assert_eq!(event_types(&events), ["ObjectiveUpdated"]);
}

/// Движок, отвергающий любую атаку кодом, которого нет среди тактических.
struct RefusedAttacks {
    inner: RefCell<RulesEngine>,
    code: &'static str,
    attempts: Cell<usize>,
}

impl NpcRulesEngine for RefusedAttacks {
    fn resolve_plan(&self, commands: &[Value], state: &Value, context: &Value) -> Result<Value, Halt> {
        if commands.iter().any(|command| command["command_type"] == "MakeAttack") {
            self.attempts.set(self.attempts.get() + 1);
            return Err(Halt::Rule(sk_core::RuleError::new(self.code, "План врага отвергнут правилами")));
        }
        self.inner.resolve_plan(commands, state, context)
    }
}

/// Ход врага конечен при любом отказе правил, а не только при закрытой
/// траектории: у хода NPC нет таймера, и повтор отвергнутого плана держал бы
/// бой вечно.
#[test]
fn any_rules_refusal_still_ends_the_npc_turn() {
    for code in ["ACTION_UNAVAILABLE", "INVALID_TARGET", "WEAPON_NOT_EQUIPPED"] {
        let campaign = format!("NPC-REFUSED-{code}");
        let journal = store();
        initialize(&journal, &campaign, two_targets_on_npc_turn());
        let rules = RefusedAttacks { inner: bounded(), code, attempts: Cell::new(0) };
        let outcome = block_on(run_npc_turn_scheduler(run(&campaign, &journal, &rules, None))).unwrap_or_else(|error| panic!("{code}: ход не закончился: {:?}", error.code()));
        assert_eq!(rules.attempts.get(), 2, "{code}: обе цели опробованы");
        let ended: Vec<_> = outcome.events.iter().filter(|event| event["event_type"] == "TurnEnded").collect();
        assert_eq!(ended.len(), 1, "{code}");
        assert_eq!(ended[0]["payload"]["auto_skip_reason"], "npc-no-target", "{code}");
    }
}

#[test]
fn morale_controller_is_called_once_and_surrender_is_applied() {
    let mut state = fixture();
    state["mechanics"]["combat"]["active_index"] = json!(1);
    state["enemies"][0]["hp"] = json!(5);
    let journal = store();
    initialize(&journal, "NPC-MORALE", state);
    let engine = dice(&[]);
    let controller = FixedController { calls: Cell::new(0), decision: json!({ "disposition": "surrender", "reaction": "Волк прижимается к земле.", "provider": "fake-agent" }) };
    let result = block_on(run_npc_turn_scheduler(run("NPC-MORALE", &journal, &engine, Some(&controller)))).expect("планировщик");
    assert_eq!(controller.calls.get(), 1);
    assert_eq!(result.turns[0]["commands"], json!(["AddCondition"]));
    assert_eq!(result.turns[0]["creative_decision"]["disposition"], json!("surrender"));
    assert_eq!(result.state["enemies"][0]["alive"], json!(false));
    assert_eq!(result.state["mechanics"]["combat"]["active"], json!(false));
    assert!(result.events.iter().any(|event| event["event_type"] == json!("ConditionAdded") && event["payload"]["condition"] == json!("surrendered")));
}

/// Движок, отвергающий бегство (`RejectingFleeEngine` теста JS).
struct RejectingFlee(RefCell<RulesEngine>);

impl NpcRulesEngine for RejectingFlee {
    fn resolve_plan(&self, commands: &[Value], state: &Value, context: &Value) -> Result<Value, Halt> {
        if commands.iter().any(|command| command["command_type"] == json!("AddCondition") && command["condition"] == json!("fled")) {
            return Err(sk_rules::pause::rule("Недостаточно скорости для этого перемещения", "SPEED_EXCEEDED"));
        }
        self.0.resolve_plan(commands, state, context)
    }
}

#[test]
fn a_rejected_morale_plan_falls_back_to_an_ordinary_turn() {
    let mut state = fixture();
    state["sessionCode"] = json!("NPC-CORNERED");
    state["mechanics"]["combat"]["active_index"] = json!(1);
    state["enemies"][0]["hp"] = json!(5);
    state["enemies"][0]["speed"] = json!(30);
    let journal = store();
    initialize(&journal, "NPC-CORNERED", state);
    let engine = RejectingFlee(bounded());
    let controller = FixedController { calls: Cell::new(0), decision: json!({ "disposition": "flee", "reaction": "Волк пятится.", "provider": "fake-agent" }) };
    let result = block_on(run_npc_turn_scheduler(run("NPC-CORNERED", &journal, &engine, Some(&controller)))).expect("планировщик");
    assert_eq!(controller.calls.get(), 1, "после отказа модель о том же существе не спрашивают");
    let turn = result.turns.iter().find(|turn| turn["actor_id"] == json!("wolf")).expect("ход волка");
    assert_eq!(turn["creative_decision"]["disposition"], json!("flee"));
    assert_eq!(turn["creative_decision"]["rejected"], json!("SPEED_EXCEEDED"));
    assert_eq!(turn["creative_decision"]["applied"], json!("fight"));
    assert_eq!(turn["tactic"], json!("загнан в угол"));
    assert!(js::s(turn.get("idempotency_key")).starts_with("npc:"));
    let wolf_conditions = result.state["mechanics"]["conditions"]["wolf"].as_array().cloned().unwrap_or_default();
    assert!(wolf_conditions.iter().any(|condition| condition["id"] == json!("morale-tested")));
    assert!(!wolf_conditions.iter().any(|condition| condition["id"] == json!("fled")));
    assert_eq!(result.state["activePlayerId"], json!("hero"), "ход вернулся герою — бой не встал");
}

#[test]
fn large_melee_closes_the_last_fraction_without_spending_an_extra_step() {
    let mut state = fixture();
    state["mechanics"]["combat"]["active_index"] = json!(1);
    state["enemies"][0]["footprint"] = json!({"version":1,"size":2});
    state["enemies"][0]["size"] = json!("large");
    state["enemies"][0]["x"] = json!(1);
    state["mechanics"]["positions"]["wolf"] = json!({"x":1,"y":1});
    let commands = plan_npc_turn(&state, "wolf").unwrap();
    assert_eq!(event_types_of_commands(&commands), ["MoveActor", "MakeAttack", "EndTurn"]);
    assert_eq!(commands[0]["to"], json!({"x":1,"y":1}));
    assert!(commands[0]["combat_point"]["x"].as_f64().unwrap() < 1.524);
    let moved = chuul_step(&state, commands[0].clone(), &[]).unwrap();
    let spent = moved["state"]["mechanics"]["combat"]["action_economy"]["wolf"]["movement_spent"].as_f64().unwrap();
    assert!(spent > 0.0 && spent <= 1.0, "{spent}");
    chuul_step(&moved["state"], commands[1].clone(), &[15, 2]).unwrap();
    state["mechanics"]["combat"]["action_economy"]["wolf"]["movement_spent"] = json!(10);
    assert!(!event_types_of_commands(&plan_npc_turn(&state, "wolf").unwrap()).contains(&"MakeAttack".to_owned()));
}

#[test]
fn a_large_creature_approaches_a_target_whose_cell_cannot_hold_it() {
    let mut state = fixture();
    let mut scene = cells(10, 5);
    scene.extend([5, 6, 7].map(|y| json!({ "x": 5, "y": y, "type": "floor", "revealed": true })));
    state["scene"]["cells"] = Value::Array(scene);
    state["players"][0]["x"] = json!(5);
    state["players"][0]["y"] = json!(5);
    state["mechanics"]["positions"]["hero"] = json!({ "x": 5, "y": 5 });
    let wolf = js::spread(&state["enemies"][0], json!({ "name": "Бурый медведь", "size": "large", "footprint": { "version": 1, "size": 2 }, "speed": 40, "x": 1, "y": 1 }));
    state["enemies"][0] = wolf;
    state["mechanics"]["positions"]["wolf"] = json!({ "x": 1, "y": 1 });
    state["mechanics"]["combat"]["active_index"] = json!(1);
    let commands = plan_npc_turn(&state, "wolf").expect("план");
    assert_eq!(event_types_of_commands(&commands), ["MoveActor", "MakeAttack", "EndTurn"]);
    let proposed: Vec<Value> = commands.iter().enumerate().map(|(index, command)| js::spread(command, json!({ "server_authoritative": true, "command_id": format!("large-{index}") }))).collect();
    let resolved = bounded().resolve_plan(&proposed, &state, &json!({ "isAdmin": true, "isNpcScheduler": true, "serverAuthoritativeCombat": true })).expect("движок");
    let events = resolved["events"].as_array().cloned().unwrap_or_default();
    assert!(events.iter().any(|event| event["event_type"] == json!("ActorMoved")));
    assert!(events.iter().any(|event| event["event_type"] == json!("AttackResolved") && event["payload"]["target_id"] == json!("hero")));
}

fn event_types_of_commands(commands: &[Value]) -> Vec<String> {
    commands.iter().map(|command| js::s(command.get("command_type"))).collect()
}

#[test]
fn a_fallen_companion_outside_the_initiative_does_not_hold_combat_open() {
    let mut state = fixture();
    state["partyMemberIds"] = json!(["hero", "companion"]);
    state["players"][0]["hp"] = json!(0);
    let companion = js::spread(&state["players"][0], json!({ "id": "companion", "character": "Спутник", "hp": 0, "characterSetupRequired": true, "x": 0, "y": 0 }));
    state["players"].as_array_mut().expect("герои").push(companion);
    state["mechanics"]["positions"]["companion"] = json!({ "x": 0, "y": 0 });
    state["mechanics"]["conditions"]["hero"] = json!([{ "id": "unconscious" }]);
    state["mechanics"]["conditions"]["companion"] = json!([{ "id": "unconscious" }]);
    state["mechanics"]["death"] = json!({ "campaign_status": "active", "heroes": {}, "saving_throws": {
        "hero": { "successes": 3, "failures": 0, "stable": true },
        "companion": { "successes": 0, "failures": 0, "stable": false },
    } });
    state["mechanics"]["combat"]["active_index"] = json!(1);
    let journal = store();
    initialize(&journal, "NPC-UNQUEUED-DYING", state);
    let engine = bounded();
    let mut options = run("NPC-UNQUEUED-DYING", &journal, &engine, None);
    options.max_turns = 12;
    let result = block_on(run_npc_turn_scheduler(options)).expect("планировщик");
    assert_eq!(result.state["mechanics"]["combat"]["active"], json!(false), "бой закончен, а не упёрся в предел ходов");
    let ended = result.events.iter().find(|event| event["event_type"] == json!("CombatEnded")).expect("CombatEnded");
    assert_eq!(ended["payload"]["reason"], json!("party_incapacitated"));
}

#[test]
fn scheduler_closes_combat_when_the_last_enemy_is_defeated() {
    let mut state = fixture();
    state["enemies"][0]["hp"] = json!(0);
    state["enemies"][0]["alive"] = json!(false);
    let journal = store();
    initialize(&journal, "NPC-TERMINAL", state);
    let engine = dice(&[]);
    let mut options = run("NPC-TERMINAL", &journal, &engine, None);
    options.advance_npc = false;
    let result = block_on(run_npc_turn_scheduler(options)).expect("планировщик");
    assert_eq!(result.state["mechanics"]["combat"]["active"], json!(false));
    assert_eq!(result.turns[0]["kind"], json!("combat-end"));
    assert_eq!(result.turns[0]["reason"], json!("enemies_defeated"));
    assert_eq!(result.events.last().map(|event| event["event_type"].clone()), Some(json!("CombatEnded")));
}

#[test]
fn a_knocked_out_enemy_at_one_hit_point_counts_as_defeated() {
    let mut state = fixture();
    state["enemies"][0]["hp"] = json!(1);
    state["mechanics"]["conditions"]["wolf"] = json!([{ "id": "unconscious" }]);
    state["mechanics"]["resting"]["wolf"] = json!({ "kind": "short", "reason": "knockout", "recovery_minutes_remaining": 60 });
    let journal = store();
    initialize(&journal, "NPC-KNOCKOUT", state);
    let engine = dice(&[]);
    let mut options = run("NPC-KNOCKOUT", &journal, &engine, None);
    options.advance_npc = false;
    let result = block_on(run_npc_turn_scheduler(options)).expect("планировщик");
    assert_eq!(result.turns[0]["reason"], json!("enemies_defeated"));
    assert_eq!(result.state["enemies"][0]["hp"], json!(1));
    assert_eq!(result.state["enemies"][0]["alive"], json!(true));
    assert_eq!(result.state["mechanics"]["resting"]["wolf"]["reason"], json!("knockout"));
}

#[test]
fn scheduler_closes_combat_as_party_defeated() {
    let mut state = fixture();
    state["players"][0]["hp"] = json!(0);
    state["players"][0]["alive"] = json!(false);
    state["mechanics"]["death"]["heroes"]["hero"] = json!({ "status": "dead" });
    state["mechanics"]["death"]["campaign_status"] = json!("party_defeated");
    let journal = store();
    initialize(&journal, "NPC-PARTY-DEFEATED", state);
    let engine = dice(&[]);
    let result = block_on(run_npc_turn_scheduler(run("NPC-PARTY-DEFEATED", &journal, &engine, None))).expect("планировщик");
    assert_eq!(result.turns[0]["kind"], json!("combat-end"));
    assert_eq!(result.turns[0]["reason"], json!("party_defeated"));
}

#[test]
fn death_saves_end_combat_and_a_stable_party_wakes_after_hours() {
    let mut state = fixture();
    state["players"][0]["hp"] = json!(0);
    state["enemies"][0]["hp"] = json!(0);
    state["enemies"][0]["alive"] = json!(false);
    state["mechanics"]["conditions"]["hero"] = json!([{ "id": "unconscious" }]);
    state["mechanics"]["death"]["saving_throws"]["hero"] = json!({ "successes": 0, "failures": 0, "stable": false });
    let journal = store();
    initialize(&journal, "NPC-DEATH-SAVES", state);
    let engine = dice(&[10, 10, 10, 3]);
    let result = block_on(run_npc_turn_scheduler(run("NPC-DEATH-SAVES", &journal, &engine, None))).expect("планировщик");
    assert_eq!(result.state["mechanics"]["combat"]["active"], json!(false));
    assert_eq!(result.turns.iter().find(|turn| turn["kind"] == json!("combat-end")).map(|turn| turn["reason"].clone()), Some(json!("enemies_defeated")));
    assert_eq!(result.turns.iter().filter(|turn| turn["kind"] == json!("stable-recovery")).count(), 3);
    assert_eq!(result.state["players"][0]["hp"], json!(1));
    assert_eq!(result.events.iter().filter(|event| event["event_type"] == json!("DeathSavingThrowRolled")).count(), 3);
    assert_eq!(sk_rules::world_clock::world_time_seconds(&result.state), 10_818.0);
    let replayed = Journal::load(&journal, "NPC-DEATH-SAVES").expect("загрузка");
    assert_eq!(replayed.state["mechanics"]["death"], result.state["mechanics"]["death"]);
}

#[test]
fn stable_recovery_is_not_fast_forwarded_while_enemies_hold_the_field() {
    let mut state = fixture();
    state["players"][0]["hp"] = json!(0);
    state["mechanics"]["conditions"]["hero"] = json!([{ "id": "unconscious" }]);
    state["mechanics"]["death"]["saving_throws"]["hero"] = json!({ "successes": 0, "failures": 0, "stable": false });
    let journal = store();
    initialize(&journal, "NPC-HOSTILE-INCAPACITATION", state);
    let engine = dice(&[10, 10, 10]);
    let result = block_on(run_npc_turn_scheduler(run("NPC-HOSTILE-INCAPACITATION", &journal, &engine, None))).expect("планировщик");
    assert_eq!(result.turns.iter().find(|turn| turn["kind"] == json!("combat-end")).map(|turn| turn["reason"].clone()), Some(json!("party_incapacitated")));
    assert!(!result.turns.iter().any(|turn| turn["kind"] == json!("stable-recovery")));
    assert_eq!(sk_rules::world_clock::world_time_seconds(&result.state), 18.0);
    assert_eq!(result.state["mechanics"]["death"]["saving_throws"]["hero"], json!({ "successes": 0, "failures": 0, "stable": true }));
}

#[test]
fn scheduler_pauses_while_a_player_reaction_is_pending() {
    let mut state = fixture();
    state["mechanics"]["combat"]["active_index"] = json!(1);
    state["mechanics"]["combat"]["reaction_window"] = json!({
        "id": "reaction:test", "trigger": "enemy-left-reach", "actor_id": "hero", "source_actor_id": "wolf",
        "target_id": "wolf", "action_ids": ["opportunity-attack"], "action_options": [],
    });
    let journal = store();
    initialize(&journal, "NPC-REACTION-PAUSE", state);
    let engine = dice(&[]);
    let result = block_on(run_npc_turn_scheduler(run("NPC-REACTION-PAUSE", &journal, &engine, None))).expect("планировщик");
    assert!(result.turns.is_empty() && result.events.is_empty());
    assert_eq!(result.state_version, 0);
    assert_eq!(result.state["mechanics"]["combat"]["reaction_window"]["id"], json!("reaction:test"));
}

#[test]
fn max_turns_outside_its_range_is_a_range_error() {
    let journal = store();
    let engine = dice(&[]);
    let mut options = run("NPC-RANGE", &journal, &engine, None);
    options.max_turns = 0;
    assert!(matches!(block_on(run_npc_turn_scheduler(options)), Err(SchedulerError::Range(_))));
}

// --- координатор -------------------------------------------------------------------------

/// `fixture()` из `test/combat-turn-coordinator.test.mjs`.
fn clock_fixture(active_actor: &str, group: bool) -> Value {
    let initiative = if active_actor == "wolf" { json!([{ "actor_id": "wolf", "total": 20 }, { "actor_id": "hero", "total": 10 }]) } else { json!([{ "actor_id": "hero", "total": 20 }, { "actor_id": "wolf", "total": 10 }]) };
    let conditions = if active_actor == "wolf" { json!({ "wolf": [{ "id": "stunned", "duration": "until-own-turn-end" }] }) } else { json!({}) };
    normalize_campaign_state(&json!({
        "sessionCode": "TURN-CLOCK",
        "partyMemberIds": ["hero"],
        "players": [{ "id": "hero", "character": "Ада", "hp": 20, "maxHp": 20, "armor": 14, "speed": 30, "abilities": { "str": 14, "dex": 12, "con": 12, "int": 10, "wis": 10, "cha": 10 } }],
        "enemies": [{ "id": "wolf", "name": "Волк", "hp": 12, "maxHp": 12, "armor": 12, "speed": 40, "abilities": { "str": 12, "dex": 14, "con": 12, "int": 3, "wis": 12, "cha": 6 }, "alive": true }],
        "scene": { "turn": 1, "cells": [] },
        "mechanics": {
            "conditions": conditions,
            "combat": {
                "active": true, "round": 1, "active_index": 0, "initiative": initiative, "group_initiative": group, "turn_completed": [],
                "action_economy": {
                    "hero": { "action": true, "bonus_action": true, "reaction": true, "movement": true, "movement_spent": 0 },
                    "wolf": { "action": true, "bonus_action": true, "reaction": true, "movement": true, "movement_spent": 0 },
                },
            },
        },
    }))
    .expect("нормализация")
}

fn record_turn_start(journal: &EventStore, campaign: &str, state: Value, actor: &str) {
    initialize(journal, campaign, state);
    journal
        .commit(CommitRequest {
            campaign_id: campaign.into(),
            expected_state_version: 0,
            idempotency_key: format!("start:{campaign}"),
            command_id: Some(format!("start:{campaign}")),
            events: vec![json!({ "event_type": "TurnStarted", "actor_id": actor, "target_ids": [actor], "payload": { "round": 1, "active_index": 0 }, "source_rule_ids": ["srd_5_2_1:combat/turns"], "visibility": "public" })],
            ..Default::default()
        })
        .expect("начало хода");
}

/// Хозяин координатора теста: часы, таймеры и журналы обратных вызовов.
#[derive(Default)]
struct TestHost {
    now: Cell<f64>,
    timers: RefCell<Vec<(u64, f64, TimerAction)>>,
    committed: RefCell<Vec<Vec<Value>>>,
    errors: RefCell<Vec<Option<String>>>,
    skip_npc: bool,
    unclaimed: bool,
    npc_calls: Cell<usize>,
}

impl CoordinatorHost for TestHost {
    fn now(&self) -> f64 {
        self.now.get()
    }

    fn set_timer(&self, delay_ms: f64, action: TimerAction) -> u64 {
        let id = self.timers.borrow().len() as u64 + 1;
        self.timers.borrow_mut().push((id, delay_ms, action));
        id
    }

    fn is_seat_unclaimed(&self, _campaign_id: &str, _state: &Value, _actor_ids: &[String]) -> bool {
        self.unclaimed
    }

    fn run_npc_turns<'a>(&'a self, _campaign_id: &'a str) -> Option<HostFuture<'a, Result<SchedulerResult, SchedulerError>>> {
        if !self.skip_npc {
            return None;
        }
        self.npc_calls.set(self.npc_calls.get() + 1);
        Some(Box::pin(async { Ok(SchedulerResult { state: std::sync::Arc::new(Value::Null), state_version: 0, turns: Vec::new(), events: Vec::new() }) }))
    }

    fn on_committed(&self, _campaign_id: &str, _state: &Value, events: &[Value], _turns: Option<&[Value]>) {
        self.committed.borrow_mut().push(events.to_vec());
    }

    fn on_error(&self, error: &SchedulerError, _campaign_id: &str) {
        self.errors.borrow_mut().push(error.code().map(str::to_string));
    }
}

fn settings(timeout_ms: i64) -> CoordinatorSettings {
    CoordinatorSettings { timeout_ms: Some(timeout_ms), ..CoordinatorSettings::default() }
}

fn active_actor(state: &Value) -> Value {
    let combat = &state["mechanics"]["combat"];
    combat["initiative"][combat["active_index"].as_u64().unwrap_or(0) as usize]["actor_id"].clone()
}

#[test]
fn coordinator_finishes_the_npc_turn_and_opens_the_hero_clock() {
    let now = ms("2026-07-30T12:00:00.000Z");
    let journal = store_at(Arc::new(AtomicU64::new(now as u64)));
    record_turn_start(&journal, "NPC-PUSH", clock_fixture("wolf", false), "wolf");
    let host = TestHost { now: Cell::new(now as f64), ..TestHost::default() };
    let engine = dice(&[]);
    let coordinator = CombatTurnCoordinator::new(&journal, &engine, None, &host, &settings(120_000));
    block_on(coordinator.settle_now("NPC-PUSH"));
    let loaded = Journal::load(&journal, "NPC-PUSH").expect("загрузка");
    assert_eq!(active_actor(&loaded.state), json!("hero"));
    assert!(host.committed.borrow().iter().flatten().any(|event| event["event_type"] == json!("TurnEnded") && event["actor_id"] == json!("wolf")));
    assert_eq!(coordinator.clock_for("NPC-PUSH").map(|clock| clock["actor_ids"].clone()), Some(json!(["hero"])));
    assert_eq!(host.timers.borrow().last().map(|timer| timer.1), Some(120_000.0));
    coordinator.close();
}

#[test]
fn an_expired_deadline_commits_one_replay_safe_auto_skip() {
    let start = ms("2026-07-30T12:00:00.000Z");
    let clock = Arc::new(AtomicU64::new(start as u64));
    let journal = store_at(clock.clone());
    record_turn_start(&journal, "TIMEOUT-REPLAY", clock_fixture("hero", false), "hero");
    clock.store((start + 30_000) as u64, Ordering::SeqCst);
    let host = TestHost { now: Cell::new((start + 30_000) as f64), skip_npc: true, ..TestHost::default() };
    let engine = dice(&[]);
    let coordinator = CombatTurnCoordinator::new(&journal, &engine, None, &host, &settings(20_000));
    block_on(coordinator.settle_now("TIMEOUT-REPLAY"));
    block_on(coordinator.settle_now("TIMEOUT-REPLAY"));
    assert!(host.errors.borrow().is_empty());
    let events = journal.get_events("TIMEOUT-REPLAY", 0, None).expect("события");
    let skipped: Vec<&Value> = events.iter().filter(|event| event["event_type"] == json!("TurnEnded") && event["payload"]["auto_skipped"] == json!(true)).collect();
    assert_eq!(skipped.len(), 1);
    assert_eq!(skipped[0]["payload"]["auto_skip_reason"], json!("turn-timeout"));
    assert!(skipped[0]["payload"].get("seat_unclaimed").is_none(), "у героя есть игрок: отметки пустого места нет");
    let key = js::s(skipped[0].get("idempotency_key"));
    let parts: Vec<&str> = key.split(':').collect();
    assert_eq!(&parts[..4], ["turn-timeout", "TIMEOUT-REPLAY", "r1", "i0"], "{key}");
    assert!(parts[4].len() == 20 && parts[5].len() == 20, "{key}");
    let loaded = Journal::load(&journal, "TIMEOUT-REPLAY").expect("загрузка");
    assert_eq!(loaded.state["mechanics"]["combat"]["active_index"], json!(1));
}

/// Движок, падающий на первом разборе (`flakyEngine` теста JS).
struct FlakyEngine {
    inner: RefCell<RulesEngine>,
    attempts: Cell<usize>,
}

impl NpcRulesEngine for FlakyEngine {
    fn resolve_plan(&self, commands: &[Value], state: &Value, context: &Value) -> Result<Value, Halt> {
        self.attempts.set(self.attempts.get() + 1);
        if self.attempts.get() == 1 {
            return Err(Halt::Fault(Fault::new("Error", "временная ошибка диска")));
        }
        self.inner.resolve_plan(commands, state, context)
    }
}

#[test]
fn an_ordinary_auto_skip_error_schedules_a_delayed_retry() {
    let start = ms("2026-07-30T12:00:00.000Z");
    let clock = Arc::new(AtomicU64::new(start as u64));
    let journal = store_at(clock.clone());
    record_turn_start(&journal, "RETRY-AFTER-ERROR", clock_fixture("hero", false), "hero");
    clock.store((start + 30_000) as u64, Ordering::SeqCst);
    let host = TestHost { now: Cell::new((start + 30_000) as f64), skip_npc: true, ..TestHost::default() };
    let engine = FlakyEngine { inner: dice(&[]), attempts: Cell::new(0) };
    let coordinator = CombatTurnCoordinator::new(&journal, &engine, None, &host, &CoordinatorSettings { timeout_ms: Some(20_000), retry_base_delay_ms: json!(100), retry_max_delay_ms: json!(1_000), ..CoordinatorSettings::default() });
    block_on(coordinator.settle_now("RETRY-AFTER-ERROR"));
    assert_eq!(engine.attempts.get(), 1);
    assert_eq!(host.errors.borrow().len(), 1);
    assert_eq!(host.timers.borrow().len(), 1);
    assert_eq!(host.timers.borrow()[0].1, 100.0);
    let action = host.timers.borrow()[0].2.clone();
    coordinator.timer_fired(&action);
    block_on(coordinator.run_queued());
    assert_eq!(engine.attempts.get(), 2);
    let loaded = Journal::load(&journal, "RETRY-AFTER-ERROR").expect("загрузка");
    assert_eq!(loaded.state["mechanics"]["combat"]["active_index"], json!(1));
    assert_eq!(host.errors.borrow().len(), 1);
}

/// Журнал с вечным конфликтом версии на коммите.
struct ConflictingJournal<'a> {
    inner: &'a EventStore,
    commits: Cell<usize>,
}

impl Journal for ConflictingJournal<'_> {
    fn load(&self, campaign_id: &str) -> StoreResult<Loaded> {
        Journal::load(self.inner, campaign_id)
    }

    fn commit(&self, _request: CommitRequest) -> StoreResult<CommitResult> {
        self.commits.set(self.commits.get() + 1);
        Err(StoreError::new("STATE_VERSION_CONFLICT", "устойчивый конфликт"))
    }

    fn get_by_idempotency_key(&self, _campaign_id: &str, _key: &str) -> StoreResult<Option<CommitResult>> {
        Ok(None)
    }
}

impl NpcTurnJournal for ConflictingJournal<'_> {}

#[test]
fn a_version_conflict_retries_only_with_bounded_exponential_delay() {
    let start = ms("2026-07-30T12:00:00.000Z");
    let clock = Arc::new(AtomicU64::new(start as u64));
    let backing = store_at(clock.clone());
    record_turn_start(&backing, "CONFLICT-BACKOFF", clock_fixture("hero", false), "hero");
    let journal = ConflictingJournal { inner: &backing, commits: Cell::new(0) };
    let host = TestHost { now: Cell::new((start + 30_000) as f64), skip_npc: true, ..TestHost::default() };
    let engine = dice(&[]);
    let coordinator = CombatTurnCoordinator::new(
        &journal,
        &engine,
        None,
        &host,
        &CoordinatorSettings { timeout_ms: Some(20_000), retry_base_delay_ms: json!(100), retry_max_delay_ms: json!(400), retry_backoff_steps: json!(3), ..CoordinatorSettings::default() },
    );
    block_on(coordinator.settle_now("CONFLICT-BACKOFF"));
    assert_eq!(journal.commits.get(), 1);
    assert_eq!(coordinator.queued(), 0, "конфликт не запускает горячий цикл");
    for _ in 0..3 {
        let action = host.timers.borrow().last().map(|timer| timer.2.clone()).expect("таймер повтора");
        coordinator.timer_fired(&action);
        block_on(coordinator.run_queued());
    }
    assert_eq!(journal.commits.get(), 4);
    assert_eq!(host.timers.borrow().iter().map(|timer| timer.1).collect::<Vec<_>>(), [100.0, 200.0, 400.0, 400.0]);
    assert!(host.errors.borrow().is_empty(), "ожидаемые конфликты не засоряют журнал ошибок");
}

#[test]
fn an_unclaimed_hero_seat_gets_the_short_deadline() {
    let start = ms("2026-07-30T12:00:00.000Z");
    for (campaign, unclaimed, expected) in [("SEAT-FREE", true, 3_000.0), ("SEAT-TAKEN", false, 120_000.0)] {
        let journal = store_at(Arc::new(AtomicU64::new(start as u64)));
        record_turn_start(&journal, campaign, clock_fixture("hero", false), "hero");
        let host = TestHost { now: Cell::new(start as f64), skip_npc: true, unclaimed, ..TestHost::default() };
        let engine = dice(&[]);
        let coordinator = CombatTurnCoordinator::new(&journal, &engine, None, &host, &settings(120_000));
        block_on(coordinator.settle_now(campaign));
        assert_eq!(host.timers.borrow().last().map(|timer| timer.1), Some(expected), "{campaign}");
        assert_eq!(coordinator.clock_for(campaign).map(|clock| clock["duration_ms"].clone()), Some(json!(expected as i64)));
    }
}

#[test]
fn players_keep_their_turn_and_reaction_after_a_day_offline() {
    let start = ms("2026-07-30T12:00:00.000Z");
    for (campaign, group, reaction) in [("SOLO", false, false), ("GROUP", true, false), ("REACTION", false, true)] {
        let mut state = clock_fixture("hero", group);
        let combat = &mut state["mechanics"]["combat"];
        combat["turn_started_at"] = json!(sk_core::clock::iso(start));
        if reaction {
            combat["reaction_window"] = json!({ "id": "window", "actor_id": "hero", "opened_at": sk_core::clock::iso(start) });
        }
        let journal = CurrentJournal { current: RefCell::new((state, 1)) };
        let host = TestHost { now: Cell::new(start as f64), skip_npc: true, ..TestHost::default() };
        let engine = dice(&[]);
        for elapsed in [0, 86_400_000] {
            host.now.set((start + elapsed) as f64);
            let coordinator = CombatTurnCoordinator::new(&journal, &engine, None, &host, &CoordinatorSettings::default());
            block_on(coordinator.settle_now(campaign));
            assert!(host.errors.borrow().is_empty());
            assert!(host.timers.borrow().is_empty());
            assert!(coordinator.clock_for(campaign).is_none());
        }
    }
}

/// Пропуск хода героя без игрока несёт отметку пустого места: хроника пишет
/// «у героя нет игрока», а не «время хода вышло».
#[test]
fn an_unclaimed_seat_auto_skip_is_marked_in_the_event() {
    let start = ms("2026-07-30T12:00:00.000Z");
    let clock = Arc::new(AtomicU64::new(start as u64));
    let journal = store_at(clock.clone());
    record_turn_start(&journal, "SEAT-SKIP", clock_fixture("hero", false), "hero");
    clock.store((start + 5_000) as u64, Ordering::SeqCst);
    let host = TestHost { now: Cell::new((start + 5_000) as f64), skip_npc: true, unclaimed: true, ..TestHost::default() };
    let engine = dice(&[]);
    let coordinator = CombatTurnCoordinator::new(&journal, &engine, None, &host, &CoordinatorSettings::default());
    block_on(coordinator.settle_now("SEAT-SKIP"));
    assert!(host.errors.borrow().is_empty());
    let events = journal.get_events("SEAT-SKIP", 0, None).expect("события");
    let skipped: Vec<&Value> = events.iter().filter(|event| event["event_type"] == json!("TurnEnded") && event["payload"]["auto_skipped"] == json!(true)).collect();
    assert_eq!(skipped.len(), 1);
    assert_eq!(skipped[0]["payload"]["auto_skip_reason"], json!("turn-timeout"));
    assert_eq!(skipped[0]["payload"]["seat_unclaimed"], json!(true));
}

#[test]
fn owner_activity_extends_the_deadline_up_to_the_ceiling() {
    let mut state = clock_fixture("hero", false);
    state["mechanics"]["combat"]["turn_started_at"] = json!("2026-07-30T12:00:00.000Z");
    let at = |activity: Option<&str>| {
        let options = ClockOptions { timeout_ms: json!(60_000), now: ms("2026-07-30T12:00:50.000Z") as f64, previous_clock: None, activity_at: activity.map(|iso| json!(iso)) };
        combat_turn_clock(&state, &[], &options).expect("часы").expect("часы есть")
    };
    assert_eq!(at(None)["deadline_at"], json!("2026-07-30T12:01:00.000Z"));
    assert!(at(None).get("activity_at").is_none(), "без действия часы прежние");
    assert_eq!(at(Some("2026-07-30T12:00:50.000Z"))["deadline_at"], json!("2026-07-30T12:01:50.000Z"));
    assert_eq!(at(Some("2026-07-30T12:02:30.000Z"))["deadline_at"], json!("2026-07-30T12:03:00.000Z"), "потолок — {ACTIVE_TURN_LIMIT_FACTOR} срока");
}

#[test]
fn only_the_clock_owner_economy_changes_the_activity_key() {
    let state = clock_fixture("hero", false);
    let before = turn_activity_key(&state).expect("отпечаток");
    let mut wolf_acted = state.clone();
    wolf_acted["mechanics"]["combat"]["action_economy"]["wolf"]["action"] = json!(false);
    assert_eq!(turn_activity_key(&wolf_acted).expect("отпечаток"), before);
    let mut hero_moved = state;
    hero_moved["mechanics"]["combat"]["action_economy"]["hero"]["movement_spent"] = json!(15);
    assert_ne!(turn_activity_key(&hero_moved).expect("отпечаток"), before);
}

/// Журнал из одного изменяемого состояния (`eventStore: { load }` теста JS).
struct CurrentJournal {
    current: RefCell<(Value, i64)>,
}

impl Journal for CurrentJournal {
    fn load(&self, campaign_id: &str) -> StoreResult<Loaded> {
        let (state, version) = self.current.borrow().clone();
        Ok(Loaded { campaign_id: campaign_id.into(), state_version: version, current_state_version: version, state: std::sync::Arc::new(state), reducer_version: 1, metadata: json!({}), events_applied: 0 })
    }

    fn commit(&self, _request: CommitRequest) -> StoreResult<CommitResult> {
        Err(StoreError::new("UNEXPECTED_COMMIT", "коммита быть не должно"))
    }

    fn get_by_idempotency_key(&self, _campaign_id: &str, _key: &str) -> StoreResult<Option<CommitResult>> {
        Ok(None)
    }
}

impl NpcTurnJournal for CurrentJournal {}

#[test]
fn coordinator_extends_the_deadline_after_the_hero_acts() {
    let start = ms("2026-07-30T12:00:00.000Z") as f64;
    let mut state = clock_fixture("hero", false);
    state["mechanics"]["combat"]["turn_started_at"] = json!("2026-07-30T12:00:00.000Z");
    state["mechanics"]["combat"]["turn_started_event_id"] = json!("turn-start");
    let journal = CurrentJournal { current: RefCell::new((state.clone(), 1)) };
    let host = TestHost { now: Cell::new(start), skip_npc: true, ..TestHost::default() };
    let engine = dice(&[]);
    let coordinator = CombatTurnCoordinator::new(&journal, &engine, None, &host, &settings(120_000));
    block_on(coordinator.settle_now("ACTIVE-HERO"));
    assert_eq!(host.timers.borrow().last().map(|timer| timer.1), Some(120_000.0));
    host.now.set(start + 100_000.0);
    let mut moved = state;
    moved["mechanics"]["combat"]["action_economy"]["hero"]["movement_spent"] = json!(10);
    *journal.current.borrow_mut() = (moved.clone(), 2);
    block_on(coordinator.settle_now("ACTIVE-HERO"));
    assert_eq!(host.timers.borrow().last().map(|timer| timer.1), Some(120_000.0));
    assert_eq!(coordinator.clock_for("ACTIVE-HERO").map(|clock| clock["activity_at"].clone()), Some(json!(sk_core::clock::iso((start + 100_000.0) as i64))));
    host.now.set(start + 130_000.0);
    *journal.current.borrow_mut() = (moved, 3);
    block_on(coordinator.settle_now("ACTIVE-HERO"));
    assert_eq!(host.timers.borrow().last().map(|timer| timer.1), Some(90_000.0));
}

fn hold_journal() -> CurrentJournal {
    CurrentJournal { current: RefCell::new((normalize_campaign_state(&json!({ "players": [], "enemies": [], "mechanics": {} })).expect("состояние"), 1)) }
}

#[test]
fn a_hold_delays_autoplay_until_released() {
    let journal = hold_journal();
    let host = TestHost { skip_npc: true, ..TestHost::default() };
    let engine = dice(&[]);
    let coordinator = CombatTurnCoordinator::new(&journal, &engine, None, &host, &CoordinatorSettings::default());
    let release = coordinator.hold("hold-camp", None);
    coordinator.nudge("HOLD-CAMP");
    let mut pending = Box::pin(coordinator.run_queued());
    assert!(poll_once(&mut pending).is_none());
    assert_eq!(host.npc_calls.get(), 0, "пока ход идёт к летописи, координатор не играет за NPC");
    coordinator.release(&release);
    assert!(poll_once(&mut pending).is_some());
    assert_eq!(host.npc_calls.get(), 1, "после отпускания автоход продолжается");
    drop(pending);
    coordinator.release(&release);
    coordinator.nudge("HOLD-CAMP");
    block_on(coordinator.run_queued());
    assert_eq!(host.npc_calls.get(), 2, "повторное отпускание ничего не держит");
    coordinator.close();
}

#[test]
fn a_forgotten_hold_is_released_by_its_limit() {
    let journal = hold_journal();
    let host = TestHost { skip_npc: true, ..TestHost::default() };
    let engine = dice(&[]);
    let coordinator = CombatTurnCoordinator::new(&journal, &engine, None, &host, &CoordinatorSettings::default());
    coordinator.hold("stuck-camp", Some(&json!(500)));
    coordinator.nudge("stuck-camp");
    let mut pending = Box::pin(coordinator.run_queued());
    assert!(poll_once(&mut pending).is_none());
    assert_eq!(host.npc_calls.get(), 0);
    let limit = host.timers.borrow().iter().find(|timer| timer.1 == 500.0).map(|timer| timer.2.clone()).expect("у удержания есть предел");
    coordinator.timer_fired(&limit);
    assert!(poll_once(&mut pending).is_some());
    assert_eq!(host.npc_calls.get(), 1, "по пределу автоход идёт сам");
}

fn wounded_allies(spells: Value) -> Value {
    let mut state = fixture();
    state["ruleset_id"] = json!("srd_5_2_1");
    state["mechanics"]["combat"]["active_index"] = json!(1);
    state["enemies"][0]["spellcasting"] = json!({
        "ability": "wis", "attack_bonus": 4, "save_dc": 12, "spells": spells
    });
    for (id, x, hp) in [("far", 8, 1), ("near", 4, 5)] {
        let ally = json!({"id": id, "hp": hp, "maxHp": 20, "x": x, "y": 1, "alive": true});
        state["enemies"].as_array_mut().unwrap().push(ally);
        state["mechanics"]["positions"][id] = json!({"x": x, "y": 1});
    }
    state
}

#[test]
fn healer_helps_the_most_wounded_reachable_ally() {
    let state = wounded_allies(json!([{"id":"cure-wounds","uses":1}]));
    let plan = plan_npc_turn(&state, "wolf").unwrap();
    assert_eq!(plan[0]["target_id"], "near", "{plan:?}");
    let journal = store();
    initialize(&journal, "NPC-UNIT", state);
    let engine = bounded();
    let result = block_on(run_npc_turn_scheduler(run("NPC-UNIT", &journal, &engine, None))).unwrap();
    assert!(result.state["enemies"][2]["hp"].as_i64().unwrap() > 5);
    assert_eq!(result.state["enemies"][1]["hp"], 1);
    assert_eq!(result.state["activePlayerId"], "hero");
}

#[test]
fn bonus_healing_leaves_the_attack_and_respects_the_daily_limit() {
    let mut state = wounded_allies(json!([{"id":"healing-word","uses":1}]));
    let plan = plan_npc_turn(&state, "wolf").unwrap();
    assert_eq!(plan[0]["spell_id"], "healing-word");
    assert_eq!(plan[0]["target_id"], "far");
    let journal = store();
    initialize(&journal, "NPC-UNIT", state.clone());
    let engine = bounded();
    let result = block_on(run_npc_turn_scheduler(run("NPC-UNIT", &journal, &engine, None))).unwrap();
    assert_eq!(result.turns[0]["commands"], json!(["CastSpell", "MoveActor", "MakeAttack", "EndTurn"]));
    assert_eq!(result.state["enemies"][1]["hp"], 5);
    assert_eq!(result.state["players"][0]["hp"], 26);
    assert_eq!(sk_rules::combat::monsters::monster_spell_uses_spent(&result.state, "wolf", "healing-word"), 1);
    state["mechanics"]["conditions"]["wolf"] = result.state["mechanics"]["conditions"]["wolf"].clone();
    assert!(plan_npc_turn(&state, "wolf").unwrap().iter().all(|command| command["command_type"] != "CastSpell"));
}

#[test]
fn cornered_archer_still_fires_when_movement_or_bonus_is_spent() {
    for (movement_spent, bonus) in [(10, true), (0, false)] {
        let mut state = fixture();
        state["mechanics"]["combat"]["active_index"] = json!(1);
        state["mechanics"]["positions"]["hero"] = json!({"x":2,"y":1});
        state["players"][0]["x"] = json!(2);
        state["enemies"][0]["traits"] = json!([{"id":"nimble-escape"}]);
        state["enemies"][0]["action_profiles"] = json!([{"id":"shortbow","kind":"ranged","attack_modifier":4,"range_feet":320,"normal_range_feet":80,"damage_type":"piercing","damage_expression":"1d6+2"}]);
        state["mechanics"]["combat"]["action_economy"]["wolf"]["movement_spent"] = json!(movement_spent);
        state["mechanics"]["combat"]["action_economy"]["wolf"]["bonus_action"] = json!(bonus);
        let journal = store();
        initialize(&journal, "NPC-UNIT", state);
        let engine = bounded();
        let result = block_on(run_npc_turn_scheduler(run("NPC-UNIT", &journal, &engine, None))).unwrap();
        assert_eq!(result.turns[0]["commands"], json!(["MakeAttack", "EndTurn"]));
        assert_eq!(result.state["players"][0]["hp"], 25);
    }
}

#[test]
fn caster_conserves_a_limited_spell_against_a_badly_wounded_target() {
    let mut state = fixture();
    state["mechanics"]["combat"]["active_index"] = json!(1);
    state["enemies"][0]["spellcasting"] = json!({"ability":"int", "attack_bonus":6,"save_dc":14,"caster_level":1,"spells":[{"id":"fire-bolt","uses":"at-will"},{"id":"magic-missile","uses":1}]});
    assert_eq!(plan_npc_turn(&state, "wolf").unwrap()[0]["spell_id"], "magic-missile");
    state["players"][0]["hp"] = json!(2);
    assert_eq!(plan_npc_turn(&state, "wolf").unwrap()[0]["spell_id"], "fire-bolt");
}

#[test]
fn controller_chooses_a_second_target_without_replacing_concentration() {
    let mut state = two_targets_on_npc_turn();
    state["ruleset_id"] = json!("srd_5_2_1");
    state["enemies"][0]["spellcasting"] = json!({"ability":"wis","save_dc":12,"attack_bonus":4,"spells":[{"id":"hold-person","uses":1},{"id":"command","uses":2}]});
    state["mechanics"]["conditions"]["hero"] = json!([{"id":"paralyzed"}]);
    let plan = plan_npc_turn(&state, "wolf").unwrap();
    assert_eq!(plan[0]["spell_id"], "hold-person");
    assert_eq!(plan[0]["target_id"], "second");
    state["mechanics"]["concentration"]["wolf"] = json!({"spell_id":"hold-person","effect_id":"existing"});
    let plan = plan_npc_turn(&state, "wolf").unwrap();
    assert_eq!(plan[0]["spell_id"], "command", "{plan:?}");
    assert_eq!(plan[0]["spell_option"], "halt");
    assert_eq!(plan[0]["target_id"], "second");
    state["mechanics"]["conditions"]["second"] = json!([{"id":"hidden"}]);
    assert!(plan_npc_turn(&state, "wolf").unwrap().iter().all(|command| command["command_type"] != "CastSpell"));
}

fn archer_2014() -> Value {
    let mut state = two_targets_on_npc_turn();
    state["ruleset_id"] = json!("dnd_5e_2014");
    state["ruleset_version"] = json!("2014.1.0");
    state["enabled_rule_packs"] = json!(["dnd_5e_2014"]);
    state["scene"] = json!({"turn":1, "cells":cells(9,3)});
    for (index, id, x) in [(0, "hero", 0), (1, "second", 6)] {
        state["players"][index]["x"] = json!(x);
        state["mechanics"]["positions"][id]["x"] = json!(x);
    }
    state["enemies"][0]["action_profiles"] = json!([{
        "id":"shortbow", "kind":"ranged", "attack_modifier":4, "range_feet":320,
        "normal_range_feet":80, "damage_type":"piercing", "damage_expression":"1d6+2"
    }]);
    state
}

#[test]
fn creature_debuff_only_targets_visible_opponents_2014() {
    let mut state = archer_2014();
    for player in state["players"].as_array_mut().unwrap() { player["creature_type"] = json!("humanoid"); }
    state["enemies"][0]["spellcasting"] = json!({"ability":"wis","save_dc":12,"attack_bonus":4,"spells":[{"id":"hold-person","uses":1}]});
    let mut ally = state["enemies"][0].clone();
    ally["creature_type"] = json!("humanoid");
    ally["id"] = json!("ally");
    ally["x"] = json!(2);
    state["enemies"].as_array_mut().unwrap().push(ally);
    state["mechanics"]["positions"]["ally"] = json!({"x":2,"y":1});
    state["mechanics"]["conditions"]["hero"] = json!([{"id":"hidden"}]);
    // Без материального компонента даже видимая цель не даёт права на заклинание.
    assert!(plan_npc_turn(&state, "wolf").unwrap().iter().all(|command| command["command_type"] != "CastSpell"));
    state["enemies"][0]["loadout"] = sk_economy::enemy_loadouts::enemy_loadout_for(Some(&json!({
        "statBlockId":"dnd_5e_2014:monster:cult-fanatic", "ownerId":"wolf", "block":state["enemies"][0]
    }))).unwrap();
    let plan = plan_npc_turn(&state, "wolf").unwrap();
    assert_eq!(plan[0]["spell_id"], "hold-person", "{plan:?}");
    assert_eq!(plan[0]["target_id"], "second");
    state["mechanics"]["conditions"]["second"] = json!([{"id":"invisible"}]);
    assert!(plan_npc_turn(&state, "wolf").unwrap().iter().all(|command| command["command_type"] != "CastSpell"));
}

#[test]
fn observed_fire_makes_a_caster_choose_another_element_without_using_a_hidden_target() {
    let mut state = archer_2014();
    state["players"][0]["damage_immunities"] = json!(["fire"]);
    state["mechanics"]["conditions"]["second"] = json!([{"id":"invisible"}]);
    state["enemies"][0]["spellcasting"] = json!({
        "ability":"int","attack_bonus":6,"save_dc":14,"caster_level":1,
        "spells":[{"id":"fire-bolt","uses":"at-will"},{"id":"ray-of-frost","uses":"at-will"}]
    });
    let first = plan_npc_turn(&state, "wolf").unwrap().remove(0);
    assert_eq!(first["spell_id"], "fire-bolt", "{first}");
    let mut next = chuul_step(&state, first, &[15, 3]).unwrap()["state"].clone();
    assert_eq!(next["players"][0]["hp"], 30);
    for who in ["wolf", "second", "hero"] {
        next = chuul_step(&next, json!({"command_type":"EndTurn","actor_id":who}), &[]).unwrap()["state"].clone();
    }
    let second = plan_npc_turn(&next, "wolf").unwrap().remove(0);
    assert_eq!(second["spell_id"], "ray-of-frost", "{second}");
    assert_eq!(second["target_id"], "hero");
    let result = chuul_step(&next, second, &[15, 3]).unwrap();
    assert_eq!(result["state"]["players"][0]["hp"], 27);
}

#[test]
fn observed_fire_leaves_a_mixed_attack_and_a_useful_cone_available() {
    let mut state = archer_2014();
    state["enemies"][0]["origin"] = json!({"kind":"authored-npc"});
    state["enemies"][0]["provenance"] = json!({"kind":"server-owned-authored-npc-profile"});
    state["players"][0]["damage_immunities"] = json!(["fire"]);
    state["enemies"][0]["action_profiles"][0]["damage_type"] = json!("fire");
    state["enemies"][0]["action_profiles"][0]["on_hit"] = json!({"damage_type":"cold","damage_expression":"1d4"});
    state["mechanics"]["positions"]["second"] = json!({"x":1,"y":1});
    state["players"][1]["x"] = json!(1);
    state["enemies"][0]["special_actions"] = json!([{
        "id":"breath","kind":"save_area","area":{"shape":"cone","length_ft":30},
        "damage":[{"expression":"6d6","type":"fire"}],"save":{"dc":18,"ability":"dex","success":"half_damage"}
    }]);
    let command = plan_npc_turn(&state, "wolf").unwrap().remove(0);
    assert_eq!(command["action_id"], "breath", "{command}");
    let result = bounded().resolve_plan(&[command], &state, &json!({"isAdmin":true,"isNpcScheduler":true,"serverAuthoritativeCombat":true})).unwrap();
    let mut after = result["state"].clone();
    assert_eq!(after["players"][0]["hp"], 30);
    assert!(after["players"][1]["hp"].as_i64().unwrap() < 30);
    assert!(sk_rules::combat::observations::observed_immunity(&after, "wolf", "hero", Some(&json!("fire"))));
    assert_eq!(plan_npc_turn(&after, "wolf").unwrap()[0]["command_type"], "EndTurn");
    for who in ["wolf", "second", "hero"] {
        after = chuul_step(&after, json!({"command_type":"EndTurn","actor_id":who}), &[]).unwrap()["state"].clone();
    }
    assert_eq!(plan_npc_turn(&after, "wolf").unwrap()[0]["action_id"], "breath");
    after["mechanics"]["conditions"]["second"] = json!([{"id":"invisible"}]);
    let mixed = plan_npc_turn(&after, "wolf").unwrap().remove(0);
    assert_eq!(mixed["action_id"], "shortbow", "{mixed}");
    assert_eq!(mixed["target_id"], "hero");
    let hit = chuul_step(&after, mixed, &[15, 3, 2]).unwrap();
    assert_eq!(hit["state"]["players"][0]["hp"], 28);
    after["enemies"][0]["action_profiles"][0]["on_hit"] = Value::Null;
    assert_eq!(event_types_of_commands(&plan_npc_turn(&after, "wolf").unwrap()), ["EndTurn"]);
}

#[test]
fn observed_fire_changes_legendary_target_then_action_without_spending_an_extra_use() {
    use sk_turns::npc_turn_scheduler::plan_legendary_action;
    let mut state = archer_2014();
    state["mechanics"]["combat"]["active_index"] = json!(0);
    state["mechanics"]["combat"]["round"] = json!(2);
    // Три настоящих окна до следующего хода босса. Третья цель скрыта.
    state["partyMemberIds"] = json!(["hero","second","hidden"]);
    state["players"].as_array_mut().unwrap().push(json!({"id":"hidden","hp":30,"maxHp":30,"x":4,"y":1}));
    state["mechanics"]["positions"]["hidden"] = json!({"x":4,"y":1});
    state["mechanics"]["conditions"]["hidden"] = json!([{"id":"hidden"}]);
    state["mechanics"]["combat"]["initiative"] = json!([
        {"actor_id":"hero","total":20},{"actor_id":"second","total":18},{"actor_id":"hidden","total":16},{"actor_id":"wolf","total":10}
    ]);
    state["battleLog"] = json!([{"type":"turn-end","actorId":"second","round":1}]);
    state["enemies"][0]["legendary"] = json!({"uses":3,"actions":[
        {"id":"flame","kind":"save","save_dc":20,"damage_expression":"1d6","range_feet":20,"damage_type":"fire"},
        {"id":"tail","kind":"attack","attack_modifier":8,"damage_expression":"1d6","range_feet":20,"damage_type":"bludgeoning"}
    ]});
    for hero in state["players"].as_array_mut().unwrap() {
        hero["damage_immunities"] = json!(["fire"]);
    }
    let choose = |state: &Value| plan_legendary_action(state, "wolf").unwrap().unwrap();
    let first = choose(&state);
    assert_eq!(first["legendary_action_id"], "flame");
    assert_eq!(first["target_id"], "hero");
    let result = chuul_step(&state, first, &[3, 5]).unwrap();
    let after = result["state"].clone();
    assert!(sk_rules::combat::observations::observed_immunity(&after, "wolf", "hero", Some(&json!("fire"))));
    assert!(plan_legendary_action(&after, "wolf").unwrap().is_none());
    let end = |state: &Value, id: &str| chuul_step(state, json!({"command_type":"EndTurn","actor_id":id}), &[]).unwrap()["state"].clone();
    let after = end(&after, "hero");
    let second = choose(&after);
    assert_eq!(second["target_id"], "second", "{second}");
    assert_eq!(second["legendary_action_id"], "flame");
    let result = chuul_step(&after, second, &[3, 5]).unwrap();
    let last = end(&result["state"], "second");
    let third = choose(&last);
    assert_eq!(third["legendary_action_id"], "tail");
    let used = chuul_step(&last, third, &[15, 3]).unwrap();
    assert_eq!(used["state"]["players"][0]["hp"], 27);
    assert!(used["events"].as_array().unwrap().iter().any(|e| e["event_type"] == "LegendaryActionUsed" && e["payload"]["uses_after"] == 3));
}

fn chuul_2014() -> Value {
    let mut state = archer_2014();
    let catalog: Value = serde_json::from_str(include_str!("../../../../data/compendia/dnd_5e_2014/monsters.json")).unwrap();
    let record = catalog["monsters"].as_array().unwrap().iter().find(|m| m["id"] == "dnd_5e_2014:monster:chuul").unwrap();
    let mut enemy = sk_combat_content::combat_lab_monsters::enemy_from_2014(record, Some(&json!({"x":2,"y":1})), 0.0);
    enemy["id"] = json!("wolf"); // Сохраняем идентификатор участника в очереди и экономике.
    state["enemies"][0] = enemy;
    state["mechanics"]["positions"]["wolf"] = json!({"x":2,"y":1});
    state["players"][0]["x"] = json!(1);
    state["mechanics"]["positions"]["hero"]["x"] = json!(1);
    state["players"][1]["x"] = json!(8);
    state["mechanics"]["positions"]["second"]["x"] = json!(8);
    state
}

#[test]
fn chuul_scheduler_uses_two_pincers_then_one_save_and_replays() {
    let journal = store();
    // Вне обычного подхода и досягаемости клешни остаётся второй герой.
    let mut state = chuul_2014();
    state["scene"]["cells"] = json!(cells(16, 3));
    state["players"][1]["x"] = json!(14);
    state["mechanics"]["positions"]["second"]["x"] = json!(14);
    initialize(&journal, "CHUUL", state);
    let engine = dice(&[15, 3, 3, 15, 3, 3, 2]);
    let result = block_on(run_npc_turn_scheduler(run("CHUUL", &journal, &engine, None))).expect("планировщик");
    let events = &result.events;
    let actions: Vec<_> = events.iter().filter(|e| matches!(e["event_type"].as_str(), Some("AttackResolved" | "CombatActionUsed"))).map(|e| &e["payload"]["action_id"]).collect();
    assert_eq!(actions, ["pincer", "pincer", "tentacles"], "{:?}", event_types(events));
    let conditions = sk_core::game::conditions(&result.state, "hero");
    assert_eq!(conditions.iter().filter(|c| c["id"] == "grappled" && c["escape_dc"] == 14 && c["source_actor"] == "wolf").count(), 1, "{}",result.state["mechanics"]["conditions"]);
    assert!(conditions.iter().any(|c| c["id"] == "poisoned" && c["save_dc"] == 13 && c["save_ability"] == "con"));
    assert!(conditions.iter().any(|c| c["id"] == "paralyzed"));
    assert_eq!(Journal::load(&journal, "CHUUL").unwrap().state["mechanics"], result.state["mechanics"]);
    assert!(block_on(run_npc_turn_scheduler(run("CHUUL", &journal, &engine, None))).unwrap().events.is_empty());
}

fn chuul_step(state: &Value, command: Value, rolls: &[i64]) -> Result<Value, Halt> {
    let scheduler = command["actor_id"] == "wolf";
    let context = json!({"isAdmin": true, "isNpcScheduler": scheduler, "serverAuthoritativeCombat":true});
    dice(rolls).resolve_plan(&[command], state, &context)
}

fn pincer(state: &Value, target: &str, index: i64, rolls: &[i64]) -> Result<Value, Halt> {
    let command = json!({"command_type":"MakeAttack","actor_id":"wolf","action_id":"pincer","target_id":target,
        "monster_ability":"multiattack","multiattack_index":index,"multiattack_count":2});
    chuul_step(state, command, rolls)
}

fn tentacles() -> Value {
    json!({"command_type":"UseMonsterAction","actor_id":"wolf","action_id":"tentacles","target_id":"hero"})
}

fn hero_turn(mut state: Value) -> Value {
    state["mechanics"]["combat"]["active_index"] = json!(0);
    state["activePlayerId"] = json!("hero");
    state
}

fn has_hero_condition(state: &Value, id: &str) -> bool {
    sk_core::game::conditions(state, "hero").iter().any(|c| c["id"] == id)
}

#[test]
fn chuul_repeat_save_and_escape_resolve_independently() {
    let mut initial = chuul_2014();
    initial["mechanics"]["conditions"] = json!({});
    let first = pincer(&initial, "hero", 1, &[15,3,3]).unwrap();
    let second = pincer(&first["state"], "hero", 2, &[1]).unwrap();
    let poisoned = chuul_step(&second["state"], tentacles(), &[2]).unwrap();
    assert_eq!(poisoned["state"]["mechanics"]["combat"]["action_economy"]["wolf"]["attacks_used"], 2);
    assert_eq!(chuul_step(&poisoned["state"], tentacles(), &[]).unwrap_err().code(), Some("MONSTER_ACTION_SPENT"));
    let state = hero_turn(poisoned["state"].clone());
    let escape = json!({"command_type":"UseCombatAction","actor_id":"hero","action_id":"break-free","target_id":"hero"});
    assert_eq!(chuul_step(&state, escape.clone(), &[]).unwrap_err().code(), Some("ACTOR_INCAPACITATED"));
    let end = json!({"command_type":"EndTurn","actor_id":"hero"});
    let failed = chuul_step(&state, end.clone(), &[2]).unwrap();
    assert!(has_hero_condition(&failed["state"], "poisoned") && has_hero_condition(&failed["state"], "paralyzed"));
    let retry = chuul_step(&hero_turn(failed["state"].clone()), end, &[12]).unwrap();
    let saved = hero_turn(retry["state"].clone());
    assert_eq!(retry["events"].as_array().unwrap().iter().filter(|e| e["event_type"] == "SavingThrowResolved" && e["payload"]["difficulty"] == 13).count(),1);
    assert!(!has_hero_condition(&saved, "poisoned") && !has_hero_condition(&saved, "paralyzed"));
    assert!(has_hero_condition(&saved, "grappled"));
    assert_eq!(sk_rules::speed::effective_speed_feet(&saved, &saved["players"][0], "hero"), 0);
    let fail = chuul_step(&saved, escape.clone(), &[2]).unwrap();
    assert!(has_hero_condition(&fail["state"], "grappled"), "{}", fail["events"]);
    assert!(fail["events"].as_array().unwrap().iter().any(|e| e["event_type"] == "AbilityCheckResolved" && e["payload"]["difficulty"] == 14 && e["payload"]["skill"] == "athletics"));
    assert_eq!(fail["state"]["mechanics"]["combat"]["action_economy"]["hero"]["action"],false);
    let success = chuul_step(&saved, escape, &[18]).unwrap();
    assert!(!has_hero_condition(&success["state"], "grappled"));
    assert_eq!(sk_rules::speed::effective_speed_feet(&success["state"], &success["state"]["players"][0], "hero"), 30);
}

#[test]
fn chuul_checks_source_capacity_size_and_immunity() {
    let mut initial = chuul_2014();
    let cmd = tentacles();
    assert_eq!(chuul_step(&initial, cmd.clone(), &[]).unwrap_err().code(), Some("MONSTER_ACTION_TARGET_CONDITION"));
    let forbidden = dice(&[]).resolve_plan(std::slice::from_ref(&cmd), &initial, &json!({"isAdmin":true})).unwrap_err();
    assert_eq!(forbidden.code(),Some("NPC_ACTION_FORBIDDEN"));
    initial["mechanics"]["conditions"]["hero"] = json!([{"id":"grappled","source_actor":"other","effect_id":"other-grapple"}]);
    assert_eq!(chuul_step(&initial, cmd.clone(), &[]).unwrap_err().code(), Some("MONSTER_ACTION_TARGET_CONDITION"));
    let mut huge = initial.clone();
    huge["players"][0]["size"] = json!("huge");
    let hit = pincer(&huge,"hero",1,&[15,3,3]).unwrap();
    assert!(!hit["events"].as_array().unwrap().iter().any(|e| e["payload"]["condition"] == "grappled"));
    let first = pincer(&initial,"hero",1,&[15,3,3]).unwrap();
    assert_eq!(sk_core::game::conditions(&first["state"], "hero").iter().filter(|c|c["id"]=="grappled").count(),2);
    let mut busy = initial.clone();
    busy["mechanics"]["conditions"]["second"] = json!([{"id":"grappled","source_actor":"wolf"}]);
    busy["mechanics"]["conditions"]["third"] = json!([{"id":"grappled","source_actor":"wolf"}]);
    assert_eq!(pincer(&busy,"hero",1,&[]).unwrap_err().code(), Some("MONSTER_ACTION_TARGET_CONDITION"));
    let mut second = pincer(&first["state"], "hero", 2, &[1]).unwrap()["state"].clone();
    let saved = chuul_step(&second,cmd.clone(),&[12]).unwrap();
    assert!(!has_hero_condition(&saved["state"], "poisoned") && !has_hero_condition(&saved["state"], "paralyzed"));
    second["players"][0]["condition_immunities"] = json!(["poisoned"]);
    let immune = chuul_step(&second,cmd.clone(),&[2]).unwrap();
    assert!(!has_hero_condition(&immune["state"],"poisoned") && !has_hero_condition(&immune["state"],"paralyzed"));
    assert!(immune["events"].as_array().unwrap().iter().any(|e|e["event_type"]=="ConditionImmunityResolved"));
    second["players"][0]["condition_immunities"] = json!(["paralyzed"]);
    let immune = chuul_step(&second,cmd.clone(),&[2]).unwrap();
    assert!(has_hero_condition(&immune["state"],"poisoned") && !has_hero_condition(&immune["state"],"paralyzed"));
    second["enemies"][0]["special_actions"][0]["mechanicsSupport"] = json!("heuristic");
    assert_eq!(chuul_step(&second,cmd.clone(),&[]).unwrap_err().code(),Some("MECHANICS_NOT_VERIFIED"));
    second["enemies"][0]["special_actions"][0]["mechanics"]["duration_minutes"] = json!(2);
    assert_eq!(chuul_step(&second,cmd,&[]).unwrap_err().code(),Some("MONSTER_ACTION_UNSUPPORTED"));
}

#[test]
fn chuul_two_misses_never_grant_a_third_attack() {
    let journal = store();
    initialize(&journal, "MISS", chuul_2014());
    let engine = dice(&[1,1]);
    let result = block_on(run_npc_turn_scheduler(run("MISS", &journal, &engine, None))).unwrap();
    assert_eq!(result.events.iter().filter(|e|e["event_type"]=="AttackResolved").count(),2);
    assert!(!result.events.iter().any(|e|e["event_type"]=="SavingThrowResolved" || e["event_type"]=="ConditionAdded"));
}

#[test]
fn chuul_venom_expires_in_a_minute_and_does_not_remove_other_sources() {
    let first = pincer(&chuul_2014(), "hero", 1, &[15,3,3]).unwrap();
    let second = pincer(&first["state"], "hero", 2, &[1]).unwrap();
    let mut poisoned = chuul_step(&second["state"], tentacles(), &[2]).unwrap()["state"].clone();
    poisoned["mechanics"]["conditions"]["hero"].as_array_mut().unwrap().push(json!({
        "id":"paralyzed","effect_id":"another-effect","source_actor":"second"
    }));
    let advance = |state: &Value, seconds| apply_game_event(state, &json!({
        "event_type":"TimeAdvanced","actor_id":"hero","payload":{"clock_version":2,"elapsed_seconds":seconds}
    })).unwrap();
    let before = advance(&poisoned,59);
    assert!(has_hero_condition(&before,"poisoned"));
    let expired = advance(&before,1);
    assert!(!has_hero_condition(&expired,"poisoned"));
    let paralysis: Vec<_> = sk_core::game::conditions(&expired, "hero").iter().filter(|c| c["id"]=="paralyzed").collect();
    assert_eq!(paralysis.len(),1);
    assert_eq!(paralysis[0]["effect_id"],"another-effect");

    let mut released = poisoned.clone();
    released["mechanics"]["conditions"]["wolf"] = json!([{"id":"stunned"}]);
    let ended = chuul_step(&released,json!({"command_type":"EndTurn","actor_id":"wolf"}),&[]).unwrap();
    assert!(!has_hero_condition(&ended["state"],"grappled"));
    assert!(has_hero_condition(&ended["state"],"poisoned"));
    let recovered = chuul_step(&hero_turn(poisoned),json!({"command_type":"EndTurn","actor_id":"hero"}),&[18]).unwrap();
    assert_eq!(sk_core::game::conditions(&recovered["state"], "hero").iter().filter(|c|c["id"]=="paralyzed").count(),1);
}

#[test]
fn srd_raiders_keep_their_own_attack_counts_and_damage() {
    let blocks: Value = serde_json::from_str(include_str!("../../sk-encounters/src/srd_5_2_1_monsters.json")).unwrap();
    for (id, count, melee, ranged) in [
        ("bandit", 1, ("scimitar",4), ("light-crossbow",4)),
        ("bandit-captain", 2, ("scimitar",6), ("pistol",6)),
        ("tough-boss", 2, ("warhammer",9), ("heavy-crossbow",8)),
    ] {
        for (x,(action,damage)) in [(8,ranged),(1,melee)] {
            let mut state = fixture();
            let key = format!("srd_5_2_1:{id}");
            let block = &blocks[&key];
            let enemy = js::spread(block, json!({"id":"wolf","stat_block_id":key,"x":x,"y":1,"maxHp":block["hp"],"alive":true}));
            state["enemies"][0] = enemy;
            state["players"][0]["maxHp"] = json!(100);
            state["players"][0]["hp"] = json!(100);
            state["mechanics"]["positions"]["wolf"] = json!({"x":x,"y":1});
            state["mechanics"]["combat"]["active_index"] = json!(1);
            let journal = store();
            initialize(&journal, "RAIDERS", state);
            let result = block_on(run_npc_turn_scheduler(run("RAIDERS", &journal, &bounded(), None))).unwrap();
            let attacks: Vec<_> = result.events.iter().filter(|e|e["event_type"]=="AttackResolved").map(|e|&e["payload"]["action_id"]).collect();
            assert_eq!(attacks, vec![action;count],"{id}, {x}");
            assert_eq!(result.state["players"][0]["hp"],100-damage*count,"{id}, {x}");
        }
    }
}

#[test]
fn pack_tactics_needs_a_capable_ally_next_to_the_target() {
    use sk_rules::preview_attack::{attack_swing_shape, SwingOptions};
    use sk_rules::tactical_geometry::actor_point;
    let blocks: Value = serde_json::from_str(include_str!("../../sk-encounters/src/srd_5_2_1_monsters.json")).unwrap();
    let book: Value = serde_json::from_str(include_str!("../../../../data/compendia/dnd_5e_2014/monsters.json")).unwrap();
    let record = book["monsters"].as_array().unwrap().iter().find(|m| m["id"] == "dnd_5e_2014:monster:kobold").unwrap();
    let kobold = sk_combat_content::combat_lab_monsters::enemy_from_2014(record, Some(&json!({"x":1,"y":1})), 0.0);
    for (profile, action, bonus, damage) in [(&kobold,"dagger",4,5), (&blocks["srd_5_2_1:tough-boss"],"warhammer",5,9)] {
        for (ally_x, status, expected) in [(0,"",true), (3,"",false), (0,"paralyzed",false), (0,"stunned",false), (0,"prone",true)] {
            let mut state = if action == "dagger" { archer_2014() } else { fixture() };
            state["mechanics"]["combat"]["active_index"] = json!(1);
            state["enemies"] = json!([
                js::spread(profile,json!({"id":"wolf","x":1,"y":1,"alive":true})),
                {"id":"ally","hp":10,"maxHp":10,"x":ally_x,"y":0,"alive":true}
            ]);
            state["mechanics"]["positions"]["wolf"] = json!({"x":1,"y":1});
            state["mechanics"]["positions"]["ally"] = json!({"x":ally_x,"y":0});
            if !status.is_empty() { state["mechanics"]["conditions"]["ally"] = json!([{"id":status}]); }
            let options = SwingOptions {
                actor_at: actor_point(&state,"wolf"), target_at: actor_point(&state,"hero"), distance_feet: Some(5.0), ..SwingOptions::default()
            };
            let forecast = attack_swing_shape(&state,"wolf","hero",Some(&profile["action_profiles"][0]), options);
            assert_eq!(forecast.advantage, expected, "{action}, союзник {ally_x} {status}");
            let command = json!({"command_type":"MakeAttack","actor_id":"wolf","target_id":"hero","action_id":action});
            let result = chuul_step(&state,command,&[2,16,3,3]).unwrap();
            let attack = &result["events"].as_array().unwrap().iter().find(|e|e["event_type"]=="AttackResolved").unwrap()["payload"];
            assert_eq!(attack["pack_tactics"], expected);
            assert_eq!(attack["hit"], expected);
            assert_eq!(attack["total"], (if expected {16} else {2}) + bonus);
            assert_eq!(result["state"]["players"][0]["hp"],30-if expected {damage} else {0});
        }
    }
}

#[test]
fn scimitars_preserve_eight_catalog_profiles_and_their_reach() {
    let blocks: Value = serde_json::from_str(include_str!("../../sk-encounters/src/srd_5_2_1_monsters.json")).unwrap();
    let book: Value = serde_json::from_str(include_str!("../../../../data/compendia/dnd_5e_2014/monsters.json")).unwrap();
    let command = json!({"command_type":"MakeAttack","actor_id":"wolf","target_id":"hero","action_id":"scimitar"});
    for (classic, id, bonus, expression, damage) in [
        (true, "goblin",4,"1d6+2",5), (true,"bandit",3,"1d6+1",4), (true,"bandit-captain",5,"1d6+3",6),
        (true,"cultist",3,"1d6+1",4), (false,"goblin-minion",4,"1d4+2",5), (false,"goblin-warrior",4,"1d6+2",5),
        (false,"bandit",3,"1d6+1",4), (false,"bandit-captain",5,"1d6+3",6),
    ] {
        let mut state = if classic { archer_2014() } else { fixture() };
        let profile = if classic {
            let record = book["monsters"].as_array().unwrap().iter().find(|m| m["id"] == format!("dnd_5e_2014:monster:{id}")).unwrap();
            sk_combat_content::combat_lab_monsters::enemy_from_2014(record,Some(&json!({"x":1,"y":1})),0.0)
        } else {
            blocks[format!("srd_5_2_1:{id}")].clone()
        };
        state["mechanics"]["combat"]["active_index"] = json!(1);
        state["enemies"][0] = js::spread(&profile,json!({"id":"wolf","x":1,"y":1,"alive":true}));
        state["mechanics"]["positions"]["wolf"] = json!({"x":1,"y":1});
        let result = chuul_step(&state,command.clone(),&[15,3]).unwrap();
        let events = result["events"].as_array().unwrap();
        let attack = events.iter().find(|e|e["event_type"]=="AttackResolved").unwrap();
        assert_eq!(attack["payload"]["total"],15+bonus,"{classic} {id}");
        assert_eq!(events.iter().find(|e|e["event_type"]=="DieRolled").unwrap()["payload"]["expression"],expression,"{classic} {id}");
        assert_eq!(result["state"]["players"][0]["hp"],30-damage,"{classic} {id}");
        state["mechanics"]["positions"]["wolf"]["x"] = json!(2);
        state["enemies"][0]["x"] = json!(2);
        assert_eq!(chuul_step(&state,command.clone(),&[]).unwrap_err().code(),Some("TARGET_OUT_OF_RANGE"));
    }
}

#[test]
fn archer_changes_target_for_cover_but_not_for_secret_armor_or_exact_hit_points() {
    let open = archer_2014();
    let candidates = |state: &Value| sk_turns::npc_turn_scheduler::probe::target_candidates_json(state, "wolf").unwrap();
    let mut private = open.clone();
    private["players"][0]["armor"] = json!(21);
    private["players"][1]["hp"] = json!(5);
    private["players"][1]["maxHp"] = json!(5);
    assert_eq!(candidates(&open), candidates(&private), "оба героя выглядят невредимыми");
    let mut covered = open.clone();
    covered["scene"]["cells"][10]["feature"] = json!("pillar");
    assert_eq!(candidates(&covered)[1]["coverLevel"], "three-quarters");
    for (state, target, other) in [(open, "hero", "second"), (covered, "second", "hero")] {
        let journal = store();
        initialize(&journal, "NPC-UNIT", state);
        let engine = bounded();
        let result = block_on(run_npc_turn_scheduler(run("NPC-UNIT", &journal, &engine, None))).unwrap();
        let attack = result.events.iter().find(|e| e["event_type"] == "AttackResolved").expect("выстрел");
        assert_eq!(attack["target_ids"], json!([target]));
        assert_eq!(sk_core::game::find_actor(&result.state, target).unwrap()["hp"], 25);
        assert_eq!(sk_core::game::find_actor(&result.state, other).unwrap()["hp"], 30);
    }
}

#[test]
fn a_concealed_party_does_not_offer_coordinates_to_any_attack() {
    let mut state = archer_2014();
    state["mechanics"]["conditions"]["hero"] = json!([{"id":"hidden"}]);
    state["mechanics"]["conditions"]["second"] = json!([{"id":"invisible"}]);
    state["enemies"][0]["spellcasting"] = json!({
        "ability":"int", "attack_bonus":6, "save_dc":14,
        "spells":[{"id":"fire-bolt","uses":"at-will"},{"id":"fireball","uses":1}]
    });
    state["enemies"][0]["special_actions"] = json!([{
        "id":"breath","kind":"save_area","area":{"shape":"cone","length_ft":30},
        "damage":[{"expression":"6d6","type":"fire"}],"save":{"dc":12,"ability":"dex","success":"half_damage"}
    }]);
    let plan = plan_npc_turn(&state, "wolf").unwrap();
    assert_eq!(event_types_of_commands(&plan), ["EndTurn"]);
    let journal = store();
    initialize(&journal, "NPC-UNIT", state);
    let engine = bounded();
    let result = block_on(run_npc_turn_scheduler(run("NPC-UNIT", &journal, &engine, None))).unwrap();
    assert!(result.events.iter().all(|event| !matches!(event["event_type"].as_str(), Some("ResourceSpent" | "CombatEnded" | "DamageApplied" | "AttackResolved" | "SpellCast"))));
    assert_eq!(result.state["activePlayerId"], "second");
}
