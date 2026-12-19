//! Поля D&D 2014. Числа заданы по книгам, а не прочитаны из профилей.
//! Команды проходят обычную проверку и повтор журнала после сериализации.
use serde_json::{json, Value};
use sk_core::game;
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct Fixed(i64);
impl Rng for Fixed {
    fn randint(&mut self, _: i64, max: i64) -> Result<i64, DiceError> {
        Ok(if max == 20 { self.0 } else { max })
    }
}

fn zone(id: &str, x: i64) -> Value {
    let class = match id {
        "silence" | "blade-barrier" | "daylight" | "insect-plague" => "cleric",
        "spike-growth" | "entangle" | "faerie-fire" | "wall-of-thorns" => "druid",
        "hunger-of-hadar" => "warlock",
        _ => "wizard",
    };
    let cells: Vec<_> = (0..35 * 9)
        .map(|i| json!({"x":i%35,"y":i/35,"type":"floor","revealed":true}))
        .collect();
    let mut resources = json!({"pact_slots":{"current":2,"max":2}});
    for slot in 1..=6 {
        resources[format!("spell_slots_{slot}")] = json!({"current":2,"max":2});
    }
    let economy = json!({"action":true,"bonus_action":true,"reaction":false,"movement":true,"movement_spent":0});
    json!({
        "sessionCode":"ZONES","ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0",
        "enabled_house_rules":["skazanie:2014-preview-legacy-catalogs-v1"],
        "partyMemberIds":["caster","runner"],"activePlayerId":"caster",
        "players":[{"id":"caster","character":"Лина","characterClass":class,"level":if class=="warlock"{5}else{12},"x":1,"y":4,
            "hp":180,"maxHp":180,"armor":12,"speed":30,"proficiency":4,
            "abilities":{"str":10,"dex":10,"con":10,"int":18,"wis":18,"cha":18},
            "inventory":[{"id":"bag","catalog_id":"srd_5_2_1:component-pouch","quantity":1}],
            "knownSpellIds":[id],"preparedSpellIds":[id]},
            {"id":"runner","character":"Бор","characterClass":"fighter","level":1,"x":x,"y":4,"hp":180,"maxHp":180,
            "armor":14,"speed":60,"abilities":{"str":10,"dex":10,"con":10,"int":10,"wis":10,"cha":10},"inventory":[]}],
        "enemies":[{"id":"foe","name":"Враг","x":34,"y":8,"hp":100,"maxHp":100,"alive":true,"speed":30}],
        "scene":{"turn":1,"cells":cells,"location_id":"hall"},
        "mechanics":{"resources":{"caster":resources},"conditions":{},"concentration":{},
           "combat":{"active":true,"round":1,"active_index":0,"initiative":[{"actor_id":"caster","total":20},{"actor_id":"runner","total":10},{"actor_id":"foe","total":2}],
           "action_economy":{"caster":economy,"runner":economy,"foe":economy}}}
    })
}
fn cast(id: &str, slot: i64) -> Value {
    let mut cmd = json!({"command_type":"CastSpell","actor_id":"caster","command_id":format!("cast-{id}"),"spell_id":id,"to":{"x":12,"y":4},"server_authoritative":true});
    if slot > 0 {
        cmd["slot_level"] = json!(slot);
    }
    cmd
}
fn end(who: &str) -> Value {
    json!({"command_type":"EndTurn","command_id":format!("end-{who}"),"actor_id":who,"server_authoritative":true})
}
fn walk(x: i64) -> Value {
    json!({"command_type":"MoveActor","command_id":format!("move-{x}"),"actor_id":"runner","server_authoritative":true,"to":{"x":x,"y":4}})
}
fn stop() -> Value {
    json!({"command_type":"EndConcentration","actor_id":"caster","command_id":"stop","server_authoritative":true})
}
fn step(state: &Value, command: Value, face: i64) -> Result<(Value, Vec<Value>), Halt> {
    let initial = normalize_campaign_state(state)?;
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(face), "zone"));
    let ctx = Context::from_json(&json!({"serverAuthoritativeCombat":true,"isAdmin":true}));
    let mut ids = sequence_uuids(command["command_id"].as_str().unwrap());
    let Outcome::Committed(result) =
        api::resolve_command(&command, &initial, &mut dice, &ctx, &mut ids)?
    else {
        panic!("неожиданное окно {command}")
    };
    let after = replay_events(&initial, &result.events)?;
    let history: Vec<Value> =
        serde_json::from_slice(&serde_json::to_vec(&result.events).unwrap()).unwrap();
    assert_eq!(after, replay_events(&initial, &history)?);
    Ok((after, history))
}
fn run(state: &Value, cmd: Value, face: i64) -> (Value, Vec<Value>) {
    step(state, cmd.clone(), face).unwrap_or_else(|e| panic!("{cmd}: {e:?}"))
}
fn hp(state: &Value) -> i64 {
    state["players"][1]["hp"].as_i64().unwrap()
}
fn areas(state: &Value) -> &[Value] {
    state["mechanics"]["active_effects"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
}
fn condition(state: &Value, name: &str) -> bool {
    game::has_condition(state, "runner", name)
}
fn count(events: &[Value], kind: &str) -> usize {
    events.iter().filter(|e| e["event_type"] == kind).count()
}

#[test]
fn areas_obey_their_own_trigger_and_duration_not_one_default_tick() {
    // Уровень ячейки, срок в секундах, урон при создании / в начале / в конце хода.
    for (id, slot, seconds, initial, start, finish) in [
        ("cloud-of-daggers", 2, 60, 0, 16, 0),
        ("cloud-of-daggers", 6, 60, 0, 48, 0),
        ("silence", 2, 600, 0, 0, 0),
        ("spike-growth", 2, 600, 0, 0, 0),
        ("wall-of-sand", 3, 600, 0, 0, 0),
        ("darkness", 2, 600, 0, 0, 0),
        ("daylight", 3, 3600, 0, 0, 0),
        ("fog-cloud", 1, 3600, 0, 0, 0),
        ("grease", 1, 60, 0, 0, 0),
        ("entangle", 1, 60, 0, 0, 0),
        ("web", 2, 3600, 0, 0, 0),
        ("sleet-storm", 3, 60, 0, 0, 0),
        ("stinking-cloud", 3, 60, 0, 0, 0),
        ("create-bonfire", 0, 60, 24, 0, 24),
        ("hunger-of-hadar", 3, 60, 0, 12, 12),
        ("evard-s-black-tentacles", 4, 60, 0, 18, 0),
        ("insect-plague", 5, 600, 40, 0, 40),
        ("insect-plague", 6, 600, 50, 0, 50),
        ("blade-barrier", 6, 600, 0, 60, 0),
        ("wall-of-thorns", 6, 600, 56, 0, 56),
        ("cloudkill", 5, 600, 0, 40, 0),
        ("cloudkill", 6, 600, 0, 48, 0),
        ("sickening-radiance", 4, 600, 0, 40, 0),
    ] {
        let state = zone(id, 12);
        let (after, events) = run(&state, cast(id, slot), 1);
        assert_eq!(areas(&after).len(), 1, "{id}");
        let effect = &areas(&after)[0];
        assert_eq!(effect["expires_at_seconds"], seconds, "{id}");
        assert_eq!(
            effect["concentration"],
            !matches!(id, "daylight" | "grease"),
            "{id}"
        );
        assert_eq!(hp(&after), 180 - initial, "{id} при появлении");
        assert_eq!(
            count(&events, "ResourceSpent"),
            usize::from(slot != 0),
            "{id}"
        );
        let (entered, _) = run(&after, end("caster"), 1);
        assert_eq!(hp(&entered), 180 - initial - start, "{id} начало");
        let (ended, _) = run(&entered, end("runner"), 1);
        assert_eq!(hp(&ended), 180 - initial - start - finish, "{id} конец");
        if !matches!(id, "daylight" | "grease") {
            let (stopped, _) = run(&after, stop(), 1);
            assert!(areas(&stopped).is_empty(), "{id}");
            assert!(stopped["mechanics"]["concentration"]["caster"].is_null());
        }
    }
}

#[test]
fn daggers_on_exit_reentry_and_next_turn_never_tick_twice() {
    let id = "cloud-of-daggers";
    let (active, _) = run(&zone(id, 11), cast(id, 3), 1);
    let (own, _) = run(&active, end("caster"), 1);
    let (inside, events) = run(&own, walk(12), 1);
    assert_eq!(count(&events, "SpellAreaTriggered"), 1);
    assert_eq!(hp(&inside), 156);
    let (outside, _) = run(&inside, walk(13), 1);
    let (again, repeat) = run(&outside, walk(12), 1);
    assert_eq!(count(&repeat, "DamageApplied"), 0);
    assert_eq!(hp(&again), 156);
    let (other, _) = run(&again, end("runner"), 1);
    let (caster, _) = run(&other, end("foe"), 1);
    let (next, _) = run(&caster, end("caster"), 1);
    assert_eq!(hp(&next), 132);
}

#[test]
fn overlapping_copies_choose_the_stronger_but_other_spells_still_apply() {
    let id = "cloud-of-daggers";
    let (mut active, _) = run(&zone(id, 12), cast(id, 2), 1);
    let (strong, _) = run(&zone(id, 12), cast(id, 5), 1);
    let (gas, _) = run(&zone("cloudkill", 12), cast("cloudkill", 5), 1);
    for (key, source) in [("strong", &strong), ("gas", &gas)] {
        let mut area = areas(source)[0].clone();
        area["source_actor"] = json!("foe");
        area["id"] = json!(key);
        area["effect_id"] = json!(key);
        active["mechanics"]["active_effects"]
            .as_array_mut()
            .unwrap()
            .push(area);
    }
    let (next, events) = run(&active, end("caster"), 1);
    assert_eq!(count(&events, "DamageApplied"), 2);
    assert_eq!(hp(&next), 100);
}

#[test]
fn grease_and_entangle_and_faerie_fire_affect_civilians_immediately() {
    for (id, condition) in [
        ("grease", "prone"),
        ("entangle", "restrained"),
        ("faerie-fire", "faerie-fire"),
    ] {
        let mut state = zone(id, 12);
        state["social"] = json!({"npcs":[{"id":"guest","name":"Гость","location_id":"hall","visibility":"party","available":true}]});
        state["npc_world"] =
            json!({"placements":[{"npc_id":"guest","location_id":"hall","x":12,"y":5}]});
        for face in [1, 20] {
            let (after, events) = run(&state, cast(id, 1), face);
            assert_eq!(count(&events, "NpcSavingThrowResolved"), 1, "{id}");
            for target in ["runner", "guest"] {
                assert_eq!(
                    game::has_condition(&after, target, condition),
                    face == 1,
                    "{id}/{target}"
                );
            }
            if id != "grease" {
                let (stopped, _) = run(&after, stop(), 1);
                assert!(!game::has_condition(&stopped, "guest", condition));
            }
        }
    }
}

#[test]
fn ground_effects_distinguish_appearance_entry_and_turn_end() {
    for (id, held) in [("grease", "prone"), ("entangle", "restrained")] {
        let (cast_state, _) = run(&zone(id, 10), cast(id, 1), 1);
        let (own, _) = run(&cast_state, end("caster"), 1);
        let (inside, events) = run(&own, walk(12), 1);
        assert_eq!(condition(&inside, held), id == "grease");
        assert_eq!(
            count(&events, "SpellSavingThrowResolved"),
            usize::from(id == "grease")
        );
        let (_, events) = run(&inside, end("runner"), 1);
        assert_eq!(
            count(&events, "SpellSavingThrowResolved"),
            usize::from(id == "grease")
        );
    }
}

#[test]
fn tentacles_allow_both_checks_and_do_not_trade_immunity_for_damage() {
    let id = "evard-s-black-tentacles";
    let (placed, _) = run(&zone(id, 12), cast(id, 4), 1);
    let (held, _) = run(&placed, end("caster"), 1);
    assert!(condition(&held, "restrained"));
    assert_eq!(hp(&held), 162);
    for (action, ability) in [("break-free", "str"), ("escape-tentacles-dex", "dex")] {
        for face in [1, 20] {
            let (after, events) = run(
                &held,
                json!({"command_type":"UseCombatAction","command_id":"escape","actor_id":"runner","action_id":action,"target_id":"runner","server_authoritative":true}),
                face,
            );
            assert!(events
                .iter()
                .any(|e| e["event_type"] == "AbilityCheckResolved"
                    && e["payload"]["ability"] == ability
                    && e["payload"]["difficulty"] == 16));
            assert_eq!(condition(&after, "restrained"), face == 1);
            assert_eq!(
                after["mechanics"]["combat"]["action_economy"]["runner"]["action"],
                false
            );
            assert_eq!(areas(&after).len(), 1);
        }
    }
    let (enemy, _) = run(&held, end("runner"), 1);
    let (caster, _) = run(&enemy, end("foe"), 1);
    let (again, events) = run(&caster, end("caster"), 20);
    assert_eq!(count(&events, "SpellSavingThrowResolved"), 0);
    assert_eq!(hp(&again), 144);
    let mut immune = placed;
    immune["players"][1]["condition_immunities"] = json!(["restrained"]);
    let (next, _) = run(&immune, end("caster"), 1);
    assert!(!condition(&next, "restrained"));
    assert_eq!(hp(&next), 162);
}

#[test]
fn full_coverage_and_partial_coverage_have_distinct_effects() {
    for (id, slot, held) in [
        ("silence", 2, "deafened"),
        ("hunger-of-hadar", 3, "blinded"),
    ] {
        for (x, expected) in [(12, true), (15, false), (16, false)] {
            let mut state = zone(id, x);
            state["players"][1]["size"] = json!("large");
            state["players"][1]["footprint"] = json!({"version":1,"size":2});
            let (after, _) = run(&state, cast(id, slot), 1);
            assert_eq!(condition(&after, held), expected, "{id} {x}");
            if id == "silence" {
                let (hurt, _) = run(
                    &after,
                    json!({"command_type":"ApplyDamage","command_id":"sound","actor_id":"caster","target_id":"runner","target_ids":["runner"],"amount":10,"damage_type":"thunder"}),
                    1,
                );
                assert_eq!(hp(&hurt), if expected { 180 } else { 170 }, "{x}");
            }
            let (clear, _) = run(&after, stop(), 1);
            assert!(!condition(&clear, held));
        }
    }
}

#[test]
fn sand_disables_sight_only_during_contact_and_costs_three_times_normal() {
    let id = "wall-of-sand";
    let (active, _) = run(&zone(id, 11), cast(id, 3), 1);
    let (own, _) = run(&active, end("caster"), 1);
    assert!(!condition(&own, "blinded"));
    let (inside, events) = run(&own, walk(12), 1);
    assert!(condition(&inside, "blinded"));
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "ActorMoved" && e["payload"]["movement_cost"] == 15));
    let (outside, _) = run(&inside, walk(11), 1);
    assert!(!condition(&outside, "blinded"));
    assert_eq!(areas(&outside).len(), 1);
    assert!(sk_rules::spells::field::obscured_between(
        &outside, "caster", "foe"
    ));
}

