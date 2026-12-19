//! Как один NPC относится к другому. Каждый раз выводим связь из доступной
//! летописи. Запись об отношении героя к NPC сама по себе ничего не доказывает.

use super::{arr, personality, ties, visibility_open};
use serde_json::{json, Value};
use std::collections::HashSet;

mod encounters;
pub use encounters::social_scene;

// Мгновенная реакция длится один игровой час. Оценка сохраняется, пока
// подтверждающий поступок есть в летописи. Никаких часов реального времени.
const EMOTION_MINUTES: u64 = 60;

#[derive(Clone, Copy)]
enum Impression {
    Assault,
    Theft,
    Cheating,
    LetDown,
    Relief,
    Respect,
    Reliable,
    Unreliable,
}

impl Impression {
    fn emotion(self) -> &'static str {
        match self {
            Self::Assault => "Тревожишься за того, о ком речь. При тебе на него напали.",
            Self::Theft => "Тревожишься за того, о ком речь. При тебе его пытались обокрасть.",
            Self::Cheating => "Обидно за того, о ком речь. При тебе его соперника поймали на шулерстве.",
            Self::LetDown => "Сочувствуешь тому, о ком речь. Отряд не сдержал данное ему слово.",
            Self::Relief => "Радуешься за того, о ком речь. Отряд выполнил данное ему обещание.",
            Self::Respect => "Восхищаешься тем, что человек, о котором речь, отказался от взятки.",
            Self::Reliable => "Приятно видеть, что человек, о котором речь, сдержал слово перед отрядом.",
            Self::Unreliable => "Тебя разочаровал тот, о ком речь. Он нарушил данное отряду слово.",
        }
    }
}

fn unique_npc<'a>(npcs: &'a [Value], id: &str) -> Option<&'a Value> {
    let mut matches = npcs.iter().filter(|npc| npc["id"] == id);
    let npc = matches.next()?;
    (!id.is_empty() && matches.next().is_none()).then_some(npc)
}

// Летопись хранит имя участника, но не направление обещания. Даже при
// совпадении имени сверяем обе стороны, минуту и итог с журналом обещаний.
// Не выбираем между двумя подходящими строками, включая личные.
fn promise_impression(state: &Value, to: &str, hero: &str, at: u64, kept: bool) -> Option<Impression> {
    let status = if kept { "fulfilled" } else { "broken" };
    let mut candidates = arr(state["social"].get("promises")).iter().filter(|promise| {
        promise["npc_id"] == to && promise["hero_id"] == hero && promise["status"] == status
            && promise["resolved_at_minutes"].as_u64() == Some(at)
    });
    let promise = candidates.next()?;
    if candidates.next().is_some() || !visibility_open(promise.get("visibility")) || promise["id"].as_str()?.is_empty() {
        return None;
    }
    match (promise["direction"].as_str()?, kept) {
        ("npc_to_party", true) => Some(Impression::Reliable),
        ("npc_to_party", false) => Some(Impression::Unreliable),
        ("party_to_npc", true) => Some(Impression::Relief),
        ("party_to_npc", false) => Some(Impression::LetDown),
        _ => None,
    }
}

fn impression(state: &Value, deed: &Value, from: &str, to: &str, name: &str, at: u64) -> Option<Impression> {
    let witnesses = arr(deed.get("witness_ids"));
    if deed["secret"] != false || deed["subject"] != name
        || !witnesses.iter().any(|id| id == from) || !witnesses.iter().any(|id| id == to)
    {
        return None;
    }
    let [actor] = arr(deed.get("actor_ids")) else { return None };
    let hero = actor.as_str()?;
    if hero.is_empty() || hero == from || hero == to || !arr(state.get("players")).iter().any(|p| p["id"] == hero) {
        return None;
    }
    match deed["kind"].as_str()? {
        // При шулерстве жертва — соперник героя, а не сам шулер.
        "violence" => Some(Impression::Assault),
        "theft" => Some(Impression::Theft),
        "cheating" => Some(Impression::Cheating),
        // Этот поступок записывает именно NpcBribeRefused. Чужой журнал
        // принятых денег, слухи и разговоры без свидетелей не читаем.
        "bribery_attempt" => Some(Impression::Respect),
        "promise_kept" | "promise_broken" => promise_impression(state, to, hero, at, deed["kind"] == "promise_kept"),
        // В generosity назван предмет, а в rescue — место, не получатель.
        _ => None,
    }
}

