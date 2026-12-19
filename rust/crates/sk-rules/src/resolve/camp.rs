//! Общий привал. Реплика принадлежит только тому, кто её отправил.
use super::Resolve;
use crate::core::{event_from, same_campaign_party};
use crate::pause::{rule, Flow, Step};
use serde_json::{json, Value};
use sk_core::game;

fn minutes(state: &Value) -> u64 {
    state["mechanics"]["world_time"]["elapsed_minutes"]
        .as_u64()
        .unwrap_or(0)
}

fn nearby(state: &Value, host: &str, hero: &str) -> bool {
    if host == hero {
        return true;
    }
    let places = &state["mechanics"]["positions"];
    let point = &places[host]["world"];
    if let (Some(x), Some(z)) = (point["x"].as_f64(), point["z"].as_f64()) {
        return crate::geometry::stormberg::sees_world_ping(
            state,
            hero,
            x,
            z,
            point["floor"].as_u64().unwrap_or(0) as u8,
        );
    }
    let cell = |id: &str| Some((places[id]["x"].as_i64()?, places[id]["y"].as_i64()?));
    match (cell(host), cell(hero)) {
        (Some((x, y)), Some((a, b))) => x.abs_diff(a).max(y.abs_diff(b)) <= 6,
        (None, None) => true,
        _ => false,
    }
}