#[test]
fn stinking_cloud_requires_breath_and_full_coverage_but_cloudkill_does_not() {
    let id = "stinking-cloud";
    for (x, breathless, immune, spent) in [
        (12, false, false, true),
        (15, false, false, false),
        (12, true, false, false),
        (12, false, true, false),
    ] {
        let mut state = zone(id, x);
        state["players"][1]["size"] = json!("large");
        state["players"][1]["footprint"] = json!({"version":1,"size":2});
        state["players"][1]["breathless"] = json!(breathless);
        if immune {
            state["players"][1]["damage_immunities"] = json!(["poison"]);
        }
        let (after, _) = run(&state, cast(id, 3), 1);
        let (own, _) = run(&after, end("caster"), 1);
        let economy = &own["mechanics"]["combat"]["action_economy"]["runner"];
        assert_eq!(economy["action"], !spent);
        assert_eq!(economy["bonus_action"], true);
        assert!(!condition(&own, "incapacitated"));
    }
    let mut state = zone("cloudkill", 12);
    state["players"][1]["breathless"] = json!(true);
    let (cast_state, _) = run(&state, cast("cloudkill", 5), 1);
    let (own, _) = run(&cast_state, end("caster"), 1);
    assert_eq!(hp(&own), 140);
    let (foe, _) = run(&own, end("runner"), 1);
    let (next, events) = run(&foe, end("foe"), 1);
    assert_eq!(areas(&next).len(), 1);
    assert_eq!(areas(&next)[0]["center"], json!({"x":14,"y":4}));
    assert_eq!(areas(&next)[0]["grid_origin"], areas(&next)[0]["center"]);
    assert_eq!(
        areas(&next)[0]["effect_id"],
        areas(&cast_state)[0]["effect_id"]
    );
    assert_eq!(count(&events, "DamageApplied"), 0);
}

