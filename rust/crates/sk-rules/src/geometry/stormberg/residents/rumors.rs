//! Ответ на частный вопрос героя о его славе. Житель слышит местную молву только
//! после срока из летописи. Тексты дела, имена свидетелей и вещи не цитируем.
use super::{super::CITY, Resident};
use crate::resolve::errands;
use serde_json::{json, Value};
use sk_society::{law_and_order, reputation_policy};
use sk_world_time::weather::elapsed_minutes_of;

#[derive(Clone, Copy, PartialEq)]
enum Circle {
    Watch,
    Market,
    Port,
    Neighbors,
}

const MITTLAYD: &str = "astohan-mittlayd";

fn circle(r: &Resident) -> Circle {
    match r.role.as_str() {
        "караульный"
        | "дозорная"
        | "дозорный"
        | "привратник"
        | "капитан портовой стражи"
        | "судья" => Circle::Watch,
        _ if r.merchant_id.is_some() => Circle::Market,
        "торговка"
        | "торговец"
        | "коробейник"
        | "купец"
        | "старшина гильдии"
        | "торговка мятой" => Circle::Market,
        "матрос"
        | "лодочник"
        | "рыбак"
        | "озёрная рыбачка"
        | "лоцман"
        | "шкипер"
        | "грузчик"
        | "солильщица рыбы"
        | "парусный мастер"
        | "сетевяз"
        | "сетевязка"
        | "канатчица"
        | "укладчик парусины"
        | "мерщица парусины"
        | "учётчица грузов" => Circle::Port,
        _ => Circle::Neighbors,
    }
}

fn heard(state: &Value, actor: &str, group: Circle) -> Option<&'static str> {
    let minute = elapsed_minutes_of(state) as f64;
    state["world_deeds"]["deeds"].as_array()?.iter().rev().find_map(|deed| {
        if deed["secret"] != false
            || deed["location_id"] != state["scene"]["location_id"]
            || !matches!(deed["actor_ids"].as_array()?.as_slice(), [id] if id == actor)
            || deed["witness_ids"].as_array()?.is_empty()
            || deed["spread_at_minutes"].as_f64()? > minute
            || law_and_order::deed_cleared(state, deed["id"].as_str()?)
        {
            return None;
        }
        Some(match (deed["kind"].as_str()?, group) {
            ("theft", Circle::Market) => "Руки на виду. По рядам ходит слух, будто вы шарите по карманам. Что показать? Достану с полки.",
            ("theft", Circle::Port) => "Слыхали мы про кражу. Когда вы на причале, ребята прячут кошели за пазуху.",
            ("theft", _) => "У колодца судачат, будто вы чужое берёте. Сама молва ещё ничего не доказывает.",
            ("violence" | "murder" | "cruelty", Circle::Port) => "Говорят, вы на людей бросаетесь. На молу шаг назад — и ты в воде. Тут ссор не заводите.",
            ("violence" | "murder" | "cruelty", Circle::Market) => "После рассказов о том нападении я вас за прилавок не пущу. Говорите отсюда.",
            ("violence" | "murder" | "cruelty", _) => "Мне страшно. Говорят, вы напали на человека. Давайте при людях поговорим.",
            ("arson" | "vandalism" | "destruction", _) => "Соседи говорят, после вас чинить да латать приходится. А у нас весь двор деревянный.",
            ("promise_broken", _) => "Слышно, слово ваше ненадёжное. Лучше запишем уговор на бумаге.",
            ("promise_kept", _) => "Приятно познакомиться. О вас говорят, что слово держите. У нас это ценят.",
            ("generosity", _) => "Говорят, вы последнюю монету отдадите, если соседу туго. Добро пожаловать.",
            ("rescue", _) => "Спасибо, что выручили человека в беде. Об этом до сих пор вспоминают.",
            _ => return None,
        })
    })
}

