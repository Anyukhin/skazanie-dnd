//! Свидетели Пепельной заставы и запрет сознательной лжи (PHB 2014).
use super::common::Cast;
use crate::command::rules::rule_ids;
use crate::pause::{rule, Flow};
use crate::resolve::{world_time::TimeAdvanceOptions, Resolve};
use crate::tactical_geometry::{
    actor_point, cells_visible_from,
    npc_positioning::{placed_scene_npc_targets, NpcTargetGeometry},
    scene_tactical_map,
};
use crate::world_clock::world_time_seconds;
use serde_json::{json, Value};
use sk_core::{game, js};
use sk_npc_world::npc_positioning::scene_location_id;

const DEAD: &str = "speak-with-dead";
const DOG: &str = "speak-with-animals";
const ZONE: &str = "zone-of-truth";
const WATCH: &str = "astohan-ash-watch";
const QUESTIONS: &[(&str, &str, &str, &str)] = &[
    (
        DEAD,
        "scribe-name",
        "Кем ты был?",
        "Вельт. Писарь ночного караула. Пальцы в чернилах… так мать меня и узнает.",
    ),
    (
        DEAD,
        "scribe-gate",
        "Как открылись ворота?",
        "Слышал, как изнутри вынули засов. Два удара о камень. Так он всегда падал.",
    ),
    (
        DEAD,
        "scribe-face",
        "Ты видел, кто снял засов?",
        "Нет. Я считал выданные ключи. До двери от стола не видно.",
    ),
    (
        DEAD,
        "scribe-last",
        "Что случилось перед смертью?",
        "На бумаге вспухли буквы. Чернила кипели раньше, чем я увидел огонь.",
    ),
    (
        DEAD,
        "scribe-book",
        "Что ты записывал?",
        "Ключи… Последняя строка под загнутым краем. Не распрямляй насухо.",
    ),
    (
        DEAD,
        "scribe-future",
        "Кто выжил после налёта?",
        "После?.. Помню стол. Больше ничего.",
    ),
    (
        DEAD,
        "scribe-family",
        "Что передать твоим близким?",
        "Маме скажи, что рукавицы пришли. Тёплые.",
    ),
    (
        DOG,
        "hound-smell",
        "Чем пахнет у ворот?",
        "Горелым. Под ним старое железо. Носом ткнись с нашей стороны, там две ямки.",
    ),
    (
        DOG,
        "hound-today",
        "Кто приходил сегодня?",
        "Свои сапоги. Хромой шаг. Дал корку, а сам не ел.",
    ),
    (
        DOG,
        "hound-danger",
        "Чего ты боишься?",
        "Тени с крыльями. Маленькие каркают. Большая идёт тихо. Я теперь сплю под досками.",
    ),
    (
        DOG,
        "hound-track",
        "Куда ведёт свежий след?",
        "От сапог — к столу с чёрными листками. Там мышь сидит. Покажу носом!",
    ),
    (
        DOG,
        "hound-culprit",
        "Кто предал заставу?",
        "Предал? Это как бросил кость и не дал взять?",
    ),
];

fn nearby_scribe(state: &Value, actor: &str) -> Option<Value> {
    if scene_location_id(state) != WATCH {
        return None;
    }
    let map = scene_tactical_map(state)?;
    let origin = actor_point(state, actor)?;
    let prop = map
        .props
        .iter()
        .find(|p| p.id == "astohan-ash-watch:burnt-journal")?;
    let (x, y) = (prop.x.floor() as i64, prop.y.floor() as i64);
    cells_visible_from(&map, origin, 2., None)
        .iter()
        .any(|c| c.x == x && c.y == y)
        .then(|| json!({"id":"ash-scribe","x":x,"y":y,"languages":["common","общий"]}))
}

fn journal(state: &Value) -> &Value {
    &state["mechanics"]["witness_magic"]
}
pub(super) fn begin(r: &mut Resolve<'_>, cast: &Cast) -> Flow {
    let id = cast.spell_id();
    let now = world_time_seconds(&r.state);
    if id == DEAD {
        if nearby_scribe(&r.state, &cast.actor_id).is_none() {
            return Err(rule("Подойдите к телу писаря у обгоревшего журнала на Пепельной заставе в пределах 10 футов.","WITNESS_OUT_OF_RANGE"));
        }
        if journal(&r.state)["scribe_until"]
            .as_f64()
            .is_some_and(|end| now < end)
        {
            return Err(rule(
                "Писарь уже отвечал на вопросы за последние десять суток.",
                "WITNESS_RECENTLY_QUESTIONED",
            ));
        }
    }
    r.push_ruled(
        &[rule_ids::TURNS],
        "WitnessConversationStarted",
        json!({"version":1,"spell_id":id,"until":now+600.,"scribe_until":now+864000.}),
        json!([cast.actor_id]),
    );
    Ok(())
}