#[derive(Default)]
struct Bond {
    occurrences: [u32; 8],
    trust: i32,
    support: usize,
    concern: bool,
    latest: Option<(u64, usize, Impression)>,
}

impl Bond {
    fn remember(&mut self, at: u64, index: usize, impression: Impression) {
        self.occurrences[impression as usize] += 1;
        match impression {
            Impression::Reliable | Impression::Respect => self.trust += 1,
            Impression::Unreliable => self.trust -= 1,
            Impression::Assault | Impression::Theft | Impression::Cheating | Impression::LetDown | Impression::Relief => {
                self.support += 1;
                self.concern |= !matches!(impression, Impression::Relief);
            }
        }
        // В пределах одной минуты порядок задаёт журнал. Сочувствие
        // пострадавшему не погашает недоверие из-за его собственных поступков.
        if self.latest.is_none_or(|(last, _, _)| at >= last) {
            self.latest = Some((at, index, impression));
        }
    }

    fn recent(&self, now: u64) -> Option<(u64, usize, Impression)> {
        self.latest.filter(|(at, _, _)| now - at < EMOTION_MINUTES)
    }

    fn card(self, baseline: Option<&str>, now: u64) -> Option<Value> {
        if baseline.is_none() && self.latest.is_none() {
            return None;
        }
        let mut card = json!({});
        if let Some(text) = baseline {
            card["baseline"] = json!(text);
        }
        let trust = match self.trust {
            ..=-2 => "На слово уже не полагается, ждёт подтверждения делом.",
            -1 => "С осторожностью относится к обещаниям того, о ком речь.",
            0 => "",
            1 => "Больше доверяет слову того, о ком речь.",
            _ => "Привык полагаться на того, о ком речь, даже в трудном деле.",
        };
        let support = match self.support {
            0 => "",
            _ if !self.concern => "Относится к тому, о ком речь, теплее.",
            1 => "Хочет поддержать и уберечь от новой беды.",
            _ => "Особенно внимателен к нуждам того, о ком речь, склонен заступиться.",
        };
        let attitude = [trust, support].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
        if !attitude.is_empty() {
            card["attitude"] = json!(attitude);
        }
        if let Some((_, _, recent)) = self.recent(now) {
            card["emotion"] = json!(recent.emotion());
        }
        card["tone"] = json!(if self.trust < 0 { "guarded" } else if self.trust > 0 || self.support > 0 { "warm" } else { "neutral" });
        Some(card)
    }
}

/// Направление from → to, без имён, идентификаторов и текста событий.
/// Вызывающая роль выбирает только видимых ей участников разговора.
pub fn npc_bond(state: &Value, from: &str, to: &str) -> Option<Value> {
    let (_, target) = visible_pair(state, from, to)?;
    let baseline = if personality::astohan(state) { ties::authored(from, to) } else { None };
    let Some(now) = state["mechanics"]["world_time"]["elapsed_minutes"].as_u64() else {
        return Bond::default().card(baseline, 0);
    };
    history(state, from, to, target, now).card(baseline, now)
}

fn visible_pair<'a>(state: &'a Value, from: &str, to: &str) -> Option<(&'a Value, &'a Value)> {
    if from == to {
        return None;
    }
    let npcs = arr(state["social"].get("npcs"));
    let speaker = unique_npc(npcs, from)?;
    let target = unique_npc(npcs, to)?;
    // У жителей с reveal_on_presence доступность меняется по месту и времени.
    // Проверяем только две карточки той же проекцией, что получает группа.
    let visible = sk_social::npc_social::npc_social_for_viewer_in(
        &json!({"npcs":[speaker, target]}), &json!({"isPartyMember":true}), state,
    );
    let pair = arr(visible.get("npcs"));
    if pair.len() != 2 || pair.iter().any(|npc| npc["available"] == false) {
        return None;
    }
    Some((speaker, target))
}