fn neighborhood(state: &Value, actor: &str, group: Circle) -> Option<String> {
    let mut room = json!({});
    let actor = json!(actor);
    errands::project(&mut room, state, std::slice::from_ref(&actor), &actor);
    let order = match group {
        Circle::Watch => ["bell", "two-names", "salt"],
        Circle::Port => ["two-names", "salt", "bell"],
        _ => ["salt", "bell", "two-names"],
    };
    for id in order {
        let row = &room[errands::KEY][id];
        if row["done"] != true {
            continue;
        }
        let detail = match (id, row["choice_id"].as_str()?) {
            ("salt", "first") => "Эдда при всех сняла с мальчишки обвинение. Все шесть бочек на месте!",
            ("salt", "second") => "Эдда с сыном теперь знают, как закрепить бочки. Больше сельдь сама в море не уйдёт.",
            ("two-names", "first") => "На доске рядом с именем Сольвейг Рун будет и прозвище Рысь. Команда сразу узнает своего капитана.",
            ("two-names", "second") => "Утром помянут Сольвейг, а вечером команда соберётся вспомнить Рысь. И мать успеет, и моряки.",
            ("bell", "first") => "Арне решил сначала окликнуть того, кто стучит в тумане. А то так и отпирал бы ворота на каждый звон.",
            ("bell", "second") => "Арне собирается попросить звонаря изменить бой. В тумане его за стук в ворота принимают.",
            _ => continue,
        };
        let thanks = if row["actor_id"] == actor {
            "Спасибо вам!"
        } else {
            "Спасибо вашему отряду!"
        };
        return Some(format!("{thanks} {detail}"));
    }
    None
}

/// Вызывается после проверки владельца героя и близости к собеседнику.
fn reaction(state: &Value, actor: &str, group: Circle) -> Option<String> {
    if group == Circle::Watch {
        if let Some(case) = law_and_order::personal_case(state, actor) {
            let record = state["law"]["crimes"].as_array()?.iter().rev().find(|c| {
                c["actor_id"] == actor
                    && c["case_key"] == case["case_key"]
                    && c["region_id"] == case["region_id"]
                    && c["cleared_at_minutes"].is_null()
            });
            return Some(match record.and_then(|c| c["kind"].as_str()) {
                Some("theft") => "Руки на виду. По делу о краже есть вопросы к вам. Подойдите к страже и объяснитесь.",
                Some("violence" | "murder" | "cruelty") => "Без глупостей. Стража разбирает нападение. Вашу сторону тоже выслушаем.",
                _ => "У стражи к вам есть дело. Подойдите к дозору, пока всё можно решить миром.",
            }.into());
        }
    }
    if let Some(line) = heard(state, actor, group) {
        return Some(line.into());
    }
    if group == Circle::Watch {
        match reputation_policy::reputation_tier(&state["autonomy"]["reputations"]["astohan-crown"])
        {
            "reviled" | "distrusted" => {
                return Some("Я вам не доверяю. Ваша дружина у Короны на дурном счету.".into())
            }
            "respected" | "honoured" => {
                return Some(
                    "Добро пожаловать. Ваш отряд в чести у Короны. Чем могу помочь?".into(),
                )
            }
            _ => (),
        }
    }
    if state["scene"]["location_id"] != CITY {
        return None;
    }
    neighborhood(state, actor, group)
}

