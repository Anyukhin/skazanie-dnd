//! Ветки `resolveCommandInternal`: концентрация (`StartConcentration`,
//! `EndConcentration`) и заклинание `CastSpell` — общая часть авторитетного
//! пути (16846–17241), выбор вида, дополнительные лучи (18783–18820) и
//! неавторитетная запись (18823–18830). Виды заклинаний — соседние файлы
//! `spell/`. Задача Р9.
//!
//! JS: `server/rules-engine.mjs`, 16836–16838, 16839–16844, 16845–18832;
//! прокси NPC сцены для заклинаний — 13049–13051. Диспетчер —
//! `resolve/dispatch.rs` (Р0); ветка дописывает события в `r.events` и
//! броски в `r.rolls`.
//!
//! Локальные переменные общей части JS, которые читают ветки видов, собраны
//! в [`Cast`].

use serde_json::{json, Map, Value};
use sk_core::indexmap::IndexSet;
use sk_core::js;
use sk_geometry::Point;

use super::super::Resolve;
use crate::command::rules::rule_ids;
use crate::core::{ability_modifier, command_with_rules, condition_ids_for, dice_expression, event_from, slice_utf16, spread_value};
use crate::executable::Executable;
use crate::pause::{rule, Interrupt, Flow};
use crate::replay::apply_game_event;
use crate::tactical_geometry::npc_positioning::NpcTarget;
use crate::tactical_geometry::point_json;

// --- общие помощники веток заклинания ----------------------------------------

/// `value?.[key]` для объекта.
pub(super) fn at<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    value.and_then(Value::as_object).and_then(|map| map.get(key))
}

/// `value?.[key]` как значение (отсутствие — `None`).
pub(super) fn field<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    at(Some(value), key)
}

/// `value ?? fallback` (поле `null` и отсутствующее поле — «нет значения»).
pub(super) fn nn(value: Option<&Value>) -> Option<&Value> {
    value.filter(|value| !value.is_null())
}

/// `x === true`.
pub(super) fn is_true(value: Option<&Value>) -> bool {
    js::is_true(value)
}

/// `Number(x) > 0`.
pub(super) fn positive(value: Option<&Value>) -> bool {
    js::number(value) > 0.0
}

/// Поле в объект, если значение определено (JS кладёт `undefined`, и
/// `JSON.stringify` его выбрасывает).
pub(super) fn put(map: &mut Map<String, Value>, key: &str, value: Option<&Value>) {
    if let Some(value) = value {
        map.insert(key.into(), value.clone());
    }
}

/// `{ ...a, ...b }` для двух объектов.
pub(super) fn extend(map: &mut Map<String, Value>, tail: Map<String, Value>) {
    for (key, value) in tail {
        map.insert(key, value);
    }
}

/// `{ ...value, [key]: … }`.
pub(super) fn with_fields(value: &Value, fields: &[(&str, Option<Value>)]) -> Value {
    let mut map = spread_value(Some(value));
    for (key, field) in fields {
        match field {
            Some(field) => {
                map.insert((*key).into(), field.clone());
            }
            // `{ ...spell, key: undefined }`: в JS ключ остаётся с `undefined`,
            // и все читатели видят «нет значения».
            None => {
                map.shift_remove(*key);
            }
        }
    }
    Value::Object(map)
}

/// Точка JSON или `null`.
pub(super) fn point_value(point: Option<Point>) -> Value {
    point.map(point_json).unwrap_or(Value::Null)
}

/// `events.reduce(applyGameEvent, state)`.
pub(super) fn fold(state: &Value, events: &[Value]) -> Result<Value, Interrupt> {
    let mut current = state.clone();
    for event in events {
        current = apply_game_event(&current, event)?;
    }
    Ok(current)
}

/// `events.slice(0, -1).reduce(applyGameEvent, state)`.
pub(super) fn fold_but_last(state: &Value, events: &[Value]) -> Result<Value, Interrupt> {
    fold(state, &events[..events.len().saturating_sub(1)])
}

/// `actorHp(actor)` для возможного отсутствия.
pub(super) fn hp(actor: Option<&Value>) -> i64 {
    actor.map(sk_core::game::actor_hp).unwrap_or(0)
}

/// `isLivingActor(actor)` для возможного отсутствия.
pub(super) fn living(actor: Option<&Value>) -> bool {
    actor.is_some_and(sk_core::game::is_living_actor)
}

/// `actorId(actor)`.
pub(super) fn actor_id_of(actor: &Value) -> String {
    sk_core::game::actor_id(actor)
}

/// `payload.hp_after === 0`.
pub(super) fn hp_after_zero(payload: &Value) -> bool {
    payload.get("hp_after").and_then(Value::as_f64) == Some(0.0)
}

/// `{ ...payload, extra }` для события урона или броска.
pub(super) fn payload_with(payload: &Value, extra: Value) -> Value {
    let mut map = spread_value(Some(payload));
    if let Value::Object(tail) = extra {
        extend(&mut map, tail);
    }
    Value::Object(map)
}

/// `(spell.list ?? []).includes(value)` для строк.
pub(super) fn list_includes(list: Option<&Value>, value: &str) -> bool {
    list.and_then(Value::as_array).is_some_and(|items| items.iter().any(|item| item.as_str() == Some(value)))
}

/// `Boolean(x?.length)`: непустой массив или строка.
pub(super) fn has_length(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Array(items)) => !items.is_empty(),
        Some(Value::String(text)) => !text.is_empty(),
        _ => false,
    }
}

/// Элементы массива (не массив — пусто, как `?? []` у массивов карточек).
pub(super) fn items(value: Option<&Value>) -> Vec<Value> {
    value.and_then(Value::as_array).cloned().unwrap_or_default()
}

/// `` `rounds:${x}` `` и прочие шаблоны: `String(x)`.
pub(super) fn template(value: Option<&Value>) -> String {
    js::string(value)
}

/// `Math.max(spell.level, safeInteger(command.slot_level, spell.level))`.
pub(super) fn slot_level_of(spell: &Value, command: &Value) -> i64 {
    let level = level_of(spell);
    level.max(js::safe_int(command.get("slot_level"), level))
}

/// `spell.level` числом (каталог задаёт круг числом).
pub(super) fn level_of(spell: &Value) -> i64 {
    crate::spells::slots::spell_level(spell)
}

/// `diceService.roll(…)` с записью броска и событием `DieRolled`.
impl Resolve<'_> {
    /// `diceService.roll(expression, purpose, command.actor_id, command.visibility ?? 'public')`.
    pub(super) fn spell_roll(&mut self, expression: Value, purpose: &str) -> Result<Value, Interrupt> {
        let actor = self.command.get("actor_id").cloned().unwrap_or(Value::Null);
        let visibility = self.visibility();
        self.roll_dice(expression, purpose, actor, visibility)
    }

    /// `events.push(eventFrom(command, 'DieRolled', payload, []))`.
    pub(super) fn push_die(&mut self, payload: Value) {
        let event = event_from(&self.command, "DieRolled", Some(payload), Some(&json!([])));
        self.events.push(event);
    }

    /// `events.push(eventFrom(commandWithRules(command, …rules), type, payload, targets))`.
    pub(super) fn push_ruled(&mut self, rules: &[&str], event_type: &str, payload: Value, targets: Value) {
        let source = command_with_rules(&self.command, rules);
        let event = event_from(&source, event_type, Some(payload), Some(&targets));
        self.events.push(event);
    }

    /// `zeroHitPointDamageConsequences(state, command, targetId, payload, { critical })`.
    pub(super) fn push_zero_hp(&mut self, state: &Value, target_id: &str, payload: &Value, critical: bool) {
        let consequences = crate::death::zero_hit_point_damage_consequences(state, &self.command, target_id, payload, critical);
        self.events.extend(consequences);
    }

    /// `rollSavingThrow(state, targetId, options)` для заклинания.
    pub(super) fn spell_save(&mut self, state: &Value, target_id: &str, options: Value) -> Result<Value, Interrupt> {
        self.roll_saving_throw(state, Some(&Value::String(target_id.into())), &options)
    }

    /// Принудительное перемещение заклинанием: `ActorMoved` и вход в области.
    /// `extra` — поля события после `forced_movement` (`pushed`/`pulled`,
    /// `spell_id`, …), `movement_remaining` считается по `speed_state`.
    pub(super) fn forced_spell_move(&mut self, moved_id: &str, from: Option<Point>, path: &[Point], distance: i64, remaining: i64, extra: Value) -> Flow {
        let Some(last) = path.last().copied() else { return Ok(()) };
        let mut payload = Map::new();
        payload.insert("from".into(), point_value(from));
        payload.insert("to".into(), point_json(last));
        payload.insert("path".into(), crate::tactical_geometry::points_json(path));
        payload.insert("distance".into(), Value::from(distance));
        payload.insert("movement_cost".into(), Value::from(0));
        payload.insert("movement_spent".into(), Value::from(0));
        payload.insert("movement_remaining".into(), Value::from(remaining));
        payload.insert("spend_movement".into(), Value::Bool(false));
        payload.insert("forced_movement".into(), Value::Bool(true));
        if let Value::Object(tail) = extra {
            extend(&mut payload, tail);
        }
        self.push_ruled(&[rule_ids::CONDITIONS], "ActorMoved", crate::geometry::walk::combat::forced(&self.state, moved_id, Value::Object(payload)), json!([moved_id]));
        let state = fold(&self.state, &self.events)?;
        let consequences = self.forced_area_consequences(&state, moved_id, from, path)?;
        self.events.extend(consequences);
        self.burning_forced_entry(moved_id, path)
    }
}

// --- концентрация (16836–16844) ----------------------------------------------

/// `StartConcentration` (16836–16838).
pub fn start_concentration(r: &mut Resolve<'_>) -> Flow {
    let command = &r.command;
    let effect_id = match command.get("effect_id").filter(|value| js::truthy(Some(value))).or_else(|| command.get("effectId").filter(|value| js::truthy(Some(value)))) {
        Some(value) => js::string(Some(value)),
        None => (r.uuid)(),
    };
    let targets = json!([command.get("actor_id").cloned().unwrap_or(Value::Null)]);
    let event = event_from(&r.command, "ConcentrationStarted", Some(json!({ "effect_id": effect_id })), Some(&targets));
    r.events.push(event);
    Ok(())
}

