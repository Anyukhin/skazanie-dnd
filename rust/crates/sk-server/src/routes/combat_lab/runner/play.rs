//! Пошаговые арены. Свой поток, журнал в памяти и кости.
//! Между запросами ничего не происходит. Каждый шаг заканчивается у героя
//! (в том числе на окне реакции) либо завершением боя.

mod ground;
pub(super) mod shared;
mod training;

use super::*;
use crate::command_guard::{self, Caller};
use crate::core::LocalExecutor;
use crate::error::{ApiError, ApiResult};
use axum::http::StatusCode;
use sk_tactics::combat_lab::CombatLabRuns;
use std::sync::OnceLock;

const HISTORY: usize = 100;
const MAX_STEPS: u64 = 1000;

#[derive(Default)]
pub(crate) struct Play {
    thread: OnceLock<Result<LocalExecutor<RefCell<Sessions>>, String>>,
}

#[derive(Default)]
struct Sessions {
    personal: HashMap<String, Battle>,
    rooms: HashMap<String, shared::SharedBattle>,
}

pub(crate) enum Request {
    Start { seed: u32, state: Value },
    Step(Value),
    Read,
    Close(Value),
}

fn rule(error: Thrown) -> ApiError {
    super::super::failure(StatusCode::BAD_REQUEST, &error.message, error.code.as_deref())
}

pub(crate) fn start(lab: &CombatLabRuns, input: &Value) -> ApiResult<Request> {
    let seed = input["seed"].as_u64().and_then(|n| u32::try_from(n).ok())
        .ok_or_else(|| ApiError::coded(StatusCode::BAD_REQUEST, "seed должен быть целым числом от 0 до 4294967295", "INVALID_COMBAT_LAB_SEED"))?;
    let state = match input.get("config") {
        Some(config) => {
            let state = lab.arena(config).map_err(super::super::setup_failure)?;
            sk_rules::normalize::normalize_campaign_state(&state).map_err(|halt| rule(Thrown::halt(&halt)))?
        }
        None if input["scenario"] == "scrolls" => scrolls_arena()?,
        None => {
            let scenario = input.get("scenario").map_or(Some("duel"), Value::as_str);
            match scenario {
                Some(id) if COMBAT_SCENARIOS.contains(&id) => fixture(id).map_err(rule)?,
                Some(id) => training::arena(id)?,
                None => return Err(training::unknown_scenario()),
            }
        }
    };
    Ok(Request::Start { seed, state })
}

/// Отдельная учебная арена. Обычные сценарии, герои кампании и их копии
/// получают только своё исходное снаряжение.
fn scrolls_arena() -> ApiResult<Value> {
    let mut state = fixture("duel").map_err(rule)?;
    let hero = &mut state["players"][0];
    hero["characterClass"] = json!("sorcerer");
    hero["level"] = json!(3);
    hero["abilities"]["cha"] = json!(16);
    hero["knownSpellIds"] = json!(["fire-bolt","light","mage-hand","prestidigitation","shield","sleep","burning-hands","invisibility"]);
    hero["inventory"] = json!([
        sk_items::item_catalog::materialize_catalog_item("srd_5_2_1:potion-of-healing", Some(&json!({"id":"potion","quantity":2}))),
        sk_items::item_catalog::materialize_catalog_item("srd_5_2_1:wand-of-magic-missiles", Some(&json!({"id":"wand","quantity":1,"equipped":true})))
    ]);
    for spell in ["magic-missile", "misty-step"] {
        let mut item = json!({"id":format!("scroll-{spell}"),"catalog_id":format!("dnd_5e_2014:spell-scroll-{spell}"),
            "quantity":1,"type":"consumable","mechanics_status":"verified"});
        let profile = sk_items::item_catalog::spell_scroll(&item).ok_or_else(|| ApiError::internal("Нет карточки свитка"))?;
        item["name"] = profile["name"].clone();
        push_item(hero, item);
    }
    state["enemies"][0]["hp"] = json!(60);
    state["enemies"][0]["maxHp"] = json!(60);
    sk_rules::normalize::normalize_campaign_state(&state).map_err(|halt| rule(Thrown::halt(&halt)))
}