#[test]
fn forced_path_triggers_daggers_even_when_both_endpoints_are_outside() {
    let id = "cloud-of-daggers";
    let (after, _) = run(&zone(id, 11), cast(id, 2), 1);
    let mut state = zone("thunderwave", 11);
    state["players"][0]["x"] = json!(10);
    state["mechanics"]["active_effects"] = after["mechanics"]["active_effects"].clone();
    state["mechanics"]["active_effects"][0]["source_actor"] = json!("foe");
    let (pushed, events) = run(&state, cast("thunderwave", 1), 1);
    assert_eq!(pushed["players"][1]["x"], 13);
    assert_eq!(hp(&pushed), 148);
    assert_eq!(
        events
            .iter()
            .filter(|e| e["event_type"] == "DamageApplied"
                && e["payload"]["trigger"] == "forced-entry"
                && e["payload"]["spell_id"] == id)
            .count(),
        1
    );
}

#[test]
fn rejected_points_do_not_consume_a_slot_and_time_keeps_old_prone() {
    for (id, slot) in [
        ("grease", 1),
        ("entangle", 1),
        ("cloud-of-daggers", 2),
        ("evard-s-black-tentacles", 4),
    ] {
        let mut state = zone(id, 12);
        let mut invalid = cast(id, slot);
        invalid["to"] = json!({"x":30,"y":4});
        assert_eq!(
            step(&state, invalid, 1).unwrap_err().code(),
            Some("TARGET_OUT_OF_RANGE")
        );
        state["mechanics"]["combat"]["active"] = json!(false);
        let (after, _) = run(&state, cast(id, slot), 1);
        let advance = |amount| json!({"command_type":"AdvanceTime","actor_id":"caster","command_id":format!("time-{amount}"),"amount":amount,"unit":"second"});
        let (before, _) = run(&after, advance(59), 1);
        assert_eq!(areas(&before).len(), 1);
        let (ended, _) = run(&before, advance(1), 1);
        assert!(areas(&ended).is_empty());
        assert!(!condition(&ended, "restrained"));
        assert_eq!(condition(&ended, "prone"), id == "grease");
        assert!(ended["mechanics"]["concentration"]["caster"].is_null());
    }
}

