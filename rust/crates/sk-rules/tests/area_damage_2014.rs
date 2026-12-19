//! PHB 2014, главы 9–11. Ожидания заданы по книге независимо от каталога.
//! Первая кость урона даёт на единицу меньше максимума для проверки округления.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct Rolls {
    saves: std::vec::IntoIter<i64>,
    first: bool,
}
impl Rng for Rolls {
    fn randint(&mut self, _: i64, maximum: i64) -> Result<i64, DiceError> {
        if maximum == 20 {
            return Ok(self.saves.next().expect("лишний спасбросок"));
        }
        Ok(maximum - i64::from(std::mem::take(&mut self.first)))
    }
}

fn encounter(id: &str, slot: i64) -> Value {
    let class = if matches!(id, "flame-strike" | "destructive-wave") {
        "cleric"
    } else {
        "wizard"
    };
    let cells: Vec<_> = (0..66 * 5)
        .map(|i| json!({"x":i%66,"y":i/66,"type":"floor","revealed":true}))
        .collect();
    let enemy = |name: &str, x: i64, y: i64| {
        json!({"id":name,"name":name,"x":x,"y":y,"hp":120,"maxHp":120,
        "alive":true,"speed":30,"abilities":{"con":10,"dex":10,"str":10,"wis":10,"int":10,"cha":10}})
    };
    let directed = matches!(
        id,
        "thunderwave" | "burning-hands" | "lightning-bolt" | "cone-of-cold" | "destructive-wave"
    );
    let x = if directed {
        3
    } else if matches!(id, "shatter" | "flame-strike") {
        13
    } else {
        18
    };
    json!({
        "sessionCode":"AREA", "ruleset_id":"dnd_5e_2014",
        "partyMemberIds":["caster"],
        "players":[{"id":"caster","character":"Мира","characterClass":class,"level":12,"x":1,"y":2,
            "creationBenefits":if id=="destructive-wave" {json!({"domain_spells_by_level":{"9":["destructive-wave"]}})} else {json!({})}, "subclass":if class=="cleric" {"Домен бури"} else {""},
            "hp":120,"maxHp":120,"armor":12,"speed":30,"proficiency":4,
            "abilities":{"str":10,"dex":10,"con":12,"int":18,"wis":18,"cha":18},
            "inventory":[{"id":"bag","catalog_id":"srd_5_2_1:component-pouch","quantity":1},
                {"id":"pearl","catalog_id":"srd_5_2_1:material-circle-of-death-500gp","quantity":1}],
            "knownSpellIds":[id],"preparedSpellIds":[id]}],
        "enemies":[enemy("a",x,2),enemy("b",x+1,2),enemy("c",0,2)],
        "scene":{"turn":1,"cells":cells},
        "mechanics":{"resources":{"caster":{(format!("spell_slots_{slot}")):{"current":1,"max":1}}},
            "combat":{"active":true,"round":1,"active_index":0,
                "initiative":[{"actor_id":"caster","total":20},{"actor_id":"a","total":10},{"actor_id":"b","total":8}],
                "action_economy":{"caster":{"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0}}}}
    })
}

fn cast(
    state: &Value,
    slot: i64,
    fields: Value,
    saves: &[i64],
) -> Result<(Value, Vec<Value>), Halt> {
    let initial = normalize_campaign_state(state)?;
    let id = state["players"][0]["knownSpellIds"][0].as_str().unwrap();
    let mut cmd = json!({"command_type":"CastSpell","actor_id":"caster","spell_id":id,"slot_level":slot,
        "command_id":format!("area-{id}"),"server_authoritative":true,"to":{"x":18,"y":2}});
    match id {
        "thunderwave" | "burning-hands" | "lightning-bolt" | "cone-of-cold" => {
            cmd["to"] = json!({"x":2,"y":2})
        }
        "flame-strike" | "shatter" => {
            cmd["to"] = json!({"x":13,"y":2});
        }
        "destructive-wave" => {
            cmd.as_object_mut().unwrap().remove("to");
            cmd["target_ids"] = json!(["a", "b"]);
        }
        _ => (),
    }
    if matches!(id, "flame-strike" | "destructive-wave") {
        cmd["spell_option"] = json!("radiant");
    }
    let cmd = sk_core::js::spread(&cmd, fields);
    let mut dice = ServiceDice::new(DiceService::deterministic(
        Rolls {
            saves: saves.to_vec().into_iter(),
            first: true,
        },
        "area",
    ));
    let ctx =
        Context::from_json(&json!({"serverAuthoritativeCombat":true,"allowedActorIds":["caster"]}));
    let mut uuids = sequence_uuids("area");
    let Outcome::Committed(result) =
        api::resolve_command(&cmd, &initial, &mut dice, &ctx, &mut uuids)?
    else {
        panic!("неожиданное окно {id}")
    };
    let after = replay_events(&initial, &result.events)?;
    let history: Vec<Value> =
        serde_json::from_slice(&serde_json::to_vec(&result.events).unwrap()).unwrap();
    assert_eq!(after, replay_events(&initial, &history)?);
    Ok((after, history))
}

#[test]
fn phb_area_damage_by_slot_and_target() {
    // ID, минимальная ячейка, спасбросок, тип урона, число костей, грани, второй тип и его максимум.
    for (id, level, save, kind, n, sides, bonus_type, bonus) in [
        ("burning-hands", 1, "dex", "fire", 3, 6, "", 0),
        ("thunderwave", 1, "con", "thunder", 2, 8, "", 0),
        ("shatter", 2, "con", "thunder", 3, 8, "", 0),
        ("fireball", 3, "dex", "fire", 8, 6, "", 0),
        ("lightning-bolt", 3, "dex", "lightning", 8, 6, "", 0),
        ("ice-storm", 4, "dex", "bludgeoning", 2, 8, "cold", 24),
        ("cone-of-cold", 5, "con", "cold", 8, 8, "", 0),
        ("flame-strike", 5, "dex", "fire", 4, 6, "radiant", 24),
        ("destructive-wave", 5, "con", "thunder", 5, 6, "radiant", 30),
        ("circle-of-death", 6, "con", "necrotic", 8, 6, "", 0),
    ] {
        for slot in level..=6 {
            let start = encounter(id, slot);
            let extra = if id == "destructive-wave" {
                0
            } else {
                slot - level
            };
            let main = (n + if id == "flame-strike" { 0 } else { extra }) * sides - 1;
            let secondary = bonus + if id == "flame-strike" { extra * 6 } else { 0 };
            let (after, events) = cast(&start, slot, json!({}), &[1, 20])
                .unwrap_or_else(|e| panic!("{id}/{slot}: {e:?}"));
            assert_eq!(
                after["enemies"][0]["hp"],
                120 - main - secondary,
                "{id}/{slot}"
            );
            assert_eq!(
                after["enemies"][1]["hp"],
                120 - main / 2 - secondary / 2,
                "{id}/{slot}"
            );
            assert_eq!(after["enemies"][2]["hp"], 120, "{id}");
            assert_eq!(after["players"][0]["hp"], 120, "{id}");
            let saves: Vec<_> = events
                .iter()
                .filter(|e| e["event_type"] == "SpellSavingThrowResolved")
                .map(|e| {
                    (
                        e["payload"]["ability"].as_str(),
                        e["payload"]["saved"].as_bool(),
                    )
                })
                .collect();
            assert_eq!(
                saves,
                [(Some(save), Some(false)), (Some(save), Some(true))],
                "{id}"
            );
            let kinds: Vec<_> = events
                .iter()
                .filter(|e| e["event_type"] == "DamageApplied" && e["target_ids"][0] == "a")
                .map(|e| e["payload"]["damage_type"].as_str().unwrap())
                .collect();
            assert_eq!(
                kinds,
                if bonus == 0 {
                    vec![kind]
                } else {
                    vec![kind, bonus_type]
                },
                "{id}"
            );
            assert_eq!(
                events
                    .iter()
                    .filter(|e| e["payload"]["purpose"] == format!("spell_damage:{id}"))
                    .count(),
                1
            );
            assert_eq!(
                events
                    .iter()
                    .filter(|e| e["event_type"] == "ResourceSpent")
                    .count(),
                1
            );
            assert_eq!(
                after["mechanics"]["resources"]["caster"][format!("spell_slots_{slot}")]["current"],
                0
            );
            if id == "ice-storm" {
                assert!(events.iter().any(|e| e["event_type"] == "SpellAreaCreated"
                    && e["payload"]["effect"]["difficult_terrain"] == true));
            }
            if id == "destructive-wave" {
                assert!(sk_core::game::condition_ids(&after, "a").contains("prone"));
                assert!(!sk_core::game::condition_ids(&after, "b").contains("prone"));
            }
            if id == "circle-of-death" {
                assert!(after["players"][0]["inventory"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|item| item["id"] == "pearl" && item["quantity"] == 1));
            }
        }
    }
}

#[test]
fn material_direction_distance_and_obstructions_are_checked_before_rolling() {
    for (id, slot, limit) in [
        ("shatter", 2, 12),
        ("fireball", 3, 30),
        ("ice-storm", 4, 60),
        ("flame-strike", 5, 12),
        ("circle-of-death", 6, 30),
    ] {
        let start = encounter(id, slot);
        let err = cast(&start, slot, json!({"to":{"x":limit+2,"y":2}}), &[]).unwrap_err();
        assert_eq!(err.code(), Some("TARGET_OUT_OF_RANGE"), "{id}");
        let mut blocked = start.clone();
        for row in 0..5 {
            blocked["scene"]["cells"][row * 66 + 4]["type"] = json!("wall");
        }
        let err = cast(&blocked, slot, json!({}), &[]).unwrap_err();
        assert_eq!(err.code(), Some("TRAJECTORY_BLOCKED"), "{id}");
    }
    for (id, slot) in [
        ("burning-hands", 1),
        ("thunderwave", 1),
        ("lightning-bolt", 3),
        ("cone-of-cold", 5),
    ] {
        let start = encounter(id, slot);
        let err = cast(&start, slot, json!({"to":{"x":1,"y":2}}), &[]).unwrap_err();
        assert_eq!(err.code(), Some("SPELL_DIRECTION_REQUIRED"), "{id}");
    }
    let mut start = encounter("circle-of-death", 6);
    start["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .pop();
    assert_eq!(
        cast(&start, 6, json!({}), &[]).unwrap_err().code(),
        Some("SPELL_MATERIAL_COMPONENT_REQUIRED")
    );
}

#[test]
fn shatter_uses_body_material_not_creature_type() {
    let mut start = encounter("shatter", 2);
    for enemy in start["enemies"].as_array_mut().unwrap() {
        enemy["creature_type"] = json!("construct");
    }
    start["enemies"][0]["body_material"] = json!("stone");
    start["enemies"][1]["body_material"] = json!("flesh");
    let (after, _) = cast(&start, 2, json!({}), &[20, 1, 20]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 97);
    assert_eq!(after["enemies"][1]["hp"], 109);
}

#[test]
fn cover_is_relative_to_the_effect_origin_and_fireball_spreads_around_corners() {
    // КС 16. Укрытие между героем и взрывом не защищает существо в центре.
    let mut ice = encounter("ice-storm", 4);
    ice["scene"]["cells"][2 * 66 + 10]["feature"] = json!("pillar");
    let (after, _) = cast(&ice, 4, json!({}), &[14, 20]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 81);
    // Колонна между центром и целью даёт +5. Огонь огибает её.
    for (id, slot, hp) in [("ice-storm", 4, 101), ("fireball", 3, 73)] {
        let mut start = encounter(id, slot);
        start["enemies"][0]["x"] = json!(20);
        start["enemies"][1]["y"] = json!(1);
        start["scene"]["cells"][2 * 66 + 19]["feature"] = json!("pillar");
        let (after, _) = cast(&start, slot, json!({}), &[12, 20]).unwrap();
        assert_eq!(after["enemies"][0]["hp"], hp, "{id}");
    }
}

#[test]
fn forced_motion_stops_at_walls_and_success_prevents_it() {
    for (wall, x) in [(false, 5), (true, 4)] {
        let mut start = encounter("thunderwave", 1);
        start["enemies"][1]["y"] = json!(3);
        if wall {
            start["scene"]["cells"][2 * 66 + 5]["type"] = json!("wall");
        }
        let (after, _) = cast(&start, 1, json!({}), &[1, 20]).unwrap();
        assert_eq!(after["enemies"][0]["x"], x);
        assert_eq!(after["enemies"][1]["x"], 4);
        assert_eq!(after["enemies"][1]["y"], 3);
    }
}

#[test]
fn separate_defenses_follow_the_selected_damage_type() {
    for (id, slot, option, first, second, remaining) in [
        ("flame-strike", 6, "radiant", "fire", "radiant", 30),
        ("flame-strike", 6, "fire", "fire", "radiant", 24),
        ("destructive-wave", 5, "necrotic", "thunder", "necrotic", 30),
        ("destructive-wave", 5, "radiant", "thunder", "radiant", 30),
        ("ice-storm", 6, "", "bludgeoning", "cold", 24),
    ] {
        let mut start = encounter(id, slot);
        start["enemies"][0]["damage_immunities"] = json!([first]);
        start["enemies"][1]["damage_immunities"] = json!([first]);
        start["enemies"][1]["damage_resistances"] = json!([second]);
        let (after, _) = cast(&start, slot, json!({"spell_option":option}), &[1, 20]).unwrap();
        assert_eq!(after["enemies"][0]["hp"], 120 - remaining, "{id}/{option}");
        assert_eq!(
            after["enemies"][1]["hp"],
            120 - remaining / 4,
            "{id}/{option}"
        );
    }
}

#[test]
fn line_extends_past_aim_but_not_through_walls_or_beyond_100_feet() {
    for (wall, hp) in [(false, 73), (true, 120)] {
        let mut start = encounter("lightning-bolt", 3);
        start["enemies"][0]["x"] = json!(21);
        start["enemies"][1]["x"] = json!(22);
        start["enemies"][2]["x"] = json!(5);
        start["enemies"][2]["y"] = json!(3);
        if wall {
            start["scene"]["cells"][2 * 66 + 10]["type"] = json!("wall");
        }
        let (after, _) = cast(&start, 3, json!({}), &[1]).unwrap();
        assert_eq!(after["enemies"][0]["hp"], hp);
        assert_eq!(after["enemies"][1]["hp"], 120);
        assert_eq!(after["enemies"][2]["hp"], 120);
    }
}

#[test]
fn circle_of_death_hits_allies_respects_the_grid_edge_and_cannot_cross_a_wall() {
    // Северо-западная вершина клетки (31, 2) в 150 футах от героя.
    // 42-я клетка попадает в круг, 43-я только касается его границы.
    let mut start = encounter("circle-of-death", 6);
    start["enemies"][0]["x"] = json!(42);
    start["enemies"][1]["x"] = json!(43);
    start["enemies"][2]["x"] = json!(32);
    start["enemies"][2]["damage_immunities"] = json!(["necrotic"]);
    let mut ally = start["players"][0].clone();
    ally["id"] = json!("ally");
    ally["x"] = json!(30);
    start["players"].as_array_mut().unwrap().push(ally);
    start["partyMemberIds"] = json!(["caster", "ally"]);
    for wall in [false, true] {
        if wall {
            for row in 0..5 {
                start["scene"]["cells"][row * 66 + 36]["type"] = json!("wall");
            }
        }
        let (after, events) = cast(&start, 6, json!({"to":{"x":31,"y":2}}), &[1, 1, 1]).unwrap();
        assert_eq!(after["players"][1]["hp"], 73);
        assert_eq!(after["enemies"][0]["hp"], if wall { 120 } else { 73 });
        assert_eq!(after["enemies"][1]["hp"], 120);
        assert_eq!(after["enemies"][2]["hp"], 120);
        assert!(events.iter().any(|e| e["event_type"] == "SpellCast"
            && e["payload"]["radius_feet"] == 60
            && e["payload"]["area_geometry_version"] == "circle-grid-v2"));
    }
}

#[test]
fn destructive_wave_requires_distinct_targets_in_range_and_respects_prone_immunity() {
    let mut start = encounter("destructive-wave", 5);
    start["enemies"][0]["x"] = json!(7);
    start["enemies"][0]["condition_immunities"] = json!(["prone"]);
    start["enemies"][1]["x"] = json!(8);
    for (ids, code) in [
        (json!(["a", "a"]), "INVALID_SPELL_TARGETS"),
        (json!(["b"]), "INVALID_SPELL_TARGET"),
    ] {
        let err = cast(&start, 5, json!({"target_ids":ids}), &[]).unwrap_err();
        assert_eq!(err.code(), Some(code));
    }
    let (after, _) = cast(&start, 5, json!({"target_ids":["a"]}), &[1]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 61);
    assert!(!sk_core::game::condition_ids(&after, "a").contains("prone"));
}

#[test]
fn civilian_saves_use_the_same_origin_and_material_as_combatants() {
    for (id, slot, x, saves, saved) in [
        ("ice-storm", 4, 20, [12, 1], true),
        ("shatter", 2, 13, [20, 1], false),
    ] {
        let mut start = encounter(id, slot);
        start["enemies"] = json!([]);
        start["scene"]["location_id"] = json!("hall");
        start["scene"]["cells"][2 * 66 + 19]["feature"] = json!("pillar");
        start["social"] = json!({"npcs":[{"id":"visitor","name":"Гость","location_id":"hall",
            "visibility":"party","available":true,"tags":["inorganic"],"abilities":{"dex":10,"con":10}}]});
        start["npc_world"] =
            json!({"placements":[{"npc_id":"visitor","location_id":"hall","x":x,"y":2}]});
        let (_, events) = cast(&start, slot, json!({}), &saves).unwrap();
        let event = events
            .iter()
            .find(|e| e["event_type"] == "NpcSavingThrowResolved")
            .expect("спасбросок гостя");
        assert_eq!(event["payload"]["saved"], saved, "{id} {event}");
    }
}