/// `EndConcentration` (16839–16844).
pub fn end_concentration(r: &mut Resolve<'_>) -> Flow {
    let command = &r.command;
    let mut payload = Map::new();
    let reason = command.get("reason").filter(|value| js::truthy(Some(value))).map(|value| js::string(Some(value))).unwrap_or_else(|| "voluntary".into());
    payload.insert("reason".into(), Value::String(reason));
    if let Some(effect) = command.get("effect_id").filter(|value| js::truthy(Some(value))).or_else(|| command.get("effectId").filter(|value| js::truthy(Some(value)))) {
        payload.insert("effect_id".into(), Value::String(js::string(Some(effect))));
    }
    let targets = json!([command.get("actor_id").cloned().unwrap_or(Value::Null)]);
    let event = event_from(&r.command, "ConcentrationEnded", Some(Value::Object(payload)), Some(&targets));
    r.events.push(event);
    Ok(())
}

/// Боевой лист видимого NPC сцены для заклинания 2014 (13071–13073):
/// `npcInteractionTargetForViewer(state, id)` и `npcCombatActorFor(state, id)`.
/// `None` — NPC не цель (пропустить). Вызывается только для id, у которых нет
/// листа в бою.
pub fn npc_spell_proxy_for(state: &Value, id: &str) -> Result<Option<Value>, Interrupt> {
    if crate::tactical_geometry::npc_positioning::npc_interaction_target_for_viewer(state, id).is_none() {
        return Ok(None);
    }
    Ok(crate::tactical_geometry::npc_positioning::npc_combat_actor_for(state, id))
}

// --- CastSpell ----------------------------------------------------------------

/// Локальные переменные общей части `CastSpell`, которые читают ветки видов.
pub(super) struct Cast {
    /// `command` после дополнений общей части (Сопротивление 2014).
    pub command: Value,
    /// `command.actor_id` строкой.
    pub actor_id: String,
    /// `findActor(state, command.actor_id)`.
    pub actor: Option<Value>,
    /// Исполнимая карточка: обработчики вида заклинания получают только её.
    pub spell: Executable,
    pub spell_ability: String,
    pub spell_modifier: i64,
    pub spell_attack_modifier: i64,
    pub spell_save_dc: i64,
    /// `shillelaghItemId`.
    pub shillelagh_item_id: Option<String>,
    /// `${spell.id}:${command.command_id}`.
    pub effect_id: String,
    pub affected: Vec<Value>,
    pub npc_affected: Vec<NpcTarget>,
    /// `damageExpression` (`null` — урона нет).
    pub damage_expression: Option<Value>,
    pub metamagic: IndexSet<String>,
    pub damage_type: Value,
    /// `effectiveRange` (`None` — `undefined`).
    pub effective_range: Option<Value>,
    pub spell_cast_event_id: String,
}

impl Cast {
    /// `spell[key]`.
    pub(super) fn spell(&self, key: &str) -> Option<&Value> {
        field(&self.spell, key)
    }

    /// `spell.id` строкой шаблона.
    pub(super) fn spell_id(&self) -> String {
        template(self.spell("id"))
    }

    /// `effectiveRange > 5 ? 'ranged' : 'melee'`.
    pub(super) fn range_kind(&self) -> &'static str {
        if js::number(self.effective_range.as_ref()) > 5.0 { "ranged" } else { "melee" }
    }
}

const ALLOWED_TRANSMUTED_TYPES: [&str; 6] = ["acid", "cold", "fire", "lightning", "poison", "thunder"];
const METAMAGIC_CONDITIONS: [&str; 10] = [
    "metamagic-careful",
    "metamagic-distant",
    "metamagic-empowered",
    "metamagic-extended",
    "metamagic-heightened",
    "metamagic-quickened",
    "metamagic-seeking",
    "metamagic-subtle",
    "metamagic-transmuted",
    "metamagic-twinned",
];

/// `CastSpell` (16845–18832).
pub fn cast_spell(r: &mut Resolve<'_>) -> Flow {
    let authoritative = js::truthy(r.command.get("server_authoritative")) || r.context.truthy("serverAuthoritativeCombat");
    if authoritative {
        return authoritative_cast(r);
    }
    let command = r.command.clone();
    let actor_id = js::s(command.get("actor_id"));
    let actor_targets = json!([command.get("actor_id").cloned().unwrap_or(Value::Null)]);
    if js::truthy(command.get("resource")) && js::truthy(command.get("cost")) {
        let resource = js::string(command.get("resource"));
        let pool = crate::core::resource_pool(&r.state, &actor_id, &resource, js::safe_int(command.get("max"), 0));
        let cost = js::safe_int(command.get("cost"), 0);
        if pool.current < cost {
            return Err(rule("Недостаточно ресурса для заклинания", "INSUFFICIENT_RESOURCE"));
        }
        let payload = json!({ "resource": resource, "amount": cost, "before": pool.current, "after": pool.current - cost, "max": pool.max });
        r.events.push(event_from(&command, "ResourceSpent", Some(payload), Some(&actor_targets)));
    }
    let name = command.get("name").filter(|value| js::truthy(Some(value))).map(|value| js::string(Some(value))).unwrap_or_default();
    let payload = json!({ "spell_id": nn(command.get("spell_id")).cloned().unwrap_or(Value::Null), "name": name });
    r.events.push(event_from(&command, "SpellCast", Some(payload), None));
    if js::truthy(command.get("concentration")) {
        let truthy = |key: &str| command.get(key).filter(|value| js::truthy(Some(value)));
        let effect_id = match truthy("concentration_effect_id").or_else(|| truthy("spell_id")).or_else(|| truthy("name")) {
            Some(value) => js::string(Some(value)),
            None => (r.uuid)(),
        };
        let source = command_with_rules(&command, &[rule_ids::CONCENTRATION]);
        r.events.push(event_from(&source, "ConcentrationStarted", Some(json!({ "effect_id": effect_id })), Some(&actor_targets)));
    }
    Ok(())
}

// Только сервер сообщает, какие герои принадлежат другим игрокам.
// В продолжении спрашиваем оставшихся адресатов в порядке выбора целей.
fn request_consent(r: &mut Resolve<'_>, spell: &Value, caster: &str, world: Option<&super::world::Impact>) -> bool {
    let Some(owners) = r.context.get("spellConsentActors").and_then(Value::as_array) else { return false };
    let mut targets = IndexSet::new();
    let world_targets = world.map(|impact| Value::Array(impact.actors.iter().map(|actor| Value::String(actor_id_of(actor))).collect()));
    for target in world_targets.as_ref().or_else(|| r.command.get("target_ids")).and_then(Value::as_array).into_iter().flatten().chain(r.command.get("target_id")) {
        let Some(id) = target.as_str() else { continue };
        if id != caster && owners.contains(target) && sk_core::game::player_actor(&r.state, id).is_some() {
            targets.insert(id);
        }
    }
    let mut remaining = targets.into_iter();
    let Some(id) = remaining.next() else { return false };
    let payload = json!({
        "id": format!("consent:{}:{}", r.state["state_version"], slice_utf16(&template(r.command.get("command_id")), 100)),
        "trigger": "spell-consent", "free_choice": true,
        "actor_id": id, "target_id": id, "source_actor_id": caster,
        "action_ids": ["accept-spell"],
        "action_options": [{"id":"accept-spell","name":"Согласиться","description":"Разрешить это заклинание один раз."}],
        "pending_spell": {"id":spell["id"], "name":spell["name"], "slot_level":r.command["slot_level"]},
        "pending_spell_command": r.command,
        "remaining_consent_actors": remaining.collect::<Vec<_>>(),
        "pending_execution": {"schema_version":1, "readied_release":r.context.truthy("readiedRelease")}
    });
    let target = json!([id]);
    r.push_ruled(&[rule_ids::REACTION], "ReactionWindowOpened", payload, target);
    true
}

/// Контрзаклинание отменяет эффект уже начатого каста, сохраняя его стоимость.
pub(crate) fn spend_twinned_points(r: &mut Resolve<'_>, command: &Value, level: i64) -> Flow {
    if command["twinned"] != true {
        return Ok(());
    }
    let actor_id = js::s(command.get("actor_id"));
    let amount = level.max(1);
    let pool = crate::core::resource_pool(&r.state, &actor_id, "sorcery_points", 0);
    if pool.current < amount {
        return Err(rule("Недостаточно очков чародейства для удвоения", "INSUFFICIENT_RESOURCE"));
    }
    let source = command_with_rules(command, &[rule_ids::RESOURCE]);
    let payload = json!({
        "resource":"sorcery_points", "amount":amount, "before":pool.current, "after":pool.current - amount,
        "max":pool.max, "action_id":"twinned-spell"
    });
    r.events.push(event_from(&source, "ResourceSpent", Some(payload), Some(&json!([actor_id]))));
    Ok(())
}