#[test]
fn overlapping_fire_and_sleet_end_only_the_doused_source() {
    let (flames, _) = run(&zone("create-bonfire", 10), cast("create-bonfire", 0), 1);
    let mut state = zone("sleet-storm", 12);
    state["mechanics"]["active_effects"] = flames["mechanics"]["active_effects"].clone();
    state["mechanics"]["active_effects"][0]["source_actor"] = json!("foe");
    state["mechanics"]["concentration"]["foe"] =
        flames["mechanics"]["concentration"]["caster"].clone();
    let (after, events) = run(&state, cast("sleet-storm", 3), 1);
    assert_eq!(areas(&after).len(), 1);
    assert!(after["mechanics"]["concentration"]["foe"].is_null());
    assert_eq!(
        after["mechanics"]["concentration"]["caster"]["effect_id"],
        areas(&after)[0]["effect_id"]
    );
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "ConcentrationEnded" && e["payload"]["reason"] == "doused"));
}

#[test]
fn second_member_of_group_starts_in_daggers_and_can_enter_web_on_own_phase() {
    let id = "cloud-of-daggers";
    let (mut active, _) = run(&zone(id, 12), cast(id, 2), 1);
    active["mechanics"]["combat"]["group_initiative"] = json!(true);
    let (other, _) = run(&active, end("caster"), 1);
    let (enemy, _) = run(&other, end("runner"), 1);
    let (next, events) = run(&enemy, end("foe"), 1);
    assert_eq!(hp(&next), 164);
    assert_eq!(count(&events, "DamageApplied"), 1);
    let (mut web, _) = run(&zone("web", 10), cast("web", 2), 1);
    web["mechanics"]["combat"]["group_initiative"] = json!(true);
    let (pending, _) = run(&web, end("caster"), 1);
    let (caught, _) = run(&pending, walk(11), 1);
    assert!(condition(&caught, "restrained"));
}