impl Play {
    fn thread(&self) -> ApiResult<&LocalExecutor<RefCell<Sessions>>> {
        self.thread.get_or_init(|| LocalExecutor::start("combat-lab-play", || Ok(RefCell::new(Sessions::default()))))
            .as_ref().map_err(|detail| ApiError::internal(detail.clone()))
    }

    pub(crate) async fn request(&self, owner: String, request: Request) -> ApiResult<Value> {
        self.thread()?.call(move |sessions| Box::pin(async move {
            // От выбора героя до последнего хода NPC другие запросы в этот бой
            // не вклиниваются. Доступ к кампаниям здесь уже не нужен.
            let sessions = &mut sessions.borrow_mut().personal;
            match request {
                Request::Start { seed, state } => {
                    let battle = Battle::new(seed, state)?;
                    let result = battle.snapshot(0);
                    sessions.insert(owner, battle);
                    Ok(result)
                }
                Request::Step(body) => sessions.get_mut(&owner).filter(|battle| body["id"] == battle.id)
                    .ok_or_else(|| ApiError::coded(StatusCode::NOT_FOUND, "Бой не найден", "COMBAT_LAB_PLAY_NOT_FOUND"))?.step(body),
                Request::Read => Ok(sessions.get(&owner).map_or(Value::Null, |battle| battle.snapshot(0))),
                Request::Close(body) => {
                    if let Some(battle) = sessions.get(&owner) {
                        if body.get("id").is_some_and(|id| id != &battle.id)
                            || body.get("version").is_some_and(|version| version.as_u64() != Some(battle.version))
                        {
                            return Err(ApiError::coded(StatusCode::CONFLICT, "Состояние боя изменилось", "STATE_VERSION_CONFLICT"));
                        }
                    }
                    sessions.remove(&owner);
                    Ok(Value::Null)
                }
            }
        })).await.map_err(super::super::core_failure)?
    }
}

struct Battle {
    id: String,
    campaign: String,
    store: EventStore,
    engine: RefCell<RulesEngine>,
    history: Vec<Value>,
    version: u64,
    actor: Value,
    view: Value,
    reason: Value,
    last: Option<(Value, usize)>,
    public_frames: bool,
    consent_actors: Vec<Value>,
}

impl Battle {
    fn new(seed: u32, initial: Value) -> ApiResult<Self> {
        Self::create(seed, initial, false)
    }

    fn create(seed: u32, mut initial: Value, public_frames: bool) -> ApiResult<Self> {
        ground::place_torch(&mut initial)?;
        // Снимок хранит только карту. До первой команды вернём производные
        // позиции и их видимость так же, как при загрузке обычной кампании.
        let store = store().map_err(|error| ApiError::internal(error.message))?
            .with_map_cells(Arc::new(sk_tactical::tactical_map::TacticalMapCells));
        let campaign = js::s(initial.get("sessionCode"));
        let mut battle = Self {
            id: sk_core::hash::uuid_v4(),
            campaign: campaign.clone(),
            store,
            engine: RefCell::new(engine(seed, Rc::default()).into_inner().with_terrain_marks()),
            public_frames,
            consent_actors: list(initial.get("players")).iter().map(|hero| hero["id"].clone()).collect(),
            history: vec![if public_frames { shared::public_frame(&initial, &[], 0).map_err(rule)? } else { combat_frame(&initial, &[], 0) }],
            version: 0,
            actor: initial["players"][0]["id"].clone(),
            view: Value::Null,
            reason: Value::Null,
            last: None,
        };
        battle.store.initialize_campaign(InitializeRequest::new(campaign, initial)).map_err(|error| ApiError::internal(error.message))?;
        battle.advance(json!({"command_type":"StartCombat","actor_id":battle.actor}), None)?;
        Ok(battle)
    }