/// Авторитетный путь `CastSpell` (16846–18821).
fn authoritative_cast(r: &mut Resolve<'_>) -> Flow {
    let state = r.state.clone();
    let actor_id = js::s(r.command.get("actor_id"));
    let actor = sk_core::game::find_actor(&state, &actor_id).cloned();
    let from = crate::tactical_geometry::actor_point(&state, &actor_id);
    let ruleset_options = json!({ "rulesetId": state.get("ruleset_id").cloned().unwrap_or(Value::Null) });
    // Ритуал (Р13): признак проверен в `validate::spell`; здесь — без ячейки
    // и на 10 минут дольше.
    let ritual = crate::spells::ritual::requested(&r.command);
    let scroll = crate::spells::scroll::source(&state, actor.as_ref(), &r.command)?;
    let raw_spell = if let Some(source) = &scroll {
        Some(source.card.clone())
    } else if sk_combat_content::combat_spells::monster_spellcasting_for(actor.as_ref()).is_some() {
        sk_combat_content::combat_spells::monster_combat_spell_for(actor.as_ref(), r.command.get("spell_id"), Some(&ruleset_options))
    } else if ritual {
        crate::spells::ritual::ritual_spell_for(actor.as_ref(), r.command.get("spell_id"), Some(&ruleset_options))
    } else {
        sk_combat_content::combat_spells::combat_spell_for(actor.as_ref(), r.command.get("spell_id"), Some(&ruleset_options))
    };
    let spell = raw_spell.map(|spell| {
        let mut card = crate::spells::slots::with_spell_option_overrides(&spell, r.command.get("spell_option"));
        // Используем только ячейку, подтверждённую при проверке команды.
        if sk_core::game::uses_2014(&state) {
            let slot = slot_level_of(&card, &r.command);
            match card["id"].as_str() {
                Some("bestow-curse") if slot >= 5 => card["concentration"] = Value::Bool(false),
                Some("confusion") => card["radius"] = json!(10 + 5 * (slot - 4).clamp(0, 2)),
                _ => {}
            }
        }
        card
    });
    let spell = Executable::admit(spell, "заклинания")?;
    let uses_2014 = sk_core::game::uses_2014(&state);
    let spell_id_value = spell.get("id").cloned();
    if spell_id_value.as_ref().and_then(Value::as_str) == Some("resistance") && uses_2014 {
        let effect = format!("{}:{}", template(spell_id_value.as_ref()), template(r.command.get("command_id")));
        if let Some(command) = r.command.as_object_mut() {
            command.insert("concentration".into(), Value::Bool(true));
            command.insert("concentration_effect_id".into(), Value::String(effect));
        }
    }
    let combat = sk_core::game::combat(&state).clone();
    let combat_active = js::truthy(combat.get("active"));
    if uses_2014 && matches!(spell["id"].as_str(),Some("fly"|"levitate")) {
        super::flight::check_cast(&state, &actor_id, &js::s(Some(&r.target_id)), &js::s(spell.get("id")))?;
    }
    let world = super::world::impact(&state, &r.command, &spell)?;
    let battle_area = super::world::battle_area(&state, &r.command, &spell)?;
    if let Some(area) = &battle_area {
        if sk_core::game::player_actor(&state, &actor_id).is_some()
            && super::super::world_vote::request(r, &area.residents, &area.actors)? {
            return Ok(());
        }
    }
    if let Some(impact) = &world {
        if super::super::world_vote::request(r, &impact.residents, &impact.actors)? {
            return Ok(());
        }
    }
    if uses_2014 && (world.is_some() || js::is_true(spell.get("requiresWillingTarget"))) && request_consent(r, &spell, &actor_id, world.as_ref()) {
        return Ok(());
    }
    let actor_targets = json!([actor_id]);
    if !combat_active && (ritual || field(&spell, "actionType").and_then(Value::as_str) == Some("long_cast")) {
        let existing = at(sk_core::game::mechanics(&state).get("concentration"), &actor_id);
        if let Some(effect_id) = at(existing, "effect_id").filter(|value| js::truthy(Some(value))) {
            let reason = if ritual { "ritual-cast-started" } else { "long-cast-started" };
            r.push_ruled(&[rule_ids::CONCENTRATION], "ConcentrationEnded", json!({ "reason": reason, "effect_id": effect_id }), actor_targets.clone());
        }
        let extra = if ritual { crate::spells::ritual::RITUAL_EXTRA_MINUTES } else { 0.0 };
        let minutes = crate::core::casting_time_minutes(field(&spell, "castingTime")) + extra;
        if minutes > 0.0 {
            let source = r.command_with_rules(&[rule_ids::RESOURCE]);
            r.append_world_time_consequences(&source, Some(&js::num(minutes)), Some(&json!("minute")), crate::resolve::world_time::TimeAdvanceOptions::default())?;
        }
    }
    let mut command = r.command.clone();
    let counterspell = if r.context.truthy("readiedRelease") || r.context.truthy("additionalBeam") { None } else { crate::reactions::counterspell_window_for(&state, &command, &spell) };
    if let Some(counterspell) = counterspell {
        r.events.push(counterspell);
        return Ok(());
    }
    if combat_active && combat.get("readied").and_then(Value::as_object).is_some_and(|entries| !entries.is_empty())
        && !r.events.iter().any(|event| event.get("event_type").and_then(Value::as_str) == Some("ReactionWindowOpened"))
        && (!uses_2014 || (!r.context.truthy("readiedRelease") && !r.context.truthy("additionalBeam") && !js::is_true(command.get("readied_bypassed"))
            && crate::reactions::perceptible_cast(&state, &actor_id, &spell)))
    {
        readied_spell_window(r, &state, &combat, &command, &actor_id);
        if uses_2014 && r.events.last().and_then(|event| event.get("event_type")).and_then(Value::as_str) == Some("ReactionWindowOpened") {
            return Ok(());
        }
    }
    let spell_ability = field(&spell, "spellcastingAbility").filter(|value| js::truthy(Some(value))).map(|value| js::string(Some(value))).unwrap_or_else(|| "int".into());
    let spell_modifier = ability_modifier(at(at(actor.as_ref(), "abilities"), &spell_ability));
    let monster_spell = nn(field(&spell, "monsterSpell")).cloned();
    let spell_attack_modifier = match monster_spell.as_ref().filter(|value| js::truthy(Some(value))) {
        Some(monster) => js::number(monster.get("attackBonus")) as i64,
        None => sk_combat_content::combat_spells::hero_spell_attack_modifier(actor.as_ref(), &spell_ability),
    };
    let spell_save_dc = match monster_spell.as_ref().filter(|value| js::truthy(Some(value))) {
        Some(monster) => js::number(monster.get("saveDc")) as i64,
        None => 8 + spell_attack_modifier,
    };
    if let Some(usage) = command.get("monster_spell_use").filter(|value| js::truthy(Some(value))) {
        let hidden = crate::core::command_with(&command, "visibility", json!("gm_only"));
        let source = command_with_rules(&hidden, &[rule_ids::CONDITIONS]);
        let condition = format!("{}{}#{}", sk_combat_content::combat_spells::MONSTER_SPELL_USE_CONDITION_PREFIX, template(usage.get("spell_id")), template(usage.get("ordinal")));
        r.events.push(event_from(&source, "ConditionAdded", Some(json!({ "condition": condition, "duration": "until-long-rest", "source_actor": command.get("actor_id").cloned().unwrap_or(Value::Null) })), Some(&actor_targets)));
    }
    let spell_id = template(spell_id_value.as_ref());
    let is_shillelagh = spell_id_value.as_ref().and_then(Value::as_str) == Some(crate::combat::weapons::SHILLELAGH_CONDITION);
    let shillelagh_item = if is_shillelagh { crate::combat::weapons::combat_item_for_command(actor.as_ref(), command.get("item_id")).cloned() } else { None };
    let shillelagh_item_id = shillelagh_item.as_ref().map(|item| crate::combat::weapons::item_instance_key(Some(item)));
    let effect_id = format!("{spell_id}:{}", template(command.get("command_id")));
    let component_events = crate::spells::components::spell_component_cost_events(&state, &command, Some(&spell), &r.context)?;
    r.events.extend(component_events);
    if let Some(source) = &scroll {
        if !source.read(r)? { return Ok(()); }
    }
    spend_twinned_points(r, &command, slot_level_of(&spell, &command))?;
    let spent_slot_resource = if ritual || scroll.is_some() || r.context.truthy("additionalBeam") || r.context.truthy("readiedRelease") {
        None
    } else {
        nn(command.get("spell_slot_resource")).or_else(|| field(&spell, "slotResource")).cloned()
    };
    if let Some(resource) = spent_slot_resource.as_ref().filter(|value| js::truthy(Some(value))) {
        let pool = crate::core::resource_pool(&state, &actor_id, &js::string(Some(resource)), 0);
        r.push_ruled(&[rule_ids::RESOURCE], "ResourceSpent", json!({ "resource": resource, "amount": 1, "before": pool.current, "after": pool.current - 1, "max": pool.max }), actor_targets.clone());
    }
    let previous = at(sk_core::game::mechanics(&state).get("concentration"), &actor_id).cloned();
    if js::truthy(field(&spell, "concentration")) && previous.as_ref().is_some_and(|value| js::truthy(Some(value))) {
        let previous_effect = previous.as_ref().and_then(|value| value.get("effect_id"));
        let mut payload = Map::new();
        payload.insert("reason".into(), json!("replaced"));
        put(&mut payload, "effect_id", previous_effect);
        // Ритуал прерывает прежнюю концентрацию ещё до перевода часов.
        if !(uses_2014 && ritual && previous_effect.is_some_and(|id| js::truthy(Some(id)))) {
            r.push_ruled(&[rule_ids::CONCENTRATION], "ConcentrationEnded", Value::Object(payload), actor_targets.clone());
        }
        let wanted = js::string(previous_effect);
        for summon in crate::normalize::summons::party_summons_for_expiry(&state) {
            let source = nn(summon.get("sourceEffectId")).or_else(|| nn(summon.get("source_effect_id")));
            if js::s(source) != wanted {
                continue;
            }
            r.push_ruled(
                &[rule_ids::CONCENTRATION],
                "SummonedCreatureDismissed",
                json!({ "reason": "concentration_replaced", "summon_lifecycle_version": crate::constants::SUMMON_LIFECYCLE_VERSION }),
                json!([actor_id_of(&summon)]),
            );
        }
    }
    let zone_only_cast = js::is_false(at(field(&spell, "createsAreaEffect"), "resolveOnCast"));
    let aimed_object = super::objects::aimed(&state, &spell, &command);
    let mut affected = if command["twinned"] == true {
        let mut both = (*spell).clone();
        both["maxTargets"] = json!(2);
        let targets = crate::areas::shape::spell_targets_at(&state, &command, &both);
        if targets.len() != 2 {
            return Err(rule("Обе цели удвоения должны оставаться доступны", "INVALID_SPELL_TARGETS"));
        }
        targets
    } else if let Some(impact) = &world { impact.actors.clone() } else if let Some(area) = &battle_area { area.actors.clone() } else if zone_only_cast || aimed_object { Vec::new() } else { crate::areas::shape::spell_targets_at(&state, &command, &spell) };
    if affected.is_empty() && uses_2014 && matches!(spell["id"].as_str(), Some("modify-memory" | "remove-curse" | "greater-restoration")) {
        let target = js::s(Some(&crate::core::target_for(&command)));
        // Дальность уже проверена с учётом метамагии.
        if let Some(resident) = crate::spells::modify_memory::resident(&state, &actor_id, &target, &spell, 60.) {
            affected.push(resident);
        }
    }
    let intercepted = world.is_none() && crate::spells::globe::filter_direct_targets(&state, &actor_id, &spell, &mut command, &mut affected);
    let no_effect = intercepted && affected.is_empty();
    let affected_ids: Vec<String> = affected.iter().map(actor_id_of).collect();
    let touches_on_cast = uses_2014 && at(field(&spell, "createsAreaEffect"), "continuousCondition").is_some();
    let npc_affected = if world.is_some() || super::world::local_battle(&state) || zone_only_cast && !touches_on_cast { Vec::new() } else { crate::areas::shape::npc_spell_targets_at(&state, &command, &spell) };
    // Вредное заклинание, задевающее мирное сюжетное лицо (Р11): герою —
    // отказ, а не урон; заклинание под управлением сервера лицо не задевает.
    // Лечение и усиление его не касаются.
    let npc_affected = if crate::resolve::opening_strike::HARMFUL_SPELL_KINDS.contains(&js::string(field(&spell, "kind")).as_str()) {
        crate::society_helpers::spare_protected_npcs::<crate::pause::Interrupt>(&state, &actor_id, npc_affected)?
    } else {
        npc_affected
    };
    let mut all_affected_ids: Vec<Value> = affected_ids.iter().cloned().map(Value::String).collect();
    all_affected_ids.extend(npc_affected.iter().map(|target| Value::String(js::string(target.npc.get("id")))));
    if uses_2014 && crate::resolve::opening_strike::HARMFUL_SPELL_KINDS.contains(&js::s(field(&spell, "kind")).as_str())
        && sk_core::game::conditions(&state, &actor_id).iter().any(|entry| entry["id"] == "charmed" && all_affected_ids.contains(&entry["source_actor"])) {
        return Err(crate::pause::rule("Очарованное существо не может навредить очаровавшему его", "CHARMED_ATTACK_FORBIDDEN"));
    }
    let wounded_target = affected.first().is_some_and(|target| sk_core::game::actor_hp(target) < crate::core::actor_max_hp(Some(target)));
    let base_damage = if wounded_target && js::truthy(field(&spell, "damageIfTargetWounded")) { field(&spell, "damageIfTargetWounded").cloned() } else { field(&spell, "damage").cloned() };
    let level = level_of(&spell);
    let kind = template(field(&spell, "kind"));
    let scaled = crate::spells::slots::scaled_spell_dice(Some(&with_fields(&spell, &[("damage", base_damage.clone())])), actor.as_ref(), command.get("slot_level"));
    let mut damage_expression = scaled.or_else(|| {
        (["attack", "save", "area-save", "damage", "area-damage"].contains(&kind.as_str()) && js::truthy(base_damage.as_ref())).then(|| Value::String(format!("{}d6", (level + 1).max(1))))
    });
    let actor_level = js::safe_int(at(actor.as_ref(), "level"), 1);
    if uses_2014
        && field(&spell, "level").and_then(Value::as_f64) == Some(0.0)
        && field(&spell, "spellcastingClass").and_then(Value::as_str) == Some("cleric")
        && crate::tables::character_class_key(actor.as_ref().unwrap_or(&Value::Null)).as_deref() == Some("cleric")
        && actor_level >= 8
        && sk_core::text::test(sk_core::re!(r"свет|знан|упоко|магии", "iu"), &sk_combat_content::combat_actions::normalized_combat_subclass_for(actor.as_ref()).unwrap_or_default())
        && js::truthy(damage_expression.as_ref())
    {
        let wisdom = ability_modifier(at(at(actor.as_ref(), "abilities"), "wis"));
        damage_expression = Some(Value::String(dice_expression(damage_expression.as_ref(), Some(&Value::from(wisdom)), 8)?));
    }
    if kind == "attack" && is_true(field(&spell, "damageAddsSpellcastingModifier")) && js::truthy(damage_expression.as_ref()) {
        let bonus = crate::spells::slots::spell_attack_damage_modifier(&spell, actor.as_ref());
        damage_expression = Some(Value::String(dice_expression(damage_expression.as_ref(), Some(&Value::from(bonus)), 6)?));
    }
    let metamagic = condition_ids_for(&state, &actor_id);
    let requested_transmuted = js::s(command.get("transmuted_damage_type"));
    let option_text = js::s(command.get("spell_option"));
    let selected_damage_type = (list_includes(field(&spell, "spellOptions"), &option_text) && ALLOWED_TRANSMUTED_TYPES.contains(&js::string(command.get("spell_option")).as_str()))
        .then(|| js::string(command.get("spell_option")));
    let damage_type = if metamagic.contains("metamagic-transmuted") && ALLOWED_TRANSMUTED_TYPES.contains(&requested_transmuted.as_str()) {
        Value::String(requested_transmuted.clone())
    } else if let Some(selected) = selected_damage_type.as_ref() {
        Value::String(selected.clone())
    } else {
        nn(field(&spell, "damageType")).or_else(|| nn(field(&spell, "damageTypes").and_then(Value::as_array).and_then(|list| list.first()))).cloned().unwrap_or_else(|| json!("force"))
    };
    let range = field(&spell, "range");
    let effective_range = if metamagic.contains("metamagic-distant") && js::number(range) > 0.0 { Some(js::num(js::number(range) * 2.0)) } else { range.cloned() };
    let effective_action_type = if metamagic.contains("metamagic-quickened") && field(&spell, "actionType").and_then(Value::as_str) == Some("action") {
        Some(json!("bonus_action"))
    } else {
        field(&spell, "actionType").cloned()
    };
    // Визуальная геометрия события (16987–16996).
    let target_kind = field(&spell, "target").and_then(Value::as_str);
    let source_point = if target_kind == Some("self") { from.map(point_json) } else { command.get("to").cloned() };
    let visual_gate = (target_kind == Some("point") && js::truthy(command.get("to"))) || (target_kind == Some("self") && ["area-save", "area-damage"].contains(&kind.as_str()) && from.is_some());
    let visual_target = if visual_gate {
        let x = js::number(at(source_point.as_ref(), "x"));
        let y = js::number(at(source_point.as_ref(), "y"));
        (crate::core::is_safe_integer_f64(x) && crate::core::is_safe_integer_f64(y)).then(|| Point::new(x, y))
    } else {
        None
    };
    let (visual_target_visible, visual_origin_visible) = match visual_target {
        Some(target) => {
            let cells = crate::tactical_geometry::tactical_cell_map(&state);
            let revealed = |point: Point| cells.get(&crate::tactical_geometry::key_of(point)).is_some_and(|cell| is_true(cell.get("revealed")));
            (revealed(target), from.is_some_and(revealed))
        }
        None => (false, false),
    };
    let spell_cast_event_id = format!("spell-cast:{}", slice_utf16(&template(command.get("command_id")), 100));
    let additional_or_readied = r.context.truthy("additionalBeam") || r.context.truthy("readiedRelease");
    let mut payload = Map::new();
    if command["twinned"] == true {
        payload.insert("twinned".into(), json!(true));
    }
    put(&mut payload, "spell_id", spell_id_value.as_ref());
    put(&mut payload, "name", field(&spell, "name"));
    if let Some(source) = &scroll {
        payload.insert("source".into(), json!({"kind":"spell-scroll","item_id":source.item["id"],"catalog_id":source.item["catalog_id"]}));
    }
    put(&mut payload, "kind", field(&spell, "kind"));
    put(&mut payload, "action_type", effective_action_type.as_ref());
    if uses_2014 {
        payload.insert("spellcasting_2014_version".into(), json!(1));
    }
    if !uses_2014 && spent_slot_resource.as_ref().is_some_and(|value| js::truthy(Some(value))) {
        payload.insert("slot_spell_2024_version".into(), json!(1));
    }
    if additional_or_readied {
        payload.insert("economy_consumed".into(), Value::Bool(false));
    }
    if ritual {
        payload.insert("ritual".into(), Value::Bool(true));
    }
    put(&mut payload, "level", field(&spell, "level"));
    put(&mut payload, "slot_level", nn(command.get("slot_level")).or_else(|| field(&spell, "level")));
    put(&mut payload, "range_feet", effective_range.as_ref());
    payload.insert("concentration".into(), Value::Bool(!no_effect && js::truthy(field(&spell, "concentration"))));
    if intercepted {
        payload.insert("barrier_version".into(), json!(1));
        let reason = if no_effect { "no_effect_reason" } else { "partial_effect_reason" };
        payload.insert(reason.into(), json!("magical-barrier"));
    }
    put(&mut payload, "source_url", field(&spell, "sourceUrl"));
    payload.insert("spell_option".into(), if uses_2014 && spell_id == "magic-mouth" { Value::Null } else { nn(command.get("spell_option")).cloned().unwrap_or(Value::Null) });
    if js::s(field(&spell, "id")) == "magic-missile" {
        if let Some(ids) = command.get("missile_target_ids").filter(|value| value.is_array()) {
            payload.insert("missile_target_ids".into(), ids.clone());
        }
    }
    let cae = field(&spell, "createsAreaEffect");
    let no_damage_type = nn(field(&spell, "damage")).is_none()
        && nn(field(&spell, "damageType")).is_none()
        && !has_length(field(&spell, "damageTypes"))
        && !js::truthy(field(&spell, "bonusDamage"))
        && !js::truthy(at(cae, "damage"))
        && !js::truthy(at(field(&spell, "nextWeaponHit"), "damage"))
        && !js::truthy(at(field(&spell, "summon"), "damage"))
        && selected_damage_type.is_none();
    payload.insert("damage_type".into(), if no_damage_type { Value::Null } else { damage_type.clone() });
    if is_shillelagh {
        payload.insert("item_id".into(), nn(at(shillelagh_item.as_ref(), "id")).cloned().unwrap_or(Value::Null));
        payload.insert("item_instance_id".into(), shillelagh_item_id.clone().map(Value::String).unwrap_or(Value::Null));
        payload.insert("spellcasting_ability".into(), Value::String(spell_ability.clone()));
        payload.insert("magical_weapon".into(), Value::Bool(true));
    }
    if let Some(impact) = &world {
        impact.add_geometry(&mut payload);
        if spell_id == "fireball" && damage_type == "fire" {
            payload.insert("world_scorch_version".into(), json!(1));
        }
    } else if !no_effect && spell_id == "fireball" && damage_type == "fire" {
        if let Some(point) = super::world::combat_center(&state, &command) {
            payload.insert("world_scorch_version".into(), json!(2));
            payload.insert("world_scorch_point".into(), point);
            payload.insert("radius_feet".into(), spell["radius"].clone());
        }
    }
    if visual_target_visible {
        if let (true, Some(origin)) = (visual_origin_visible, from) {
            payload.insert("from".into(), point_json(origin));
        }
        let target = visual_target.unwrap_or(Point::new(0.0, 0.0));
        payload.insert("to".into(), point_json(target));
        if let Some(shape) = field(&spell, "areaShape").filter(|value| js::truthy(Some(value))) {
            payload.insert("area_shape".into(), shape.clone());
        }
        if let Some(origin) = field(&spell, "areaOrigin").filter(|value| js::truthy(Some(value))) {
            payload.insert("area_origin".into(), origin.clone());
        }
        if nn(field(&spell, "radius")).is_some() {
            payload.insert("radius_feet".into(), Value::from(crate::spells::field::radius_feet(&spell, &command, 0)));
        }
        if nn(field(&spell, "areaSideFeet")).is_some() {
            payload.insert("area_side_feet".into(), Value::from(js::safe_int(field(&spell, "areaSideFeet"), 0).max(0)));
        }
        if let Some(aim) = command.get("combat_point") {
            payload.insert("combat_point".into(), aim.clone());
        } else if crate::areas::shape::circular_spell_geometry(&spell) {
            payload.insert("area_geometry_version".into(), json!(sk_geometry::circular_area_geometry::CIRCULAR_AREA_GEOMETRY_VERSION));
            payload.insert("area_grid_origin".into(), sk_geometry::circular_area_geometry::grid_origin_for_target_cell(target).to_value());
        }
    }
    let cast_targets = Value::Array(all_affected_ids);
    // Если сфера отсекла все цели области, пустой список значим:
    // event_from без него подставляет исходные target_ids команды.
    let protected_area = world.is_some() || matches!(target_kind, Some("point" | "self"))
        && !crate::spells::globe::barriers(&crate::tactical_geometry::Scene::new(&state), &actor_id, &spell).is_empty();
    if aimed_object {
        payload.insert("prop_id".into(), command["item_id"].clone());
        payload.insert("to".into(), command["to"].clone());
    }
    let explicit_targets = (aimed_object || intercepted || protected_area || cast_targets.as_array().is_some_and(|ids| !ids.is_empty())).then_some(&cast_targets);
    let mut cast_event = event_from(&command, "SpellCast", Some(Value::Object(payload)), explicit_targets);
    cast_event["event_id"] = Value::String(spell_cast_event_id.clone());
    super::utility::divination(r, &spell, &actor_id, &mut cast_event)?;
    r.events.push(cast_event);
    if is_shillelagh {
        let removal = crate::combat::weapons::shillelagh_removal_events(&state, &command, crate::combat::weapons::ShillelaghRemoval { item_key: None, exclude_item_key: None, reason: Some("recast") });
        r.events.extend(removal);
    }
    for condition in METAMAGIC_CONDITIONS {
        if metamagic.contains(condition) {
            r.push_ruled(&[rule_ids::CONDITIONS], "ConditionRemoved", json!({ "condition": condition }), actor_targets.clone());
        }
    }
    if !no_effect && js::truthy(field(&spell, "concentration")) {
        r.push_ruled(&[rule_ids::CONCENTRATION], "ConcentrationStarted", json!({ "effect_id": effect_id }), actor_targets.clone());
    }
    if js::truthy(field(&spell, "nextWeaponHit")) {
        let duration = if js::truthy(field(&spell, "concentration")) {
            "concentration".to_string()
        } else if js::truthy(field(&spell, "durationRounds")) {
            format!("rounds:{}", template(field(&spell, "durationRounds")))
        } else {
            "until-used".to_string()
        };
        let mut payload = Map::new();
        payload.insert("condition".into(), Value::String(format!("next-weapon-hit:{spell_id}")));
        payload.insert("duration".into(), Value::String(duration));
        payload.insert("source_actor".into(), command.get("actor_id").cloned().unwrap_or(Value::Null));
        payload.insert("effect_id".into(), Value::String(effect_id.clone()));
        put(&mut payload, "spell_id", spell_id_value.as_ref());
        payload.insert("save_dc".into(), Value::from(spell_save_dc));
        payload.insert("slot_level".into(), Value::from(slot_level_of(&spell, &command)));
        if uses_2014 {
            payload.extend(crate::conditions::spell_timed_condition_payload(&state, &command, &spell, metamagic.contains("metamagic-extended")));
            crate::spells::control_wave::deadline(&state, &spell_id, metamagic.contains("metamagic-extended"), &mut payload);
            if spell_id == "flame-arrows" {
                payload.insert("source_item_id".into(), json!(crate::spells::ammunition::flame_quiver(&state, &actor_id)));
                payload.insert("shots_remaining".into(), json!(12 + 2 * (slot_level_of(&spell, &command) - 3).max(0)));
            }
        }
        r.push_ruled(&[rule_ids::CONDITIONS], "ConditionAdded", Value::Object(payload), actor_targets.clone());
    }
    if js::truthy(field(&spell, "grantsDashOnCast")) {
        let movement_bonus = crate::speed::effective_speed_feet(&state, actor.as_ref().unwrap_or(&Value::Null), &actor_id);
        let mut payload = Map::new();
        payload.insert("action_id".into(), Value::String(format!("{spell_id}:initial-dash")));
        put(&mut payload, "name", field(&spell, "name"));
        payload.insert("action_type".into(), json!("free"));
        payload.insert("movement_bonus".into(), Value::from(movement_bonus));
        payload.insert("dash_count".into(), json!(1));
        payload.insert("movement_contract_version".into(), json!(2));
        r.push_ruled(&[rule_ids::TURNS], "CombatActionUsed", Value::Object(payload), actor_targets.clone());
    }
    let spell_area_center = if js::truthy(cae) {
        if field(&spell, "areaOrigin").and_then(Value::as_str) == Some("self") || target_kind == Some("self") {
            Some(point_value(crate::tactical_geometry::actor_point(&state, &actor_id)))
        } else {
            command.get("to").cloned()
        }
    } else {
        None
    };
    let mut cast = Cast {
        command: command.clone(),
        actor_id: actor_id.clone(),
        actor,
        spell: spell.clone(),
        spell_ability,
        spell_modifier,
        spell_attack_modifier,
        spell_save_dc,
        shillelagh_item_id,
        effect_id,
        affected,
        npc_affected,
        damage_expression,
        metamagic,
        damage_type,
        effective_range,
        spell_cast_event_id,
    };
    if no_effect {
        return super::summon::additional_beams(r, &cast);
    }
    let center = spell_area_center.filter(|value| js::truthy(Some(value)));
    if js::truthy(cae) {
        if let Some(center) = center.as_ref() {
            spell_area_created(r, &state, &cast, center)?;
        }
    }
    if world.is_none() && js::string(Some(&cast.damage_type)) == "fire" && !aimed_object && !(uses_2014 && spell_id == "produce-flame" && command["spell_option"] == "flame-hold") {
        burn_flammable_areas(r, &state, &cast, if js::truthy(cae) { center.as_ref() } else { None })?;
    }
    if uses_2014 && spell_id == "light" {
        super::utility::dismiss_previous_light(r, &cast);
    }
    if matches!(spell_id.as_str(), "thunderclap" | "thunderwave" | "thunder-step") {
        crate::spells::hearing::thunder(&state, &command, &actor_id, &spell_id, &mut r.events);
    }
    if let Some(mut impact) = world {
        super::save::saving_throw_with_residents(r, &mut cast, &mut impact.residents)?;
        if !impact.residents.is_empty() {
            r.events.extend(crate::world_impact::react(&state, &command, &impact.residents));
        }
        crate::resolve::world_assault::start_with_enemies(r, &impact.residents, &impact.actors)?;
        return Ok(());
    }
    if let Some(mut area) = battle_area.filter(|area| !area.residents.is_empty()) {
        cast.command["world_aim"] = area.center;
        super::save::saving_throw_with_residents(r, &mut cast, &mut area.residents)?;
        let after = r.project_events()?;
        let assaults = crate::world_impact::react(&after, &cast.command, &area.residents);
        if sk_core::game::player_actor(&state, &actor_id).is_some() {
            r.events.extend(assaults);
        } else {
            // Очевидцы видели поступок противника. Герою его не приписываем.
            for e in r.events.iter_mut().filter(|e| e["event_type"] == "ResidentDamaged" && e["payload"]["source_event_id"] == cast.spell_cast_event_id) {
                if let Some(seen) = assaults.iter().find(|a| a["payload"]["npc_id"] == e["payload"]["target_id"]) {
                    e["payload"]["witness_ids"] = seen["payload"]["witness_ids"].clone();
                }
            }
        }
    } else {
        dispatch_kind(r, &mut cast)?;
    }
    super::objects::apply_area(r, &state, &cast);
    if uses_2014 && spell_id == "thunderwave" {
        let pushed = r.project_events()?;
        super::thunderwave::push(r, &pushed, &cast);
    }
    if uses_2014 && spell_id == "levitate" {
        super::flight::lift(r, &cast)?;
    }
    if uses_2014 && matches!(spell_id.as_str(), "light" | "daylight" | "dancing-lights" | "darkness" | "faerie-fire") {
        super::utility::resolve_lighting(r, &cast)?;
    }
    super::summon::additional_beams(r, &cast)?;
    // Этап Г2: площадное заклинание со стихийным уроном оставляет след на карте.
    crate::terrain_marks::push_cast_mark(&mut r.events, &r.context, &state, &cast.command, &cast.spell, &js::string(Some(&cast.damage_type)), &cast.spell_cast_event_id);
    Ok(())
}