fn in_zone<'a>(state: &'a Value, npc: &str) -> Vec<&'a Value> {
    let Some(post) = placed_scene_npc_targets(state)
        .into_iter()
        .find(|p| p.id() == npc)
    else {
        return vec![];
    };
    crate::areas::shape::active_area_effects_at(
        state,
        Some(post.position()),
        Some(&post.footprint_actor()),
    )
    .into_iter()
    .filter(|e| e["spell_id"] == ZONE)
    .collect()
}
pub fn truth_bound(state: &Value, npc_id: &str) -> bool {
    journal(state)["bound"].is_object()
        && in_zone(state, npc_id)
            .iter()
            .any(|e| journal(state)["bound"][js::s(e.get("effect_id"))][npc_id] == true)
}

fn choices(state: &Value, actor: &str) -> Vec<Value> {
    let mut out = vec![];
    if !game::uses_2014(state) || game::combat_active(state) {
        return out;
    }
    let has_zone = game::mechanics(state)["active_effects"]
        .as_array()
        .is_some_and(|all| {
            all.iter()
                .any(|e| e["spell_id"] == ZONE && e["source_actor"] == actor)
        });
    if !has_zone && journal(state)["talk"][actor].is_null() {
        return out;
    }
    if ["deafened", "silenced", "gagged", "unconscious"]
        .iter()
        .any(|id| game::has_condition(state, actor, id))
        || crate::spells::senses::wholly_in_silence(state, actor)
    {
        return out;
    }
    let now = world_time_seconds(state);
    if scene_location_id(state) == WATCH {
        for spell in [DEAD, DOG] {
            let entry = &journal(state)["talk"][actor][spell];
            if !entry["until"].as_f64().is_some_and(|end| end > now) {
                continue;
            }
            let count = entry["asked"].as_array().map_or(0, Vec::len);
            if spell == DEAD
                && (count >= 5
                    || !nearby_scribe(state, actor).is_some_and(|scribe| {
                        crate::spells::languages::understands_speech(state, actor, &scribe)
                    }))
            {
                continue;
            }
            for &(kind, key, text, _) in QUESTIONS {
                if kind != spell {
                    continue;
                }
                out.push(json!({"id":format!("witness-{key}"),"name":text,"spell_id":spell,"speaker":if spell==DEAD{format!("Писарь · осталось {}",5-count)}else{"Сторожевой пёс".into()}}));
            }
        }
    }
    if has_zone {
        for post in placed_scene_npc_targets(state) {
            let id = post.id();
            // Принадлежность области сама по себе не обнаруживает скрытого NPC.
            if sk_npc_world::npc_positioning::npc_interaction_target_for_viewer(
                state,
                &post.npc["id"],
            )
            .is_none()
            {
                continue;
            }
            let Some(origin) = actor_point(state, actor) else {
                continue;
            };
            if (post.position().x - origin.x).hypot(post.position().y - origin.y) > 6. {
                continue;
            }
            if in_zone(state, &id)
                .iter()
                .any(|e| e["source_actor"] == actor)
            {
                out.push(json!({"id":format!("witness-truth-{id}"),"name":"Вы готовы отвечать за свои слова?","npc_id":id,"speaker":post.npc["name"],"spell_id":ZONE}));
            }
        }
    }
    out
}

pub fn panel(state: &Value, actor: &str) -> Option<Value> {
    let last = &journal(state)["last"][actor];
    let questions = choices(state, actor);
    if questions.is_empty() && last.is_null() {
        return None;
    }
    Some(json!({"actor_id":actor,"last":last,"questions":questions}))
}

pub(crate) fn action_for(
    state: &Value,
    actor: Option<&Value>,
    action: Option<&Value>,
) -> Option<Value> {
    let id = action?.as_str()?;
    if !id.starts_with("witness-") {
        return None;
    }
    let q = choices(state, actor?.as_str()?)
        .into_iter()
        .find(|q| q["id"] == id)?;
    Some(
        json!({"id":id,"name":q["name"],"target":"self","category":"class","range":0,"actionType":"free","exploration":"allowed","mechanicsSupport":"verified","effect":{"kind":"witness"}}),
    )
}