#[test]
fn ending_radiance_restores_only_exhaustion_that_predates_the_light() {
    let id = "sickening-radiance";
    let mut state = zone(id, 12);
    state["mechanics"]["conditions"]["runner"] = json!([{"id":"exhaustion:2","duration":"until-removed","source_actor":"runner","spell_id":"prior-effect"}]);
    let (active, _) = run(&state, cast(id, 4), 1);
    let (exposed, _) = run(&active, end("caster"), 1);
    assert_eq!(
        sk_rules::conditions::exhaustion_level_of(&exposed, "runner"),
        3
    );
    let (foe, _) = run(&exposed, end("runner"), 1);
    let (caster, _) = run(&foe, end("foe"), 1);
    let (twice, _) = run(&caster, end("caster"), 1);
    assert_eq!(
        sk_rules::conditions::exhaustion_level_of(&twice, "runner"),
        4
    );
    let (clear, _) = run(&twice, stop(), 1);
    assert_eq!(
        sk_rules::conditions::exhaustion_level_of(&clear, "runner"),
        2
    );
    assert!(game::conditions(&clear, "runner")
        .iter()
        .any(|entry| entry["id"] == "exhaustion:2" && entry["spell_id"] == "prior-effect"));
}

#[test]
fn circular_walls_leave_center_open_and_use_same_cells_after_replay() {
    for (id, slot, damage) in [("wall-of-thorns", 6, 56), ("wall-of-fire", 4, 40)] {
        for precise in [false, true] {
            let mut cmd = cast(id, slot);
            cmd["spell_option"] = json!("ring");
            if precise {
                cmd["combat_point"] = json!({"x":12.0*1.524,"z":4.0*1.524});
            }
            let (inside, _) = run(&zone(id, 12), cmd.clone(), 1);
            assert_eq!(hp(&inside), 180, "{id}");
            let (edge, _) = run(&zone(id, 13), cmd.clone(), 1);
            assert_eq!(hp(&edge), 180 - damage, "{id}");
            let field = &areas(&edge)[0];
            assert_eq!(field["barrier"]["radiusFeet"], 10);
            assert_eq!(field["cells"].as_array().unwrap().len(), 8);
            assert!(sk_rules::spells::field::obscured_between(&inside, "caster", "runner"));
            let mut blocked = zone(id, 13);
            blocked["scene"]["cells"][4*35+13]["type"] = json!("wall");
            assert!(step(&blocked, cmd, 1).is_err());
        }
    }
}