/// Ветка по виду заклинания (17242–18778).
fn dispatch_kind(r: &mut Resolve<'_>, cast: &mut Cast) -> Flow {
    if sk_core::game::uses_2014(&r.state) && super::continued::begin(r, cast)? {
        return Ok(());
    }
    let spell = cast.spell.clone();
    let kind = template(field(&spell, "kind"));
    let id = field(&spell, "id").and_then(Value::as_str).unwrap_or("");
    if id == super::contingency::SPELL && sk_core::game::uses_2014(&r.state) {
        return super::contingency::prepare(r, cast);
    }
    if matches!(id, "speak-with-dead" | "speak-with-animals") && sk_core::game::uses_2014(&r.state) {
        return super::witnesses::begin(r, cast);
    }
    if sk_core::game::uses_2014(&r.state) && super::minds::applies(id) { return super::minds::cast(r, cast); }
    if crate::spells::illusions::applies(id) && sk_core::game::uses_2014(&r.state) {
        return super::illusions::cast(r, cast);
    }
    if id == "goodberry" && sk_core::game::uses_2014(&r.state) {
        return super::goodberry::cast_spell(r, cast);
    }
    if id == crate::spells::heat_metal::SPELL && sk_core::game::uses_2014(&r.state) {
        return super::heat_metal::cast_spell(r, cast);
    }
    if sk_core::game::uses_2014(&r.state) && id == "thaumaturgy" {
        return super::doors::thaumaturgy(r, cast);
    }
    if sk_core::game::uses_2014(&r.state) && id == "mage-hand" && sk_core::game::has_condition(&r.state, &cast.actor_id, id) {
        r.push_ruled(&[rule_ids::CONDITIONS], "ConditionRemoved", json!({"condition": id, "reason": "recast"}), json!([cast.actor_id]));
    }
    if is_true(field(&spell, "automaticHit")) && js::truthy(field(&spell, "projectileCount")) {
        return super::attack::magic_missile(r, cast);
    }
    if js::truthy(field(&spell, "hitPointPoolDice")) {
        return super::attack::hit_point_pool(r, cast);
    }
    if kind == "attack" {
        if cast.command["twinned"] == true {
            // Отдельная атака по каждой цели, но общий SpellCast и один расход.
            let targets = std::mem::take(&mut cast.affected);
            for target in &targets {
                cast.affected = vec![target.clone()];
                super::attack::spell_attack(r, cast)?;
            }
            cast.affected = targets;
            return Ok(());
        }
        return super::attack::spell_attack(r, cast);
    }
    if ["save", "area-save", "debuff"].contains(&kind.as_str()) {
        return super::save::saving_throw_spell(r, cast);
    }
    if ["damage", "area-damage"].contains(&kind.as_str()) {
        return super::save::damage_spell(r, cast);
    }
    if kind == "healing" && js::truthy(field(&spell, "selfDamage")) {
        return super::heal_buff::life_transference(r, cast);
    }
    if kind == "healing" {
        return super::heal_buff::healing(r, cast);
    }
    if is_true(field(&spell, "unlocksTarget")) {
        return super::heal_buff::knock(r, cast);
    }
    if is_true(field(&spell, "dispelsMagic")) {
        return super::heal_buff::dispel_magic(r, cast);
    }
    if id == "borrowed-knowledge" || id == "skill-empowerment" {
        return super::heal_buff::skill_buff(r, cast);
    }
    if ["buff", "utility"].contains(&kind.as_str()) {
        return super::heal_buff::buff(r, cast);
    }
    if kind == "teleport" {
        return super::utility::teleport(r, cast);
    }
    if kind == "summon" {
        return super::summon::summon(r, cast);
    }
    if sk_core::game::uses_2014(&r.state) {
        return Err(rule("Для этого вида заклинания нет серверного обработчика", "MECHANICS_NOT_VERIFIED"));
    }
    Ok(())
}