    fn snapshot(&self, from: usize) -> Value {
        self.snapshot_with_view(from, &self.view)
    }

    fn snapshot_with_view(&self, from: usize, view: &Value) -> Value {
        json!({
            "id": self.id, "version": self.version, "actorId": self.actor,
            "frame": self.history.last(), "frames": &self.history[from..],
            "view": view, "finished": self.actor.is_null(), "reason": self.reason
        })
    }

    fn step(&mut self, body: Value) -> ApiResult<Value> {
        let from = self.apply(body)?;
        Ok(self.snapshot(from))
    }

    fn apply(&mut self, body: Value) -> ApiResult<usize> {
        if let Some((previous, from)) = &self.last {
            if previous["version"] == body["version"] {
                if previous == &body {
                    return Ok(*from);
                }
                return Err(ApiError::coded(StatusCode::CONFLICT, "На этом шаге уже выполнена другая команда", "IDEMPOTENCY_CONFLICT"));
            }
        }
        if body["version"].as_u64() != Some(self.version) {
            return Err(ApiError::coded(StatusCode::CONFLICT, "Состояние боя изменилось", "STATE_VERSION_CONFLICT"));
        }
        if self.actor.is_null() || self.version >= MAX_STEPS {
            return Err(ApiError::coded(StatusCode::CONFLICT, "Бой завершён или достигнут предел шагов", "COMBAT_LAB_PLAY_ENDED"));
        }
        let (command, tactic) = match body.get("command") {
            Some(input) => (self.manual(input)?, None),
            None if self.throw_pending() => {
                return Err(ApiError::coded(StatusCode::CONFLICT, "Герой должен ответить на предложение броска", "THROW_CONSENT_REQUIRED"));
            }
            None => {
                let plan = sk_tactics::party_tactics::plan_hero_combat_command(&self.view, &js::s(Some(&self.actor)))
                    .map_err(|halt| rule(Thrown::halt(&halt)))?;
                (plan.command, Some(plan.reason))
            }
        };
        let from = self.advance(command, tactic)?;
        self.last = Some((body, from));
        Ok(from)
    }

    fn throw_pending(&self) -> bool {
        self.view["mechanics"]["combat"]["reaction_window"]["trigger"] == "throw-consent"
    }

    fn withdraws(&self, input: &Value) -> bool {
        self.throw_pending() && input["command_type"] == "UseCombatAction" && input["action_id"] == "withdraw-throw"
            && input["actor_id"] == self.view["mechanics"]["combat"]["reaction_window"]["source_actor_id"]
    }

    fn manual(&self, input: &Value) -> ApiResult<Value> {
        if input["actor_id"] != self.actor && !self.withdraws(input) {
            return Err(ApiError::coded(StatusCode::FORBIDDEN, "Сейчас решение принимает другой герой", "ACTOR_FORBIDDEN"));
        }
        let loaded = self.store.load(&self.campaign, &LoadOptions::default()).map_err(|error| ApiError::internal(error.message))?;
        let state = &loaded.state;
        let user = player(&input["actor_id"]);
        let caller = Caller::new(&user, &false);
        let command = match command_guard::command_type(input).as_str() {
            "LootContainer" => command_guard::sanitize_player_loot_command(&caller, state, input),
            "UseItem" | "ActivateItem" => command_guard::sanitize_player_item_command(&caller, state, input),
            "MoveActor" | "MakeAttack" | "MakeAreaAttack" | "CastSpell" | "ChangeWeapon" | "UseCombatAction" | "EndTurn"
            | "SetReactionPreference" | "SetSpellBonusPreference" | "IdentifyEnemy" | "OperateDoor" | "OperateSceneObject" =>
                command_guard::sanitize_player_combat_command(&caller, state, input, false),
            _ => return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Команда недоступна на арене", "PLAYER_COMMAND_FORBIDDEN")),
        }.map_err(|error| error.respond(StatusCode::BAD_REQUEST))?;
        if let Some(error) = command_guard::player_target_error(state, &command) {
            return Err(error.respond(StatusCode::BAD_REQUEST));
        }
        Ok(command)
    }

