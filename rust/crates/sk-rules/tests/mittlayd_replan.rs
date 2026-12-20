use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::geometry::stormberg::{project_ferry_bank, residents};
use sk_rules::replay::replay_events;
use sk_rules::resolve::api::{resolve_commands, ResolvedPlan};

const LOCATION: &str = "astohan-mittlayd";
const WORLD: &str = "/mechanics/positions/hero/world";

fn standing(x: f64, z: f64) -> Value {
    json!({
        "sessionCode":"MILL", "ruleset_id":"dnd_5e_2014",
        "partyMemberIds":["hero"], "activePlayerId":"hero",
        "players":[{"id":"hero","name":"Ада","hp":20,"maxHp":20,"speed":30,"level":3,
            "characterClass":"fighter","x":1,"y":1,"inventory":[]}],
        "scene":{"turn":1,"location_id":LOCATION},
        "mechanics":{"positions":{"hero":{"x":1,"y":1,"world":{"location_id":LOCATION,"x":x,"z":z}}},"combat":{"active":false}}
    })
}

fn walk(state: &Value, x: f64, z: f64) -> Result<ResolvedPlan, sk_rules::pause::Halt> {
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "mittlayd"));
    let context =
        Context::from_json(&json!({"allowedActorIds":["hero"],"serverAuthoritativeCombat":true}));
    resolve_commands(
        &[
            json!({"command_type":"MoveActor","actor_id":"hero","world_walk":{"version":1,"path":[{"x":x,"z":z}]}}),
        ],
        state,
        &mut dice,
        &context,
        false,
        &mut sequence_uuids("mittlayd"),
    )
}

fn projected(state: &Value) -> Value {
    let mut room = state.clone();
    project_ferry_bank(state, &mut room);
    room
}

#[test]
fn every_villager_has_an_unobstructed_approach() {
    let catalog: Value =
        serde_json::from_str(include_str!("../../../../data/open-world-residents.json")).unwrap();
    let mut count = 0;
    for r in catalog["residents"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["location_id"] == LOCATION)
    {
        let id = r["id"].as_str().unwrap();
        let x = r["x"].as_f64().unwrap();
        let z = r["z"].as_f64().unwrap();
        // Проверяем возможность подойти, а не только расстояние из точки самого NPC.
        let reachable = (0..16).any(|ray| {
            let (s, c) = (std::f64::consts::TAU * ray as f64 / 16.).sin_cos();
            let state = standing(x + 1.25 * c, z + 1.25 * s);
            if projected(&state) != state {
                return false;
            }
            let Ok(step) = walk(&state, x + c, z + s) else {
                return false;
            };
            residents::nearby(&step.state, "hero", id).is_ok()
        });
        assert!(reachable, "Нет подхода к {id}");
        assert!(
            residents::nearby(&standing(1064., 755.), "hero", id).is_err(),
            "{id}"
        );
        count += 1;
    }
    assert_eq!(count, 14);
}

#[test]
fn old_street_walls_and_furniture_replay_without_changes_and_allow_the_next_step() {
    // Здесь шли по прежним улицам и комнатам. Восемь новых стен,
    // затем мебель в кузнице, лавке и перед домом старосты.
    let start = standing(1064., 755.);
    let mut old = walk(&start, 1064., 755.25).unwrap().events;
    for (x, z) in [
        (1079.5, 755.),
        (1062., 774.),
        (1040., 722.5),
        (1072., 722.),
        (1094., 747.),
        (1041., 789.),
        (1028., 743.),
        (1040., 775.5),
        (1082.5, 757.5),
        (1044., 772.5),
        (1048.5, 726.5),
        // Перекрытия границ двух предметов, из каждого по отдельности есть выход.
        (1087., 759.75),
        (1066.25, 774.5),
        (1041.5, 726.5),
        (1073.25, 725.25),
        (1096.25, 749.75),
        (1043.75, 789.75),
        (1029.75, 744.25),
        (1042.75, 776.75),
    ] {
        let saved = json!({"location_id":LOCATION,"x":x,"z":z});
        old[0]["payload"]["world"] = saved.clone();
        let state = replay_events(&start, &old).unwrap();
        let view = projected(&state);
        assert_eq!(state.pointer(WORLD), Some(&saved));
        let point = view.pointer(WORLD).unwrap();
        assert_ne!(point, &saved);
        assert_eq!(projected(&view), view);
        let (u, v) = (point["x"].as_f64().unwrap(), point["z"].as_f64().unwrap());
        let next = (0..16)
            .find_map(|ray| {
                let (s, c) = (std::f64::consts::TAU * ray as f64 / 16.).sin_cos();
                walk(&state, u + c * 0.25, v + s * 0.25).ok()
            })
            .unwrap_or_else(|| panic!("Не удалось выйти из {saved}"));
        assert_eq!(next.state, replay_events(&state, &next.events).unwrap());
        assert!(walk(&next.state, x, z).is_err());
    }
}

#[test]
fn open_rooms_streets_and_hidden_or_inactive_positions_stay_put() {
    for (x, z) in [
        (1064., 755.),
        (1044.4, 743.6),
        (1063.7, 734.85),
        (1082., 757.),
        (1041.5, 773.),
    ] {
        let state = standing(x, z);
        assert_eq!(projected(&state), state);
    }
    let mut wall = standing(1079.5, 755.);
    let mut hidden = json!({"mechanics":{"positions":{"hero":{"x":1,"y":1}}}});
    let before = hidden.clone();
    project_ferry_bank(&wall, &mut hidden);
    assert_eq!(hidden, before);
    wall["mechanics"]["positions"]["hero"]["world"]["floor"] = json!(1);
    assert_eq!(projected(&wall), wall);
    let mut fight = standing(1079.5, 755.);
    fight["mechanics"]["combat"]["active"] = json!(true);
    assert_eq!(projected(&fight), fight);
}