/// Заготовленная атака на творящего заклинание (16887–16911).
fn readied_spell_window(r: &mut Resolve<'_>, state: &Value, combat: &Value, command: &Value, actor_id: &str) {
    let caster_is_enemy = sk_core::game::is_enemy_actor(state, actor_id);
    let mut order: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for (index, entry) in items(combat.get("initiative")).iter().enumerate() {
        order.insert(js::string(entry.get("actor_id")), index);
    }
    let blocking = crate::reactions::opportunity_blocking_conditions();
    let readied = crate::pause::object_entries(nn(combat.get("readied")));
    let mut candidates: Vec<(String, Value)> = readied
        .into_iter()
        .filter(|(ready_id, entry)| {
            js::string(at(Some(entry), "trigger")) == "enemy-casts-spell"
                && ready_id != actor_id
                && sk_core::game::is_enemy_actor(state, ready_id) != caster_is_enemy
                && living(sk_core::game::find_actor(state, ready_id))
                && crate::reactions::reaction_available(state, ready_id)
                && {
                    let ids = condition_ids_for(state, ready_id);
                    !blocking.iter().any(|condition| ids.contains(*condition))
                }
        })
        .filter(|(ready_id, entry)| {
            if !sk_core::game::uses_2014(state) {
                return js::truthy(entry.get("spell_id")) || crate::targets::distance_between_actors(state, ready_id, actor_id).is_none_or(|distance| distance <= 5.0);
            }
            let range = entry.get("range_feet").and_then(Value::as_f64).unwrap_or(5.0);
            let other_target = matches!(entry.get("target_kind").and_then(Value::as_str), Some("self" | "ally"));
            (other_target || crate::targets::distance_between_actors(state, ready_id, actor_id).is_some_and(|distance| distance <= range))
                && crate::reactions::readied_source_visible(state, ready_id, actor_id, crate::tactical_geometry::actor_point(state, actor_id))
        })
        .collect();
    let rank = |id: &str| order.get(id).map_or(9_007_199_254_740_991_i64, |index| *index as i64);
    candidates.sort_by(|(left, _), (right, _)| rank(left).cmp(&rank(right)).then_with(|| sk_core::text::locale_compare(left, right)));
    let Some((ready_id, entry)) = candidates.into_iter().next() else { return };
    let option = crate::core::readied_option_for(Some(&entry), None);
    let reasoned = crate::core::readied_option_for(Some(&entry), Some("Враг начал творить заклинание"));
    let mut payload = json!({
        "id": format!("reaction:{}:readied", template(command.get("command_id"))),
        "trigger": "readied",
        "readied_trigger": "enemy-casts-spell",
        "actor_id": ready_id,
        "source_actor_id": command.get("actor_id").cloned().unwrap_or(Value::Null),
        "target_id": command.get("actor_id").cloned().unwrap_or(Value::Null),
        "action_ids": [option.get("id").cloned().unwrap_or(Value::Null)],
        "action_options": [reasoned],
        "damage": null,
    });
    if sk_core::game::uses_2014(state) {
        payload["pending_spell_command"] = crate::core::command_with(command, "readied_bypassed", json!(true));
    }
    r.push_ruled(&[rule_ids::REACTION], "ReactionWindowOpened", payload, json!([ready_id]));
}