fn history(state: &Value, from: &str, to: &str, target: &Value, now: u64) -> Bond {
    let mut bond = Bond::default();
    let npcs = arr(state["social"].get("npcs"));
    let name = target["name"].as_str().unwrap_or_default().trim();
    let folded = name.to_lowercase();
    if name.is_empty() || npcs.iter().any(|npc| npc["id"] != to && npc["name"].as_str().is_some_and(|s| s.trim().to_lowercase() == folded)) {
        return bond;
    }
    let mut seen = HashSet::new();
    let mut sources = HashSet::<&str>::new();
    for (index, deed) in arr(state["world_deeds"].get("deeds")).iter().enumerate() {
        let Some(id) = deed["id"].as_str().filter(|s| !s.is_empty()) else { continue };
        let Some(at) = deed["at_minutes"].as_u64().filter(|at| *at <= now) else { continue };
        let Some(effect) = impression(state, deed, from, to, name, at) else { continue };
        if !seen.insert(id) {
            continue;
        }
        let evidence = arr(deed.get("source_event_ids"));
        if evidence.iter().filter_map(Value::as_str).any(|source| sources.contains(source)) {
            continue;
        }
        sources.extend(evidence.iter().filter_map(Value::as_str).filter(|s| !s.is_empty()));
        bond.remember(at, index, effect);
    }
    bond
}

#[cfg(test)]
mod tests {
    use super::*;
    use sk_world_time::world_deeds::deed_from_event;

    fn scene() -> Value {
        json!({
            "mechanics":{"world_time":{"elapsed_minutes":12}},
            "players":[{"id":"hero","name":"Герой"}],
            "scene":{"location_id":"mill","location":"Мельница"},
            "social":{"npcs":[
                {"id":"a","name":"Ника","location_id":"mill","visibility":"party","available":true},
                {"id":"b","name":"Лука","location_id":"mill","visibility":"party","available":true}
            ],"promises":[]},
            "world_deeds":{"deeds":[]}
        })
    }

    fn record(state: &mut Value, event_type: &str, payload: Value) {
        let n = arr(state["world_deeds"].get("deeds")).len();
        let event = json!({"event_id":format!("e{n}"),"event_type":event_type,"actor_id":"hero","payload":payload});
        let deed = deed_from_event(state, &event).expect("Летопись должна распознать событие");
        state["world_deeds"]["deeds"].as_array_mut().unwrap().push(deed);
    }

    fn promised(direction: &str, status: &str) -> Value {
        let mut state = scene();
        state["social"]["promises"] = json!([{
            "id":"p","npc_id":"b","hero_id":"hero","direction":direction,"text":"Скрытый текст",
            "status":status,"visibility":"party","resolved_at_minutes":12
        }]);
        record(&mut state, "NpcPromiseResolved", json!({"promise_id":"p","status":status}));
        state
    }

    #[test]
    fn only_a_witness_supports_the_victim_and_only_recently_feels_alarm() {
        let mut state = scene();
        record(&mut state, "NpcPickpocketNoticed", json!({"npc_id":"b","hero_id":"hero"}));
        let initial = npc_bond(&state, "a", "b").unwrap();
        assert_eq!(initial["tone"], "warm");
        assert!(initial["emotion"].as_str().unwrap().contains("пытались обокрасть"));
        assert_eq!(npc_bond(&state, "b", "a"), None);
        assert_eq!(npc_bond(&state, "b", "b"), None);
        state["mechanics"]["world_time"]["elapsed_minutes"] = json!(11);
        assert_eq!(npc_bond(&state, "a", "b"), None);
        state["mechanics"]["world_time"]["elapsed_minutes"] = json!(71);
        assert_eq!(npc_bond(&state, "a", "b").unwrap(), initial);
        state["mechanics"]["world_time"]["elapsed_minutes"] = json!(72);
        let later = npc_bond(&state, "a", "b").unwrap();
        assert_eq!(later["attitude"], initial["attitude"]);
        assert!(later.get("emotion").is_none());
        state["world_deeds"]["deeds"][0]["witness_ids"] = json!(["b"]);
        assert_eq!(npc_bond(&state, "a", "b"), None);
    }