pub(crate) fn ask(r: &mut Resolve<'_>) -> Flow {
    let actor = js::s(r.command.get("actor_id"));
    let Some(question) = choices(&r.state, &actor)
        .into_iter()
        .find(|q| q["id"] == r.command["action_id"])
    else {
        return Err(rule("Свидетель сейчас недоступен.", "WITNESS_UNAVAILABLE"));
    };
    let mut reply = json!({"version":1,"question":question,"at":world_time_seconds(&r.state)});
    if let Some(id) = question["npc_id"].as_str() {
        let mut bound = false;
        let zones: Vec<_> = in_zone(&r.state, id)
            .into_iter()
            .filter(|e| e["source_actor"] == actor)
            .cloned()
            .collect();
        for effect in zones {
            let eid = js::s(effect.get("effect_id"));
            if journal(&r.state)["bound"][&eid][id] == true {
                bound = true;
                continue;
            }
            let context = crate::combat::monsters::npc_damage_context(&r.state, id).into_owned();
            let modifier = crate::core::ability_modifier(
                game::find_actor(&context, id).and_then(|a| a["abilities"].get("cha")),
            );
            let roll=r.spell_save(&context,id,json!({"actorId":id,"ability":"cha","modifier":modifier,"purpose":"npc_spell_save:zone-of-truth:cha","visibility":r.visibility()}))?;
            let dc = js::safe_int(effect.get("save_dc"), 10);
            let saved = crate::checks::saves::saving_throw_succeeded(Some(&roll), dc as f64);
            r.rolls.push(roll.clone());
            let mut payload = roll;
            for (k,v) in json!({"npc_id":id,"spell_id":ZONE,"effect_id":eid,"ability":"cha","difficulty":dc,"saved":saved,"witness_version":1}).as_object().unwrap(){payload[k]=v.clone()}
            r.push_ruled(
                &[rule_ids::SAVING_THROW],
                "NpcSavingThrowResolved",
                payload,
                json!([id]),
            );
            bound |= !saved;
        }
        reply["answer"] = json!(if bound {
            "«Чувствую ваши чары. Отвечать я не обязан». Сознательная ложь в круге невозможна. Собеседник может ошибаться."
        } else {
            "«А вам достаточно моего слова?» Спасбросок успешен. Чары не мешают собеседнику солгать."
        });
    } else {
        let (_, _, _, answer) = QUESTIONS
            .iter()
            .find(|(_, key, _, _)| question["id"] == format!("witness-{key}"))
            .expect("серверный список вопросов");
        reply["answer"] = json!(answer);
    }
    r.push_ruled(&[rule_ids::TURNS], "WitnessAnswered", reply, json!([actor]));
    let options = TimeAdvanceOptions {
        policy_id: Some("witness-question/v1".into()),
        ..Default::default()
    };
    r.append_world_time_consequences(
        &r.command.clone(),
        Some(&json!(6)),
        Some(&json!("second")),
        options,
    )
}

pub(crate) fn reduce(state: &mut Value, event: &sk_core::event::Event) {
    let p = &event.payload;
    match event.event_type.as_str() {
        "WitnessConversationStarted" if p["version"] == 1 => {
            let Some(actor) = event.actor_id.as_deref() else {
                return;
            };
            let book = &mut state["mechanics"]["witness_magic"];
            if p["spell_id"] == DEAD {
                book["scribe_until"] = p["scribe_until"].clone()
            }
            book["talk"][actor][js::s(p.get("spell_id"))] = json!({"until":p["until"],"asked":[]});
        }
        "WitnessAnswered" if p["version"] == 1 => {
            let Some(actor) = event.actor_id.as_deref() else {
                return;
            };
            let book = &mut state["mechanics"]["witness_magic"];
            if p["question"]["spell_id"] == DEAD {
                if let Some(asked) = book["talk"][actor][DEAD]["asked"].as_array_mut() {
                    asked.push(p["question"]["id"].clone())
                }
            }
            book["last"][actor] = p.clone();
        }
        "NpcSavingThrowResolved" | "SpellSavingThrowResolved"
            if p["witness_version"] == 1 && p["spell_id"] == ZONE && p["saved"] == false =>
        {
            if let (Some(effect), Some(who)) = (p["effect_id"].as_str(), event.target_ids.first()) {
                state["mechanics"]["witness_magic"]["bound"][effect][who] = json!(true)
            }
        }
        _ => {}
    }
}