#[test]
fn blade_barrier_provides_three_quarters_cover_only_across_its_edge() {
    use sk_geometry::Point;
    use sk_rules::tactical_geometry::cover_between;
    for ring in [false, true] {
        let mut initial = zone("blade-barrier", 13);
        initial["scene"]["cells"] = Value::Array((0..35*15)
            .map(|i| json!({"x":i%35,"y":i/35,"type":"floor","revealed":true})).collect());
        initial["players"][0]["y"] = json!(7);
        initial["players"][1]["y"] = json!(7);
        let mut cmd = cast("blade-barrier", 6);
        cmd["to"]["y"] = json!(7);
        if ring {
            cmd["spell_option"] = json!("ring");
        }
        let (after, _) = run(&initial, cmd, 1);
        assert_eq!(hp(&after), 180);
        let cover = |x| cover_between(&after, "caster", "runner", Some(Point::new(1.,7.)), Some(Point::new(x,7.)));
        assert_eq!(cover(13.)["armorClassBonus"], 5);
        assert_eq!(cover(5.)["armorClassBonus"], 0);
        if ring {
            assert_eq!(areas(&after)[0]["barrier"]["radiusFeet"], 30);
        }
    }
}

#[test]
fn wall_of_light_blocks_sight_without_blocking_a_physical_ray() {
    let (after, _) = run(&zone("wall-of-light", 14), cast("wall-of-light", 5), 1);
    assert!(sk_rules::spells::field::obscured_between(&after, "caster", "runner"));
    assert!(sk_rules::tactical_geometry::has_clear_trajectory(&after,
        sk_geometry::Point::new(1.,4.), sk_geometry::Point::new(14.,4.)));
}