/// Поля области для пересечения: `{ center, ...circularAreaMetadata, radius_feet,
/// area_shape, area_side_feet? }`.
fn area_probe(spell: &Value, center: &Value, minimum_radius: i64) -> Value {
    let mut probe = Map::new();
    probe.insert("center".into(), center.clone());
    extend(&mut probe, crate::areas::shape::circular_area_metadata(spell, Some(center)));
    probe.insert("radius_feet".into(), Value::from(js::safe_int(field(spell, "radius"), 5).max(minimum_radius)));
    probe.insert("area_shape".into(), nn(field(spell, "areaShape")).cloned().unwrap_or_else(|| json!("sphere")));
    if let Some(height) = crate::areas::shape::cylinder_height(spell) {
        probe.insert("area_height_feet".into(), json!(height));
    }
    if nn(field(spell, "areaSideFeet")).is_some() {
        probe.insert("area_side_feet".into(), Value::from(js::safe_int(field(spell, "areaSideFeet"), 0).max(0)));
    }
    Value::Object(probe)
}

/// `SpellAreaCreated` длящейся области заклинания и гашение пламени (17064–17170).
fn spell_area_created(r: &mut Resolve<'_>, state: &Value, cast: &Cast, center: &Value) -> Flow {
    let spell = &cast.spell;
    let command = &cast.command;
    let cae = field(spell, "createsAreaEffect").cloned().unwrap_or(Value::Null);
    let cae_field = |key: &str| at(Some(&cae), key);
    let uses_2014 = sk_core::game::uses_2014(state);
    let level = level_of(spell);
    let save_ability = if cae.as_object().is_some_and(|map| map.contains_key("saveAbility")) { cae_field("saveAbility") } else { field(spell, "saveAbility") };
    let extra_levels = Value::from((js::safe_int(command.get("slot_level"), level) - level).max(0));
    let area_damage = if js::truthy(cae_field("damage")) && is_true(cae_field("cantripScaling")) {
        let damage = Value::String(template(cae_field("damage")));
        Some(crate::spells::slots::scaled_spell_dice(Some(&with_fields(spell, &[("damage", Some(damage.clone()))])), cast.actor.as_ref(), command.get("slot_level")).unwrap_or(damage))
    } else if js::truthy(cae_field("damage")) {
        let per_level = Value::from(js::safe_int(nn(cae_field("upcastDicePerLevel")).or_else(|| field(spell, "upcastDicePerLevel")), 0));
        Some(Value::String(crate::spells::slots::scaled_dice_expression(&template(cae_field("damage")), Some(&extra_levels), Some(&per_level), None)))
    } else {
        None
    };
    let healing = if js::truthy(cae_field("healing")) {
        let per_level = Value::from(js::safe_int(cae_field("upcastHealingDicePerLevel"), 0));
        Value::String(crate::spells::slots::scaled_dice_expression(&template(cae_field("healing")), Some(&extra_levels), Some(&per_level), None))
    } else {
        Value::Null
    };
    let mut effect = Map::new();
    effect.insert("id".into(), Value::String(cast.effect_id.clone()));
    effect.insert("effect_id".into(), Value::String(cast.effect_id.clone()));
    put(&mut effect, "spell_id", field(spell, "id"));
    effect.insert("source_actor".into(), command.get("actor_id").cloned().unwrap_or(Value::Null));
    if uses_2014 {
        let scene = crate::tactical_geometry::Scene::new(state);
        let excluded: Vec<_> = crate::spells::globe::barriers(&scene, &cast.actor_id, spell)
            .into_iter().filter_map(|globe| globe.get("effect_id").cloned()).collect();
        if !excluded.is_empty() {
            effect.insert("excluded_globe_ids".into(), Value::Array(excluded));
        }
        effect.insert("spell_level_version".into(), json!(1));
        effect.insert("slot_level".into(), Value::from(slot_level_of(spell, command)));
    }
    effect.insert("center".into(), json!({ "x": js::num(js::number(center.get("x"))), "y": js::num(js::number(center.get("y"))) }));
    if let Some(aim) = command.get("combat_point").filter(|_| spell["areaOrigin"] != "self" && spell["id"] != "guardian-of-faith") {
        effect.insert("combat_point".into(), aim.clone());
        if spell["areaShape"] == "line" {
            if let Some(at) = crate::tactical_geometry::actor_point(state, &cast.actor_id) {
                let origin = crate::geometry::footprint::combat_center(state, &cast.actor_id, at);
                let angle = (origin.y*1.524 - aim["z"].as_f64().unwrap_or_default()).atan2(origin.x*1.524 - aim["x"].as_f64().unwrap_or_default());
                effect.insert("combat_angle".into(), json!(angle));
                effect.insert("area_width_feet".into(), json!(js::safe_int(spell.get("areaWidthFeet"),5)));
            }
        }
    } else {
        extend(&mut effect, crate::areas::shape::circular_area_metadata(spell, Some(center)));
    }
    effect.insert("radius_feet".into(), Value::from(crate::spells::field::radius_feet(spell, command, if uses_2014 && spell["id"] == "warding-wind" { 10 } else { 5 })));
    effect.insert("area_shape".into(), nn(field(spell, "areaShape")).cloned().unwrap_or_else(|| json!("sphere")));
    if let Some(height) = crate::areas::shape::cylinder_height(spell) {
        effect.insert("area_height_feet".into(), json!(height));
    }
    if nn(field(spell, "areaSideFeet")).is_some() {
        effect.insert("area_side_feet".into(), Value::from(js::safe_int(field(spell, "areaSideFeet"), 0).max(0)));
    }
    effect.insert("difficult_terrain".into(), Value::Bool(is_true(cae_field("difficultTerrain"))));
    let multiplier = js::safe_int(cae_field("movementCostMultiplier"), 0);
    if multiplier > 2 {
        effect.insert("movement_cost_multiplier".into(), Value::from(multiplier));
    }
    effect.insert("trigger_on_enter".into(), Value::Bool(is_true(cae_field("triggerOnEnter"))));
    effect.insert("trigger_on_turn_start".into(), Value::Bool(is_true(cae_field("triggerOnTurnStart"))));
    effect.insert("trigger_on_turn_end".into(), Value::Bool(is_true(cae_field("triggerOnTurnEnd"))));
    if uses_2014 {
        if let Some(condition @ ("blinded" | "deafened")) = cae_field("continuousCondition").and_then(Value::as_str) {
            effect.insert("continuous_condition".into(), json!(condition));
            effect.insert("fully_covered".into(), json!(is_true(cae_field("fullyCovered"))));
        }
        if let Some(feet) = cae_field("driftFeet").and_then(Value::as_i64) {
            effect.insert("drift_feet".into(), json!(feet));
        }
        if let Some(kind @ ("heavy" | "magical-darkness")) = cae_field("obscurement").and_then(Value::as_str) {
            effect.insert("obscurement".into(), Value::from(kind));
        }
        for (key, stored) in [
            ("damagePerStep", "damage_per_step"), ("entryDuringOwnTurn", "entry_during_own_turn"), ("releaseOnExit", "release_on_exit"),
            ("dispersesFog", "disperses_fog"), ("dispersedByWind", "dispersed_by_wind"),
        ] {
            if is_true(cae_field(key)) {
                effect.insert(stored.into(), Value::Bool(true));
            }
        }
    }
    effect.insert("save_ability".into(), nn(save_ability).cloned().unwrap_or(Value::Null));
    effect.insert("save_dc".into(), Value::from(cast.spell_save_dc));
    effect.insert("condition".into(), nn(cae_field("condition")).cloned().unwrap_or(Value::Null));
    if js::truthy(cae_field("conditionDuration")) {
        effect.insert("condition_duration".into(), Value::String(template(cae_field("conditionDuration"))));
    }
    if is_true(cae_field("spendActionOnFail")) {
        effect.insert("spend_action_on_fail".into(), Value::Bool(true));
    }
    if js::truthy(cae_field("failedActionName")) {
        effect.insert("failed_action_name".into(), Value::String(template(cae_field("failedActionName"))));
    }
    if js::truthy(cae_field("saveDamageType")) {
        effect.insert("save_damage_type".into(), Value::String(template(cae_field("saveDamageType"))));
    }
    for (source, target) in [("requiresBreathing", "requires_breathing"), ("requiresFullFootprint", "requires_full_footprint"), ("concentrationSaveOnTurnStart", "concentration_save_on_turn_start")] {
        if is_true(cae_field(source)) {
            effect.insert(target.into(), Value::Bool(true));
        }
    }
    effect.insert("damage".into(), area_damage.unwrap_or(Value::Null));
    let damage_amount = js::safe_int(cae_field("damageAmount"), 0).max(0);
    if damage_amount > 0 {
        effect.insert("damage_amount".into(), Value::from(damage_amount));
    }
    let damage_limit = js::safe_int(cae_field("damageLimit"), 0).max(0);
    if damage_limit > 0 {
        effect.insert("damage_limit".into(), Value::from(damage_limit));
        effect.insert("damage_dealt".into(), Value::from(0));
    }
    effect.insert("healing".into(), healing);
    effect.insert("damage_type".into(), nn(cae_field("damageType")).or_else(|| nn(field(spell, "damageType"))).cloned().unwrap_or(Value::Null));
    effect.insert("half_on_save".into(), Value::Bool(is_true(cae_field("halfOnSave"))));
    effect.insert("follows_source".into(), Value::Bool(is_true(cae_field("followsSource"))));
    if let Some(flammable) = cae_field("flammable").filter(|value| js::truthy(Some(value))) {
        effect.insert("flammable".into(), flammable.clone());
    }
    if is_true(cae_field("dousesFlames")) {
        effect.insert("douses_flames".into(), Value::Bool(true));
    }
    if is_true(cae_field("openFlame")) {
        effect.insert("open_flame".into(), Value::Bool(true));
    }
    if let Some(wall) = crate::spells::barriers::layout(state, command, spell)? {
        effect.insert("cells".into(), crate::areas::shape::cells_json(&wall.cells));
        effect.insert("barrier".into(), wall.barrier);
    } else if field(spell, "areaShape").and_then(Value::as_str) == Some("line") && command.get("combat_point").is_none() {
        let cells = crate::areas::shape::wall_cells(state, command, spell);
        effect.insert("cells".into(), crate::areas::shape::cells_json(&cells));
    }
    if uses_2014 && is_true(cae_field("requiresPlants")) {
        let cells = crate::spells::field::plant_cells(state, command, spell);
        effect.insert("cells".into(), crate::areas::shape::cells_json(&cells));
    }
    if uses_2014 && is_true(cae_field("undispellable")) {
        effect.insert("undispellable".into(), json!(true));
    }
    if is_true(cae_field("oncePerTurn")) {
        effect.insert("once_per_turn".into(), Value::Bool(true));
    }
    if uses_2014 && field(spell, "id").and_then(Value::as_str) == Some("guardian-of-faith") {
        let body = crate::areas::guardian::body(Point::from_value(Some(center)));
        effect.insert("guardian_cells".into(), crate::areas::shape::cells_json(&body));
    }
    if uses_2014 && field(spell, "id").and_then(Value::as_str) == Some("cordon-of-arrows") {
        let inventory = crate::spells::components::spell_inventory_for(state, cast.actor.as_ref());
        effect.insert("cordon_version".into(), json!(1));
        effect.insert("arrows_remaining".into(), json!(crate::spells::ammunition::cordon_stock(&inventory, command)));
    }
    if is_true(cae_field("skipAlreadyAffected")) {
        effect.insert("skip_already_affected".into(), Value::Bool(true));
    }
    if uses_2014 {
        let feet = js::safe_int(cae_field("pullToCenterFeet"), 0);
        if feet > 0 {
            effect.insert("pull_to_center_feet".into(), Value::from(feet));
        }
    }
    let push_feet = js::safe_int(cae_field("pushFeet"), 0);
    if push_feet > 0 {
        effect.insert("push_feet".into(), Value::from(push_feet));
    }
    if let Some(profile) = cae_field("turnStartProfile").filter(|value| js::truthy(Some(value))) {
        let mut entry = Map::new();
        entry.insert("damage".into(), if js::truthy(profile.get("damage")) { Value::String(template(profile.get("damage"))) } else { Value::Null });
        entry.insert("damage_type".into(), nn(profile.get("damageType")).cloned().unwrap_or(Value::Null));
        entry.insert("save_ability".into(), nn(profile.get("saveAbility")).cloned().unwrap_or(Value::Null));
        entry.insert("condition".into(), nn(profile.get("condition")).cloned().unwrap_or(Value::Null));
        if js::truthy(profile.get("conditionDuration")) {
            entry.insert("condition_duration".into(), Value::String(template(profile.get("conditionDuration"))));
        }
        effect.insert("turn_start_profile".into(), Value::Object(entry));
    }
    if is_true(cae_field("sparesAllies")) {
        effect.insert("unaffected_actor_ids".into(), js::strings_value(crate::areas::shape::area_caster_side_ids(state, &cast.actor_id)));
    }
    if is_true(cae_field("sparesSource")) && !is_true(cae_field("sparesAllies")) {
        effect.insert("unaffected_actor_ids".into(), json!([template(command.get("actor_id"))]));
    }
    effect.insert("concentration".into(), Value::Bool(js::truthy(field(spell, "concentration"))));
    let expires = if is_true(cae_field("permanent")) {
        9_007_199_254_740_991_i64
    } else {
        js::safe_int(sk_core::game::combat(state).get("round"), 1) + js::safe_int(field(spell, "durationRounds"), 1).max(1)
    };
    effect.insert("expires_round".into(), Value::from(expires));
    if uses_2014 && (cae_field("durationSeconds").is_some() || is_true(cae_field("anchoredToScene"))) {
        // Ритуал и долгое сотворение сдвигают часы до появления области.
        let started_at = if r.events.iter().any(|event| event["event_type"] == "TimeAdvanced") {
            crate::world_clock::world_time_seconds(&r.project_events()?)
        } else {
            crate::world_clock::world_time_seconds(state)
        };
        crate::areas::lifecycle::stamp(&mut effect, &cae, started_at, cast.metamagic.contains("metamagic-extended"));
    }
    let effect = Value::Object(effect);
    let wind = if (is_true(cae_field("dispersesFog")) || is_true(cae_field("dispersedByWind"))) && uses_2014 {
        crate::spells::field::wind_removals(&r.project_events()?, command, &effect)
    } else {
        Vec::new()
    };
    let contact = crate::areas::overlap::initial(state, command, &effect, &cast.npc_affected);
    r.push_ruled(&[rule_ids::CONDITIONS], "SpellAreaCreated", json!({ "effect": effect }), json!([]));
    r.events.extend(contact);
    r.events.extend(wind);
    if is_true(cae_field("dousesFlames")) {
        let incoming = area_probe(spell, center, 0);
        for burning in items(sk_core::game::mechanics(state).get("active_effects")) {
            if !is_true(burning.get("open_flame")) || !crate::areas::shape::areas_overlap(state, &burning, &incoming) {
                continue;
            }
            if uses_2014 && burning["area_lifecycle_version"] == 1 {
                r.events.extend(crate::areas::lifecycle::end_event(state, command, &burning, "doused"));
                continue;
            }
            let mut payload = Map::new();
            payload.insert("effect_id".into(), Value::String(js::string(nn(burning.get("effect_id")).or_else(|| burning.get("id")))));
            put(&mut payload, "spell_id", burning.get("spell_id"));
            payload.insert("reason".into(), json!("doused"));
            r.push_ruled(&[rule_ids::CONDITIONS], "SpellAreaRemoved", Value::Object(payload), json!([]));
        }
    }
    Ok(())
}