    #[test]
    fn promise_direction_protects_the_innocent_and_private_or_ambiguous_evidence_is_ignored() {
        for (direction, status, tone, reason) in [
            ("npc_to_party","fulfilled","warm","сдержал слово перед отрядом"),
            ("npc_to_party","broken","guarded","нарушил данное отряду слово"),
            ("party_to_npc","broken","warm","Отряд не сдержал"),
            ("party_to_npc","fulfilled","warm","Отряд выполнил"),
        ] {
            let state = promised(direction, status);
            let card = npc_bond(&state, "a", "b").unwrap();
            assert_eq!(card["tone"], tone);
            assert!(card["emotion"].as_str().unwrap().contains(reason));
            assert!(!card.to_string().contains("Скрытый текст"));
            for (key, value) in [("visibility",json!("specific_player")), ("resolved_at_minutes",json!(11)),
                ("hero_id",json!("other")), ("npc_id",json!("a")), ("status",json!("cancelled"))] {
                let mut changed = state.clone();
                changed["social"]["promises"][0][key] = value;
                assert_eq!(npc_bond(&changed, "a", "b"), None, "{key}");
            }
            let mut ambiguous = state.clone();
            let mut other = state["social"]["promises"][0].clone();
            other["id"] = json!("p2");
            ambiguous["social"]["promises"].as_array_mut().unwrap().push(other);
            assert_eq!(npc_bond(&ambiguous, "a", "b"), None);
        }
    }

    #[test]
    fn only_latest_witnessed_reason_survives_without_names_or_private_detail() {
        let mut state = scene();
        let payload = json!({"hero_id":"hero","npc_id":"b","npc_name":"Лука"});
        record(&mut state, "NpcPickpocketNoticed", payload.clone());
        record(&mut state, "NpcBribeRefused", payload.clone());
        record(&mut state, "TavernCheatCaught", payload);
        state["world_deeds"]["deeds"][2]["witness_ids"] = json!(["b"]);
        let card = npc_bond(&state, "a", "b").unwrap();
        assert!(card["emotion"].as_str().unwrap().contains("отказался от взятки"));
        for absent in ["Лука", "Герой", "обокрасть", "шулерств", "собеседник"] {
            assert!(!card.to_string().contains(absent));
        }
        state["mechanics"]["world_time"]["elapsed_minutes"] = json!(72);
        let later = npc_bond(&state, "a", "b").unwrap();
        assert_eq!(later["attitude"], card["attitude"]);
        assert!(!later.to_string().contains("взятки"));
    }

    #[test]
    fn independent_refusals_build_respect_but_replayed_evidence_does_not() {
        let mut state = scene();
        let payload = json!({"hero_id":"hero","npc_id":"b"});
        record(&mut state, "NpcBribeRefused", payload.clone());
        let once = npc_bond(&state, "a", "b").unwrap();
        assert_eq!(once["tone"], "warm");
        let mut same = state["world_deeds"]["deeds"][0].clone();
        same["id"] = json!("other-copy");
        state["world_deeds"]["deeds"].as_array_mut().unwrap().push(same);
        assert_eq!(npc_bond(&state, "a", "b").unwrap(), once);
        record(&mut state, "NpcBribeRefused", payload);
        let twice = npc_bond(&state, "a", "b").unwrap();
        assert_ne!(once["attitude"], twice["attitude"]);
        let restored: Value = serde_json::from_str(&state.to_string()).unwrap();
        assert_eq!(npc_bond(&restored, "a", "b").unwrap(), twice);
    }

    #[test]
    fn no_inference_from_private_conversations_money_item_names_or_ambiguous_targets() {
        let mut state = scene();
        state["economyLog"] = json!([{"type":"bribe","npcId":"b","actorId":"hero","insulted":false,"amountCp":900}]);
        state["social"]["conversations"] = json!([{"npc_id":"b","hero_id":"hero","deed":"insult","visibility":"party"}]);
        record(&mut state, "ItemTransferred", json!({
            "recipient_kind":"npc","from_actor_id":"hero","to_actor_id":"a","item_id":"i",
            "item":{"name":"Лука","base_price_cp":600},"quantity":1
        }));
        assert_eq!(npc_bond(&state, "a", "b"), None);
        record(&mut state, "TavernCheatCaught", json!({"hero_id":"hero","npc_id":"b"}));
        assert_eq!(npc_bond(&state, "a", "b").unwrap()["tone"], "warm");
        state["social"]["npcs"].as_array_mut().unwrap().push(json!({"id":"c","name":"ЛУКА","visibility":"party"}));
        assert_eq!(npc_bond(&state, "a", "b"), None);
    }