#[test]
fn web_ignites_only_on_crossing_wall_and_burns_at_turn_start() {
    let (web, _) = run(&zone("web", 12), cast("web", 2), 1);
    let mut before = zone("wall-of-fire", 12);
    let mut area = areas(&web)[0].clone();
    area["source_actor"] = json!("foe");
    before["mechanics"]["active_effects"] = json!([area]);
    before["mechanics"]["concentration"]["foe"] = json!({"effect_id": area["effect_id"]});
    before["mechanics"]["conditions"]["runner"] = json!([{"id":"restrained","effect_id":area["effect_id"],"source_actor":"foe"}]);
    let (burning, _) = run(&before, cast("wall-of-fire", 4), 1);
    assert_eq!(hp(&burning), 140);
    let rest = areas(&burning).iter().find(|e| e["spell_id"] == "web").unwrap();
    let fire = areas(&burning).iter().find(|e| e["spell_id"] == "web:burning").unwrap();
    assert_eq!(rest["cells"].as_array().unwrap().len(), 12);
    assert_eq!(fire["cells"].as_array().unwrap().len(), 4);
    assert!(fire["cells"].as_array().unwrap().iter().all(|cell| cell["x"] == 12));
    assert!(!condition(&burning, "restrained"));
    assert_eq!(burning["mechanics"]["concentration"]["foe"]["effect_id"], area["effect_id"]);
    let (next, _) = run(&burning, end("caster"), 1);
    assert_eq!(hp(&next), 132);
    let (foe, _) = run(&next, end("runner"), 1);
    let (again, _) = run(&foe, end("foe"), 1);
    assert!(!areas(&again).iter().any(|e| e["spell_id"] == "web:burning"));
}

#[test]
fn replacing_own_web_with_fire_wall_does_not_restore_dropped_concentration() {
    let (mut before, _) = run(&zone("web", 12), cast("web", 2), 1);
    let initial = zone("wall-of-fire", 12);
    before["players"][0] = initial["players"][0].clone();
    before["mechanics"]["combat"] = initial["mechanics"]["combat"].clone();
    let (after, _) = run(&before, cast("wall-of-fire", 4), 1);
    assert!(areas(&after).iter().all(|effect| effect["spell_id"] == "wall-of-fire"));
}