/// Огонь выжигает паутину и поджигает масло (17175–17240).
pub(super) fn burn_flammable_areas(r: &mut Resolve<'_>, state: &Value, cast: &Cast, area_center: Option<&Value>) -> Flow {
    let spell = &cast.spell;
    let command = &cast.command;
    let impact = if let Some(center) = area_center {
        Some(area_probe(spell, center, 0))
    } else if let Some(to) = command.get("to").filter(|value| js::truthy(Some(value))) {
        Some(area_probe(spell, to, 5))
    } else {
        cast.affected.first().map(|first| json!({ "center": point_value(crate::tactical_geometry::actor_point(state, &actor_id_of(first))), "radius_feet": 5, "area_shape": "sphere" }))
    };
    let Some(mut impact) = impact else { return Ok(()) };
    if sk_core::game::uses_2014(state) && items(sk_core::game::mechanics(state).get("active_effects")).iter().any(|e| e["spell_id"] == "web") {
        let scene = crate::tactical_geometry::Scene::new(state);
        let mut cells = crate::terrain_marks::cast_cells(&scene, command, spell);
        if cells.is_empty() && !positive(spell.get("radius")) {
            cells.push(sk_geometry::Point::from_value(impact.get("center")));
        }
        let barriers = crate::spells::globe::barriers(&scene, &cast.actor_id, spell);
        cells.retain(|p| !crate::spells::globe::excludes(&scene, &barriers, Some(*p), None));
        impact["cells"] = crate::areas::shape::cells_json(&cells);
    }
    let webs: Vec<Value> = items(sk_core::game::mechanics(state).get("active_effects")).into_iter().filter(|candidate| js::truthy(candidate.get("flammable")) && crate::areas::shape::areas_overlap(state, candidate, &impact)).collect();
    let round = js::safe_int(sk_core::game::combat(state).get("round"), 1);
    for web in webs {
        let web_effect_id = js::string(nn(web.get("effect_id")).or_else(|| web.get("id")));
        if sk_core::game::uses_2014(state) && web["spell_id"] == "web" && web["area_lifecycle_version"] == 1 {
            // Наложение другого заклинания могло уже снять концентрацию с паутины.
            let current = r.project_events()?;
            if !items(sk_core::game::mechanics(&current).get("active_effects")).iter().any(|e| e["effect_id"] == web_effect_id) {
                continue;
            }
            let Some((remaining, fire, released)) = crate::spells::field::burn_web(&current, &web, &impact, command) else { continue };
            if remaining.is_empty() {
                r.events.extend(crate::areas::lifecycle::end_event(state, command, &web, "burned-away"));
            } else {
                // Повторная запись с тем же id заменяет геометрию, сохраняя срок и концентрацию.
                let mut rest = web.clone();
                rest["cells"] = crate::areas::shape::cells_json(&remaining);
                r.push_ruled(&[rule_ids::CONDITIONS], "SpellAreaCreated", json!({"effect":rest,"web_burn_version":1}), json!([]));
                for id in released {
                    r.push_ruled(&[rule_ids::CONDITIONS], "ConditionRemoved",
                        json!({"condition":"restrained","effect_id":web_effect_id,"trigger":"area-exit"}), json!([id]));
                }
            }
            r.push_ruled(&[rule_ids::CONDITIONS], "SpellAreaCreated", json!({"effect":fire}), json!([]));
            continue;
        }
        let mut removed = Map::new();
        removed.insert("effect_id".into(), Value::String(web_effect_id.clone()));
        put(&mut removed, "spell_id", web.get("spell_id"));
        removed.insert("reason".into(), json!("burned-away"));
        r.push_ruled(&[rule_ids::CONDITIONS], "SpellAreaRemoved", Value::Object(removed), json!([]));
        let ignites = web.get("ignites_into").filter(|value| js::truthy(Some(value)));
        if let Some(ignites) = ignites {
            let burning_id = format!("{web_effect_id}:burning");
            let mut effect = spread_value(Some(&web));
            effect.insert("id".into(), Value::String(burning_id.clone()));
            effect.insert("effect_id".into(), Value::String(burning_id));
            effect.insert("spell_id".into(), Value::String(format!("{}:burning", js::string(web.get("spell_id")))));
            effect.shift_remove("flammable");
            effect.shift_remove("ignites_into");
            effect.insert("open_flame".into(), Value::Bool(true));
            effect.insert("trigger_on_enter".into(), Value::Bool(true));
            effect.insert("trigger_on_turn_end".into(), Value::Bool(true));
            effect.insert("save_ability".into(), Value::Null);
            effect.insert("damage".into(), Value::Null);
            effect.insert("damage_amount".into(), Value::from(js::safe_int(ignites.get("damage_amount"), 5)));
            effect.insert("damage_type".into(), Value::String(js::string(Some(nn(ignites.get("damage_type")).unwrap_or(&json!("fire"))))));
            effect.insert("half_on_save".into(), Value::Bool(false));
            effect.insert("expires_round".into(), Value::from(round + js::safe_int(ignites.get("rounds"), 2).max(1)));
            r.push_ruled(&[rule_ids::CONDITIONS], "SpellAreaCreated", json!({ "effect": Value::Object(effect) }), json!([]));
        }
        let flammable = web.get("flammable");
        let burn_expression = if js::truthy(at(flammable, "damage")) {
            Some(template(at(flammable, "damage")))
        } else if ignites.is_some() {
            None
        } else {
            Some("2d4".to_string())
        };
        let mut burn_state = fold(state, &r.events)?;
        let Some(expression) = burn_expression else { continue };
        let caught: Vec<Value> = sk_core::game::list_actors(&burn_state)
            .into_iter()
            .filter(|candidate| sk_core::game::is_living_actor(candidate) && crate::areas::shape::position_in_effect(&burn_state, crate::tactical_geometry::actor_point(&burn_state, &actor_id_of(candidate)), &web, Some(candidate)))
            .cloned()
            .collect();
        let damage_type = Value::String(js::string(Some(nn(at(flammable, "damageType")).unwrap_or(&json!("fire")))));
        for candidate in caught {
            let caught_id = actor_id_of(&candidate);
            let roll = r.spell_roll(Value::String(expression.clone()), &format!("spell_area_burn:{}", template(web.get("spell_id"))))?;
            r.rolls.push(roll.clone());
            r.push_die(roll.clone());
            let payload = r.resolve_damage_payload(&burn_state, &caught_id, roll.get("total").cloned().unwrap_or(Value::Null), &damage_type, None, None)?;
            let mut extra = Map::new();
            put(&mut extra, "spell_id", web.get("spell_id"));
            extra.insert("area_burned".into(), Value::Bool(true));
            let burn_event = event_from(&command_with_rules(command, &[rule_ids::DAMAGE]), "DamageApplied", Some(payload_with(&payload, Value::Object(extra))), Some(&json!([caught_id])));
            r.events.push(burn_event.clone());
            burn_state = apply_game_event(&burn_state, &burn_event)?;
            if hp_after_zero(&payload) {
                r.push_zero_hp(&burn_state, &caught_id, &payload, false);
            }
        }
    }
    Ok(())
}