    fn advance(&mut self, command: Value, tactic: Option<String>) -> ApiResult<usize> {
        let key = format!("lab-{}", self.version);
        let planned = js::spread(&command, json!({"command_id":key, "server_authoritative":true}));
        let actor = &command["actor_id"];
        let context = json!({"serverAuthoritativeCombat":true,"metricCombat":true,"allowedActorIds":[actor],"actor_ids":[actor],
            "spellConsentActors": if command["action_id"] == "throw-creature" { json!(self.consent_actors) } else { Value::Null }});
        let advance_npc = matches!(command["command_type"].as_str(), Some("StartCombat" | "EndTurn"))
            || !self.view["mechanics"]["combat"]["reaction_window"].is_null();
        let mut frames = Vec::new();
        let mut collect = |frame| { frames.push(frame); Ok(()) };
        let observed = Observed {
            public_frames: self.public_frames,
            store: &self.store,
            on_frame: RefCell::new(&mut collect),
            signal: &AbortSignal::default(),
            frame_index: Cell::new(self.history.last().and_then(|frame| frame["index"].as_i64()).unwrap_or_default()),
            pending_tactic: RefCell::new(tactic.filter(|_| !self.public_frames).map(|reason| (reason, Some(self.actor.clone())))),
            fault: RefCell::new(None),
        };
        let committed = execute_plan(&observed, &self.engine, &self.campaign, &key, &[planned], &context, 3)
            .map_err(|error| rule(Thrown::scheduler(&error)))?;
        let options = SchedulerOptions {
            campaign_id: &self.campaign, journal: &observed, rules_engine: &self.engine,
            npc_controller: None, advance_npc, max_turns: 160,
        };
        let settled = block_on(run_npc_turn_scheduler(options)).map_err(|error| rule(Thrown::scheduler(&error)))?;
        let state = &settled.state;
        let combat = &state["mechanics"]["combat"];
        if combat["active"] == true {
            let actor = combat["reaction_window"].get("actor_id").filter(|id| id.is_string())
                .or_else(|| combat["active_index"].as_u64().and_then(|index| combat["initiative"].get(index as usize))?.get("actor_id"))
                .filter(|id| list(state.get("players")).iter().any(|hero| hero["id"] == **id))
                .ok_or_else(|| ApiError::internal("Планировщик не вернул управление игроку"))?;
            let projected = sk_projection::viewer_projection::combat_lab_state_for_player(state, &player(actor), actor)
                .map_err(|error| ApiError::internal(error.message))?;
            let forecast = sk_tactics::combat_forecast_view::with_combat_forecast(projected.as_ref(), Some(state), Some(actor))
                .map_err(|halt| rule(Thrown::halt(&halt)))?;
            self.view = sk_tactics::weapon_attack_view::with_weapon_attack_summaries(forecast.as_ref(), Some(state), Some(actor))
                .ok_or_else(|| ApiError::internal("Нет проекции героя"))?;
            self.actor = actor.clone();
        } else {
            self.actor = Value::Null;
            self.view = Value::Null;
            self.reason = settled.events.iter().rev().chain(committed.commit.events.iter().rev())
                .find(|event| event["event_type"] == "CombatEnded").map_or(Value::Null, |event| event["payload"]["reason"].clone());
        }
        let remove = (self.history.len() + frames.len()).saturating_sub(HISTORY).min(self.history.len());
        self.history.drain(..remove);
        let from = self.history.len();
        self.history.extend(frames);
        self.version += 1;
        Ok(from)
    }
}