pub(crate) fn validate(state: &Value, c: &Value) -> Step {
    let a = &c["actor_id"];
    let action = c["camp_action"].as_str().unwrap_or_default();
    let camp = &state["mechanics"]["party_camp"];
    let members = c["camp_members"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    if c["server_authoritative"] != true
        || !members.contains(a)
        || game::combat_active(state)
        || state["mechanics"]["world_turns"].is_object()
        || state["pendingCheck"].is_object()
    {
        return Err(rule(
            "Для привала завершите бой, проверку или пошаговую прогулку.",
            "CAMP_UNAVAILABLE",
        ));
    }
    let open = matches!(action, "short" | "long");
    if open == (camp["active"] == true)
        || !open && (c["camp_id"] != camp["id"] || !c["camp_id"].is_string())
    {
        return Err(rule("Этот привал уже сменился.", "CAMP_CHANGED"));
    }
    if action == "cancel" {
        return Ok(());
    }
    let host = if open { a } else { &camp["host"] };
    if !open
        && (camp["members"] != c["camp_members"]
            || camp["minutes"] != minutes(state)
            || camp["place"] != state["scene"]["location"])
    {
        return Err(rule(
            "Состав, место или время изменились. Сверните лагерь и соберитесь заново.",
            "CAMP_STALE",
        ));
    }
    for member in members {
        let id = member.as_str().unwrap_or_default();
        if !same_campaign_party(state, id)
            || !game::player_actor(state, id).is_some_and(game::is_living_actor)
            || state["mechanics"]["resting"][id].is_object()
            || !nearby(state, host.as_str().unwrap_or_default(), id)
        {
            return Err(rule(
                "Соберите героев рядом и завершите личный отдых.",
                "CAMP_PARTY_UNAVAILABLE",
            ));
        }
    }
    let ready = camp["ready"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    match action {
        "short" | "long" => Ok(()),
        "listen" | "inspect" if camp["discovery"].is_null() => Ok(()),
        "say"
            if c["speech"].as_str().is_some_and(|s| {
                !s.trim().is_empty() && s.chars().count() <= 320 && !s.chars().any(char::is_control)
            }) =>
        {
            Ok(())
        }
        "support"
            if members.contains(&c["companion"])
                && a != &c["companion"]
                && !camp["bonds"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|b| &b["from"] == a && b["day"] == minutes(state) / 1440) =>
        {
            Ok(())
        }
        "ready" if !ready.contains(a) => Ok(()),
        "wait" if ready.contains(a) => Ok(()),
        "depart" if members.iter().all(|hero| ready.contains(hero)) => Ok(()),
        _ => Err(rule(
            "Проверьте реплику, выбор спутника или согласие всех героев.",
            "CAMP_CHOICE_INVALID",
        )),
    }
}

pub(super) fn resolve(r: &mut Resolve<'_>) -> Flow {
    let c = &r.command;
    let actor = &c["actor_id"];
    let mut camp = r.state["mechanics"]["party_camp"].clone();
    let action = c["camp_action"].as_str().unwrap_or_default();
    let time = minutes(&r.state);
    match action {
        "short" | "long" => {
            let count = camp["visits"].as_u64().unwrap_or(0);
            let city = r.state["scene"]["location_id"] == "astohan-stormberg";
            let scene = if city { count % 3 + 3 } else { count % 3 };
            let story = match scene {
                3 => "С набережной Штормберга тянет дымом. По воде плывёт свет, слишком низко для корабельного фонаря.",
                4 => "Из-за стены доносится стук. Два раза быстро, один медленно. У ворот Штормберга отвечают тем же.",
                5 => "Порыв ветра гонит по мостовой листки с оттиском замка. На обороте одного проступают ноты.",
                0 => "В золе старого костра блеснула медная пуговица. На ней выцарапаны два имени. Кого вы вспоминаете вдали от дома?",
                1 => "Издалека донёсся рожок. Три коротких зова и тишина. Какой знак подадим друг другу, если потеряемся?",
                _ => "У костра на миг стало тихо. Искры потянулись вверх, как огни далёкого города. Ради чего стоит продолжить путь?",
            };
            camp = json!({"active": true, "id": c["command_id"], "kind": action, "host": actor, "members": c["camp_members"],
                "scene": scene, "place": r.state["scene"]["location"], "minutes": time, "story": story, "visits": count.saturating_add(1),
                "ready": [], "lines": [], "bonds": camp["bonds"].as_array().cloned().unwrap_or_default()});
        }
        "listen" | "inspect" => {
            let sound = action == "listen";
            let find = match (camp["scene"].as_u64(), sound) {
                (Some(0), true) => "В траве звякнул металл. На соседней ветке качается вторая пуговица, тоже с двумя именами.",
                (Some(0), false) => "Под слоем копоти видна дата. Между именами мастер выбил крошечное сердце.",
                (Some(1), true) => "Три ноты повторяются всякий раз, когда ветер меняется. Рожок оказался полым суком.",
                (Some(1), false) => "За кустами ветер поёт в расщеплённом стволе. Рядом тянется старая звериная тропа.",
                (Some(3), true) => "За плеском слышна считалка. Дети у причала спорят, чей фонарик дальше уплывёт.",
                (Some(3), false) => "В свете углей видно скорлупу ореха. Вместо мачты в ней стоит огарок свечи.",
                (Some(4), true) => "К стуку примешивается мерный скрип. Кто-то подпевает ему, подбирая слова о долгой вахте.",
                (Some(4), false) => "На ветру болтается вывеска. Её тень качается в такт с эхом у ворот.",
                (Some(5), true) => "За окном напевают тот же мотив. Последнюю строчку подхватывает второй голос.",
                (Some(5), false) => "Вместо последней ноты нарисован разинувший пасть кот. Уличный музыкант оставил подпись.",
                (_, true) => "Слышно, как тихо шелестят крылья. Над огнём кружат ночные бабочки.",
                _ => "В свете искр на камне проступает вырезанная ладонь. Кто-то оставил здесь знак задолго до нас.",
            };
            camp["discovery"] = json!({"actor":actor, "text":find, "action":action});
        }
        "ready" => {
            if let Some(list) = camp["ready"].as_array_mut() {
                list.push(actor.clone());
            }
        }
        "wait" => {
            if let Some(list) = camp["ready"].as_array_mut() {
                list.retain(|id| id != actor);
            }
        }
        "cancel" | "depart" => {
            camp["active"] = json!(false);
            camp["rested"] = json!(action == "depart");
        }
        "say" | "support" => {
            let mut line = json!({"actor":actor});
            if action == "support" {
                let other = &c["companion"];
                let mut bonds = camp["bonds"].as_array().cloned().unwrap_or_default();
                let mut score = 1;
                bonds.retain(|b| {
                    let same = &b["from"] == actor && &b["to"] == other;
                    if same {
                        score = (b["score"].as_u64().unwrap_or(0) + 1).min(3);
                    }
                    !same
                });
                bonds.push(json!({"from": actor, "to":other, "day":time/1440, "score":score}));
                camp["bonds"] = json!(bonds);
                line["support"] = other.clone();
            } else {
                line["speech"] = c["speech"].clone();
            }
            if let Some(lines) = camp["lines"].as_array_mut() {
                lines.push(line);
                if lines.len() > 32 {
                    lines.remove(0);
                }
            }
        }
        _ => return Err(rule("Неизвестное действие лагеря.", "CAMP_CHOICE_INVALID")),
    }
    let payload = json!({"schema_version":1,"camp":camp,"action":action,"request_fingerprint":c["request_fingerprint"]});
    let mut event = event_from(c, "CampChanged", Some(payload), None);
    event["event_schema_version"] = json!(1);
    r.events.push(event);
    Ok(())
}