pub fn reply(state: &Value, actor: &str, r: &Resident) -> Option<(String, bool)> {
    if state["world_deeds"]["deeds"].as_array().into_iter().flatten().rev().any(|deed| {
        deed["kind"] == "theft"
            && deed["location_id"] == state["scene"]["location_id"]
            && matches!(deed["actor_ids"].as_array().map(Vec::as_slice), Some([id]) if id == actor)
            && deed["witness_ids"].as_array().is_some_and(|ids| ids.iter().any(|id| id == &r.id))
            && deed["id"].as_str().is_some_and(|id| !law_and_order::deed_cleared(state, id))
    }) {
        return Some((match circle(r) {
            Circle::Watch => "Вижу, как вы шарите по карманам. Сдавайтесь или платите штраф.",
            _ => "Уберите руки! На моих глазах по чужим карманам шарите. Стража!",
        }.into(), true));
    }
    // Свидетелю не нужно ждать, пока молва обойдёт квартал. Он узнаёт
    // только того героя, которого сам видел при нападении.
    if state["world_deeds"]["deeds"].as_array().into_iter().flatten().rev().any(|deed| {
        deed["kind"] == "violence"
            && deed["location_id"] == state["scene"]["location_id"]
            && matches!(deed["actor_ids"].as_array().map(Vec::as_slice), Some([id]) if id == actor)
            && deed["witness_ids"].as_array().is_some_and(|ids| ids.iter().any(|id| id == &r.id))
            && deed["id"].as_str().is_some_and(|id| !law_and_order::deed_cleared(state, id))
    }) {
        return Some((match circle(r) {
            Circle::Watch => "Нападение было у меня на глазах. Опустите оружие и объяснитесь со стражей.",
            _ => "Я помню, как вы на нас напали. Держитесь от меня подальше!",
        }.into(), true));
    }
    if r.location_id == super::FORD {
        return Some((r.greeting.clone(), false));
    }
    let group = circle(r);
    let watch = r.location_id == MITTLAYD && r.outside && group == Circle::Watch;
    if (r.location_id != CITY && !watch) || state["scene"]["location_id"] != r.location_id {
        return None;
    }
    if let Some(line) = reaction(state, actor, group) {
        return Some((line, true));
    }
    if watch {
        return Some(("На посты о вас ничего не передавали. Счастливого пути!".into(), false));
    }
    Some((match group {
        Circle::Watch => "Пока о вас ничего не слышно. Если хотите помочь, спросите караул у ворот крепости о ночной вахте.",
        Circle::Market => "Имени вашего в рядах пока не слышно. У нас судят по тому, как человек держит слово.",
        Circle::Port => "На пристани о вас пока ни слова. Хотите познакомиться с нашими — начните с рыбных рядов.",
        Circle::Neighbors => "О вас пока не судачат. А вот у ратуши всегда найдётся кто-нибудь с новостями.",
    }.into(),false))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sk_scenario::campaign_scenario::{build_scenario_arc_plan, scenario_for_world_template};
    use sk_world_time::world_deeds::deed_from_event;

    fn city() -> Value {
        let arc = build_scenario_arc_plan(scenario_for_world_template("astohan-plains").unwrap());
        json!({
            "campaignConcept":{"arc":arc}, "players":[{"id":"one"},{"id":"two"}],
            "scene":{"location_id":CITY},"mechanics":{"world_time":{"elapsed_minutes":0}},
            "worldMap":{"currentLocationId":CITY,"locations":[{"id":CITY,"regionId":"shore"}]}
        })
    }

    #[test]
    fn a_guard_knows_the_case_but_the_port_waits_for_word_to_spread() {
        let mut state = city();
        let event = json!({"event_id":"event:1","actor_id":"one","event_type":"NpcPickpocketNoticed",
            "payload":{"npc_id":"private-victim","npc_name":"Тайна","law_actor_id":"one"}});
        let deed = deed_from_event(&state, &event).unwrap();
        state["world_deeds"] = json!({"deeds":[deed]});
        let crime = law_and_order::crime_from_deed_ledger(&state, &event).unwrap();
        state["law"] = json!({"crimes":[crime]});
        let line = reaction(&state, "one", Circle::Watch).unwrap();
        assert!(line.contains("краже") && !line.contains("Тайна"));
        assert_eq!(reaction(&state, "two", Circle::Watch), None);
        assert_eq!(reaction(&state, "one", Circle::Port), None);
        state["mechanics"]["world_time"]["elapsed_minutes"] = deed["spread_at_minutes"].clone();
        let port = reaction(&state, "one", Circle::Port).unwrap();
        let market = reaction(&state, "one", Circle::Market).unwrap();
        assert!(port.contains("причале") && market.contains("рядам"));
        for line in [port, market] {
            assert!(!line.contains("Тайна") && !line.contains("private-victim"));
        }
        assert_eq!(reaction(&state, "two", Circle::Market), None);
        state["law"]["crimes"][0]["cleared_at_minutes"] = json!(720);
        assert_eq!(reaction(&state, "one", Circle::Watch), None);
        assert_eq!(reaction(&state, "one", Circle::Market), None);
    }

    #[test]
    fn mittlayd_watch_checks_the_local_case_at_all_three_entrances() {
        let mut state = city();
        state["scene"]["location_id"] = json!(MITTLAYD);
        state["worldMap"] = json!({"currentLocationId":MITTLAYD,"locations":[{"id":MITTLAYD,"regionId":"river"}]});
        let event = json!({"event_id":"event:1","actor_id":"one","event_type":"NpcPickpocketNoticed",
            "payload":{"npc_id":"private-victim","npc_name":"Тайна","law_actor_id":"one"}});
        let deed = deed_from_event(&state, &event).unwrap();
        state["world_deeds"] = json!({"deeds":[deed]});
        let crime = law_and_order::crime_from_deed_ledger(&state, &event).unwrap();
        state["law"] = json!({"crimes":[crime]});
        let rows = &super::super::CATALOG.as_ref().unwrap().records;
        for lot in ["shop-9", "forge-2", "hall-3"] {
            let id = format!("{MITTLAYD}-{lot}-resident-2");
            let r = &rows[&id];
            let (line, reacts) = reply(&state, "one", r).unwrap();
            assert!(reacts && line.contains("краже") && !line.contains("Тайна"));
            assert!(!reply(&state, "two", r).unwrap().1);
            assert_eq!(reply(&state, "one", &rows[&format!("{MITTLAYD}-{lot}-resident-0")]), None);
            assert_eq!(reply(&city(), "one", r), None);
        }
        let guard = &rows["astohan-mittlayd-forge-2-resident-2"];
        state["law"]["crimes"][0]["cleared_at_minutes"] = json!(720);
        assert!(!reply(&state, "one", guard).unwrap().1);
        state["world_deeds"] = json!({"deeds":[{"id":"deed:2","location_id":CITY,
            "actor_ids":["one"],"witness_ids":["guard"],"secret":false,"kind":"rescue","spread_at_minutes":0}]});
        assert!(!reply(&state, "one", guard).unwrap().1);
        state["world_deeds"]["deeds"][0]["location_id"] = json!(MITTLAYD);
        assert!(reply(&state, "one", guard).unwrap().0.contains("выручили"));
    }

    #[test]
    fn only_a_local_witnessed_conflict_can_be_repeated() {
        let mut state = city();
        state["world_deeds"] = json!({"deeds":[{
            "id":"deed:1","location_id":CITY,"actor_ids":["one"],"witness_ids":["guard"],
            "secret":false,"kind":"violence","spread_at_minutes":0
        }]});
        assert!(reaction(&state, "one", Circle::Port)
            .unwrap()
            .contains("На молу"));
        assert!(reaction(&state, "one", Circle::Market)
            .unwrap()
            .contains("прилавок"));
        for (key, value) in [
            ("secret", json!(true)),
            ("location_id", json!("elsewhere")),
            ("witness_ids", json!([])),
            ("actor_ids", json!(["one", "two"])),
        ] {
            let mut hidden = state.clone();
            hidden["world_deeds"]["deeds"][0][key] = value;
            assert_eq!(reaction(&hidden, "one", Circle::Port), None);
        }
    }

    #[test]
    fn crown_standing_and_shared_errands_reach_different_circles() {
        let mut state = city();
        state["autonomy"] = json!({"reputations":{"astohan-crown":20}});
        assert!(reaction(&state, "one", Circle::Watch)
            .unwrap()
            .contains("в чести"));
        state["autonomy"]["reputations"]["astohan-crown"] = json!(-20);
        assert!(reaction(&state, "one", Circle::Watch)
            .unwrap()
            .contains("не доверяю"));
        state[errands::KEY] = json!({
            "night-watch":{"one":{"choice_id":"first","stage":3,"actor_id":"one"}},
            "salt":{"stage":2,"choice_id":"ask","actor_id":"one"}
        });
        state["citadel_access"] = json!(["one"]);
        assert_eq!(reaction(&state, "one", Circle::Market), None);
        state[errands::KEY]["salt"] = json!({"stage":3,"choice_id":"first","actor_id":"one"});
        assert!(reaction(&state, "one", Circle::Market)
            .unwrap()
            .starts_with("Спасибо вам! Эдда при всех"));
        assert!(reaction(&state, "two", Circle::Market)
            .unwrap()
            .starts_with("Спасибо вашему отряду!"));
        state[errands::KEY]["salt"]["choice_id"] = json!("second");
        assert!(reaction(&state, "one", Circle::Market)
            .unwrap()
            .contains("закрепить бочки"));
    }
}