fn player(actor: &Value) -> Value {
    json!({"id":format!("user-{}",js::s(Some(actor))), "role":"player","heroIds":[actor]})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manual_throw_item_retries_and_returns_to_the_same_stack() {
        let mut initial = fixture("duel").unwrap();
        push_item(&mut initial["players"][0], json!({"id":"food","catalog_id":"srd_5_2_1:rations-one-day",
            "quantity":2,"name":"Сухой паёк","weight":2,"type":"consumable"}));
        let mut battle = Battle::new(1, initial).unwrap();
        let options = &battle.view["mechanics"]["combat"]["throw_item_options"];
        assert!(list(Some(options)).iter().any(|entry| entry["item_id"] == "food"));
        let mut request = json!({"version":battle.version,"command":{
            "command_type":"UseCombatAction","actor_id":"hero","action_id":"throw-item","item_id":"food",
            "to":{"x":1,"y":1},"combat_point":{"x":1.524,"z":1.63}
        }});
        let after = battle.step(request.clone()).unwrap();
        assert_eq!(battle.step(request.clone()).unwrap(), after);
        request["command"]["combat_point"]["z"] = json!(1.64);
        assert_eq!(battle.step(request).unwrap_err().status, StatusCode::CONFLICT);
        let card = list(after["view"]["loot_containers"].get("containers")).iter()
            .find(|c| c["catalog_id"] == "srd_5_2_1:rations-one-day").unwrap();
        assert_eq!(card["combat_point"]["z"], 1.63);
        let flight = list(after["view"].get("battleLog")).iter()
            .find(|e| e["containerId"] == card["id"]).unwrap();
        assert_eq!(flight["thrownItem"]["combat_point"], card["combat_point"]);
        assert!(flight["thrownItem"].get("item_id").is_none());
        assert!(flight["thrownItem"].get("quantity_before").is_none());
        assert_eq!(card["can_inspect"], true);
        let pickup = json!({"version":battle.version, "command":{
            "command_type":"LootContainer","actor_id":"hero","container_id":card["id"],
            "lines":[{"item_instance_id":card["items"][0]["item_instance_id"], "quantity":1}]
        }});
        let result = battle.step(pickup.clone()).unwrap();
        assert_eq!(battle.step(pickup).unwrap(), result);
        let inventory = list(result["view"]["players"][0].get("inventory"));
        assert_eq!(inventory.iter().find(|i| i["id"] == "food").unwrap()["quantity"].as_f64(), Some(2.));
    }


    #[test]
    fn manual_scroll_uses_the_selected_item_and_preserves_slots() {
        for (spell, target, action) in [
            ("magic-missile",json!({"target_id":"enemy"}),"action"),
            ("misty-step",json!({"to":{"x":1,"y":3}}),"bonus_action"),
        ] {
            let mut battle = Battle::new(1, scrolls_arena().unwrap()).unwrap();
            let before = battle.snapshot(0);
            let id = format!("scroll-{spell}");
            let cast = js::spread(&target, json!({"command_type":"CastSpell","actor_id":"hero","spell_id":spell,"item_id":id}));
            let input = json!({"version":battle.version,"command":cast});
            let mut invalid = input.clone();
            invalid["command"]["item_id"] = json!("wand");
            assert!(battle.step(invalid).is_err());
            assert_eq!(battle.snapshot(0), before);
            let after = battle.step(input.clone()).unwrap();
            assert_eq!(battle.step(input).unwrap(), after);
            assert_eq!(after["view"]["mechanics"]["combat"]["action_economy"]["hero"][action], false);
            let replay = battle.store.load(&battle.campaign, &LoadOptions { use_snapshots: Some(false), ..Default::default() }).unwrap();
            let items = replay.state["players"][0]["inventory"].as_array().unwrap();
            assert_eq!(items.len(), 3);
            assert!(items.iter().all(|item| item["id"] != id));
            assert_eq!(after["view"]["mechanics"]["resources"]["hero"], before["view"]["mechanics"]["resources"]["hero"]);
            if spell == "magic-missile" {
                assert!(replay.state["enemies"][0]["hp"].as_f64().unwrap() < 60.0);
            } else {
                assert_eq!(replay.state["mechanics"]["positions"]["hero"]["y"], 3);
            }
        }
    }

    #[test]
    fn manual_items_enforce_actor_cost_and_replay() {
        let mut state = fixture("duel").unwrap();
        state["players"][0]["hp"] = json!(1);
        state["players"][0]["inventory"] = json!([
            sk_items::item_catalog::materialize_catalog_item("srd_5_2_1:flame-tongue-longsword", Some(&json!({
                "id":"blade", "quantity":1, "equipped":true, "attuned_to":"hero", "activated":false
            }))),
            sk_items::item_catalog::materialize_catalog_item("srd_5_2_1:potion-of-healing", Some(&json!({"id":"potion","quantity":2})))
        ]);
        let mut battle = Battle::new(1, state).unwrap();
        let before = battle.snapshot(0);
        let mut activate = json!({"version":battle.version,"command":{"command_type":"ActivateItem","actor_id":"enemy","item_id":"blade","activated":true}});
        assert_eq!(battle.step(activate.clone()).unwrap_err().status, StatusCode::FORBIDDEN);
        assert_eq!(battle.snapshot(0), before);
        activate["command"]["actor_id"] = json!("hero");
        let lit = battle.step(activate.clone()).unwrap();
        assert_eq!(battle.step(activate).unwrap(), lit);
        assert_eq!(lit["view"]["players"][0]["inventory"][0]["activated"], true);
        let economy = &lit["view"]["mechanics"]["combat"]["action_economy"]["hero"];
        assert_eq!(economy["bonus_action"], false);
        assert_eq!(economy["action"], true);
        let drink = json!({"version":battle.version,"command":{"command_type":"UseItem","actor_id":"hero","item_id":"potion","target_id":"hero"}});
        let healed = battle.step(drink.clone()).unwrap();
        assert_eq!(battle.step(drink).unwrap(), healed);
        let hero = &healed["view"]["players"][0];
        assert!(hero["hp"].as_f64().unwrap() > 1.0);
        assert_eq!(hero["inventory"][1]["quantity"], 1);
        let replay = battle.store.load(&battle.campaign, &LoadOptions { use_snapshots: Some(false), ..Default::default() }).unwrap();
        assert_eq!(replay.state["players"][0]["inventory"][1]["quantity"], 1);
        assert_eq!(replay.state["players"][0]["inventory"][0]["activated"], true);
    }

    #[test]
    fn manual_wand_charges_are_bound_to_the_requested_instance() {
        let mut state = fixture("duel").unwrap();
        state["enemies"][0]["hp"] = json!(100);
        state["enemies"][0]["maxHp"] = json!(100);
        let wand = |id: &str| sk_items::item_catalog::materialize_catalog_item("srd_5_2_1:wand-of-magic-missiles", Some(&json!({
            "id":id, "quantity":1, "equipped":true, "charges":{"current":3,"max":7}
        })));
        state["players"][0]["inventory"] = json!([wand("first"), wand("second")]);
        let mut battle = Battle::new(1, state).unwrap();
        let before = battle.snapshot(0);
        let mut cast = json!({"version":battle.version,"command":{"command_type":"UseItem","actor_id":"hero","item_id":"second","target_id":"enemy","charges_to_spend":4}});
        assert!(battle.step(cast.clone()).is_err());
        assert_eq!(battle.snapshot(0), before);
        cast["command"]["charges_to_spend"] = json!(2);
        let after = battle.step(cast.clone()).unwrap();
        assert_eq!(battle.step(cast.clone()).unwrap(), after);
        cast["command"]["charges_to_spend"] = json!(1);
        assert_eq!(battle.step(cast).unwrap_err().body["code"], "IDEMPOTENCY_CONFLICT");
        assert_eq!(after["view"]["mechanics"]["combat"]["action_economy"]["hero"]["action"], false);
        let replay = battle.store.load(&battle.campaign, &LoadOptions { use_snapshots: Some(false), ..Default::default() }).unwrap();
        assert!(replay.state["enemies"][0]["hp"].as_f64().unwrap() < 100.0);
        let items = &replay.state["players"][0]["inventory"];
        assert_eq!(items[0]["charges"]["current"], 3);
        assert_eq!(items[1]["charges"]["current"], 1);
    }

    #[test]
    fn manual_attack_enforces_actor_budget_and_retries() {
        let mut battle = Battle::new(1, fixture("duel").unwrap()).unwrap();
        let before = battle.snapshot(0);
        assert!(before["view"]["enemies"][0]["hp"].is_null());
        let mut input = json!({"version":battle.version,"command":{"command_type":"MakeAttack","actor_id":"enemy","target_id":"enemy"}});
        assert_eq!(battle.step(input.clone()).unwrap_err().status, StatusCode::FORBIDDEN);
        assert_eq!(battle.snapshot(0), before);
        input["command"]["actor_id"] = json!("hero");
        let after = battle.step(input.clone()).unwrap();
        assert_eq!(battle.step(input.clone()).unwrap(), after);
        assert_eq!(battle.step(json!({"version":before["version"]})).unwrap_err().body["code"], "IDEMPOTENCY_CONFLICT");
        input["version"] = after["version"].clone();
        assert_eq!(battle.step(input).unwrap_err().body["code"], "ACTION_SPENT");
        assert_eq!(battle.version, after["version"].as_u64().unwrap());
        let next = battle.step(json!({"version":battle.version,"command":{"command_type":"EndTurn","actor_id":"hero"}})).unwrap();
        assert_eq!(next["actorId"], "hero");
        assert!(next["frame"]["round"].as_f64() > after["frame"]["round"].as_f64());
    }

    #[test]
    fn wharf_play_restores_map_before_the_first_turn() {
        let lab = CombatLabRuns::new(sk_tactics::combat_lab::CombatLabRunsOptions::new(Arc::new(LabRunner)));
        for kind in ["guard", "bandit", "goblin"] {
            let config = json!({
                "mapId":"salt-wharf",
                "party":[{"source":"class","classId":"fighter","level":12,"x":4,"y":6}],
                "enemies":[{"monsterId":format!("dnd_5e_2014:monster:{kind}"),"x":13,"y":6}]
            });
            let Request::Start { seed, state } = start(&lab, &json!({"config":config,"seed":1})).unwrap() else { unreachable!() };
            let battle = Battle::new(seed, state).unwrap();
            let view = &battle.view;
            let alarm = &view["mechanics"]["combat"]["alarm"];
            let cut = json!({"command_type":"OperateSceneObject","prop_id":"alarm-rope","actor_id":battle.actor,"intent":"use"});
            if kind == "goblin" {
                assert!(alarm.is_null());
                assert!(command_guard::player_target_error(view, &cut).is_some());
            } else {
                assert_eq!(alarm["status"], "armed");
                assert_eq!(alarm["watchman_id"], view["enemies"][0]["id"]);
                assert!(command_guard::player_target_error(view, &cut).is_none());
                let mut hidden = view.clone();
                for cell in hidden["scene"]["cells"].as_array_mut().unwrap() {
                    if cell["x"] == alarm["anchor"]["x"] && cell["y"] == alarm["anchor"]["y"] { cell["revealed"] = json!(false); }
                }
                assert!(command_guard::player_target_error(&hidden, &cut).is_some());
            }
        }
    }

    #[test]
    fn manual_move_uses_arena_and_server_movement_budget() {
        let lab = CombatLabRuns::new(sk_tactics::combat_lab::CombatLabRunsOptions::new(Arc::new(LabRunner)));
        let config = json!({
            "mapId":"open-courtyard",
            "party":[{"source":"class","classId":"fighter","level":3,"x":0,"y":0}],
            "enemies":[{"monsterId":"dnd_5e_2014:monster:goblin","x":8,"y":5}]
        });
        let Request::Start { seed, state } = start(&lab, &json!({"config":config,"seed":1})).unwrap() else { unreachable!() };
        let mut battle = Battle::new(seed, state).unwrap();
        let actor = js::s(Some(&battle.actor));
        let before = battle.snapshot(0);
        let mut input = json!({"version":battle.version,"command":{"command_type":"MoveActor","actor_id":actor,"to":{"x":2000,"y":0}}});
        assert!(battle.step(input.clone()).is_err());
        assert_eq!(battle.snapshot(0), before);
        input["command"]["to"]["x"] = json!(1);
        let after = battle.step(input).unwrap();
        let remaining = |response: &Value| response["view"]["mechanics"]["movement"][&actor]["movement_remaining"].as_f64().unwrap();
        assert!(remaining(&after) < remaining(&before));
        assert_eq!(after["frame"]["actors"][0]["x"], 1);
    }

    #[test]
    fn manual_magic_and_auto_use_the_same_journal() {
        let mut battle = Battle::new(1, fixture("concentration").unwrap()).unwrap();
        let spell = json!({"command_type":"CastSpell","actor_id":"hero","spell_id":"bless","target_id":"hero","target_ids":["hero"]});
        let result = battle.step(json!({"version":battle.version,"command":spell})).unwrap();
        assert_eq!(result["view"]["mechanics"]["combat"]["action_economy"]["hero"]["action"], false);
        for _ in 0..100 {
            if battle.actor.is_null() { break; }
            battle.step(json!({"version":battle.version})).unwrap();
        }
        assert!(battle.reason.is_string());
        let state = battle.store.load(&battle.campaign, &LoadOptions::default()).unwrap();
        let replay = battle.store.load(&battle.campaign, &LoadOptions { use_snapshots: Some(false), ..Default::default() }).unwrap();
        assert_eq!(state.state, replay.state);
    }

    #[tokio::test]
    async fn arena_is_bound_to_owner_and_resumes_after_auto() {
        let play = Play::default();
        let start = Request::Start { seed: 1, state: fixture("duel").unwrap() };
        let first = play.request("a".into(), start).await.unwrap();
        let step = json!({"id":first["id"],"version":first["version"]});
        assert!(play.request("b".into(), Request::Read).await.unwrap().is_null());
        assert_eq!(play.request("b".into(), Request::Step(step.clone())).await.unwrap_err().status, StatusCode::NOT_FOUND);
        let auto = play.request("a".into(), Request::Step(step)).await.unwrap();
        let read = play.request("a".into(), Request::Read).await.unwrap();
        assert_eq!(auto["frame"], read["frame"]);
        let manual = json!({"id":read["id"],"version":read["version"],"command":{"command_type":"EndTurn","actor_id":read["actorId"]}});
        let next = play.request("a".into(), Request::Step(manual)).await.unwrap();
        assert_ne!(auto["version"], next["version"]);
        let close = |state: &Value| Request::Close(json!({"id":state["id"], "version":state["version"]}));
        assert_eq!(play.request("a".into(), close(&auto)).await.unwrap_err().status, StatusCode::CONFLICT);
        assert_eq!(play.request("a".into(), Request::Read).await.unwrap()["version"], next["version"]);
        let second = play.request("a".into(), Request::Start { seed: 1, state: fixture("duel").unwrap() }).await.unwrap();
        assert_eq!(play.request("a".into(), close(&first)).await.unwrap_err().status, StatusCode::CONFLICT);
        play.request("a".into(), close(&second)).await.unwrap();
        assert!(play.request("a".into(), Request::Read).await.unwrap().is_null());
    }
}