    #[test]
    fn encounter_follows_the_last_visible_deed_in_either_direction() {
        let mut state = scene();
        let ids = ["a", "b"];
        assert_eq!(social_scene(&state, &ids), None);
        assert_eq!(social_scene(&state, &["a"]), None);
        record(&mut state, "NpcPickpocketNoticed", json!({"npc_id":"b","hero_id":"hero"}));
        let first = social_scene(&state, &ids).unwrap();
        assert_eq!(first, social_scene(&state, &["b", "a"]).unwrap());
        assert_eq!(first["from"], "a");
        assert_eq!(first["to"], "b");
        assert_eq!(first["kind"], "support");
        assert_eq!(first["key"].as_str().unwrap().len(), 24);
        assert!(first["lines"][0].as_str().unwrap().contains("пытались"));
        state["world_deeds"]["deeds"][0]["summary"] = json!("Скрытый текст");
        state["mechanics"]["world_time"]["elapsed_minutes"] = json!(13);
        assert_eq!(some_scene(&state), first);
        record(&mut state, "NpcBribeRefused", json!({"npc_id":"a","hero_id":"hero"}));
        let second = some_scene(&state);
        assert_eq!(second["from"], "b");
        assert_eq!(second["kind"], "respect");
        assert_ne!(first["key"], second["key"]);
        state["world_deeds"]["deeds"][1]["witness_ids"] = json!(["a"]);
        assert_eq!(some_scene(&state), first);
        state["mechanics"]["world_time"]["elapsed_minutes"] = json!(72);
        assert_eq!(social_scene(&state, &ids), None);
    }

    fn some_scene(state: &Value) -> Value {
        social_scene(state, &["a", "b"]).expect("Свидетель и адресат доступны")
    }

    #[test]
    fn encounter_keeps_the_promise_private_and_questions_only_the_responsible_party() {
        for (direction, status, kind) in [
            ("npc_to_party", "broken", "dispute"), ("npc_to_party", "fulfilled", "respect"),
            ("party_to_npc", "broken", "support"), ("party_to_npc", "fulfilled", "support"),
        ] {
            let mut state = promised(direction, status);
            let event = some_scene(&state);
            assert_eq!(event["kind"], kind);
            assert_eq!(arr(event.get("lines")).len(), 2);
            assert!(arr(event.get("lines")).iter().all(|line| (1..=100).contains(&line.as_str().unwrap().chars().count())));
            assert!(!event.to_string().contains("Скрытый текст"));
            state["social"]["promises"][0]["visibility"] = json!("specific_player");
            assert_eq!(social_scene(&state, &["a", "b"]), None);
        }
    }

    #[test]
    fn residents_must_be_revealed_here_before_their_authored_bond_is_visible() {
        let mut state = scene();
        state["campaignConcept"] = json!({"world_template_id":"astohan-plains"});
        state["scene"]["cells"] = json!([{"x":1,"y":1,"revealed":true},{"x":2,"y":1,"revealed":true}]);
        let a = "resident-fema";
        let b = "resident-jost";
        state["social"]["npcs"] = json!([a,b].map(|id| json!({
            "id":id,"name":id,"location_id":"mill","visibility":"gm_only","tags":["resident"],"reveal_on_presence":true
        })));
        state["npc_world"]["placements"] = json!([
            {"npc_id":a,"location_id":"mill","x":1,"y":1}, {"npc_id":b,"location_id":"mill","x":2,"y":1}
        ]);
        assert!(npc_bond(&state, a, b).unwrap()["baseline"].is_string());
        let meeting = social_scene(&state, &[a,b]).unwrap();
        assert_eq!(meeting["kind"], "greeting");
        assert_eq!(social_scene(&state, &[b,a]).unwrap(), meeting);
        state["mechanics"]["world_time"]["elapsed_minutes"] = json!(60);
        assert_ne!(social_scene(&state, &[a,b]).unwrap()["key"], meeting["key"]);
        state["scene"]["cells"][1]["revealed"] = json!(false);
        assert_eq!(npc_bond(&state, a, b), None);
        assert_eq!(social_scene(&state, &[a,b]), None);
        state["scene"]["cells"][1]["revealed"] = json!(true);
        state["social"]["npcs"][0]["reveal_on_presence"] = json!(false);
        assert_eq!(npc_bond(&state, a, b), None);
    }
}
