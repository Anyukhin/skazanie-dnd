//! Иллюзии и мысли в беседе. В журнал не попадает текст мыслей:
//! его выдаёт только личное окно беседы после повторной проверки расстояния.
use super::common::Cast;
use crate::geometry::stormberg::residents::{self, Resident};
use crate::pause::{rule, Flow, Step};
use crate::resolve::Resolve;
use serde_json::{json, Value};
use sk_core::{game, js, Event};

pub const COMMAND: &str = "InteractWithSpell";
pub const EVENT: &str = "ResidentSpellChanged";
pub const KEY: &str = "resident_magic";
const MASK: &str = "disguise-self";
const MIND: &str = "detect-thoughts";
const MOUTH: &str = "magic-mouth";
const RULE: &str = "skazanie:resident-spells-2014-v1";

pub(crate) fn applies(id: &str) -> bool {
    matches!(id, MASK | MIND | MOUTH)
}
fn face(key: &str) -> Option<&'static str> {
    match key {
        "guard" => Some("Караульный в потёртой синей накидке"),
        "weigher" => Some("Весовщик с белой от муки бородой"),
        "porter" => Some("Посыльный с мокрым капюшоном"),
        _ => None,
    }
}
fn inscription(option: &str) -> Option<(&str, &str, &str)> {
    let mut parts = option.splitn(3, '|');
    let mode = parts.next()?;
    let word = parts.next()?;
    let text = parts.next()?.trim();
    (matches!(mode, "once" | "repeat")
        && matches!(word, "bell" | "watch")
        && !text.is_empty()
        && text.split_whitespace().count() <= 25
        && !text.chars().any(char::is_control)
        && option.encode_utf16().count() <= 120)
        .then_some((mode, word, text))
}
fn near(state: &Value, actor: &str, id: &str) -> bool {
    game::uses_2014(state)
        && game::player_actor(state, actor).is_some_and(game::is_living_actor)
        && !js::truthy(game::combat(state).get("active"))
        && !game::mechanics(state)["world_turns"].is_object()
        && ![
            "incapacitated",
            "paralyzed",
            "stunned",
            "petrified",
            "unconscious",
            "blinded",
            "magical-darkness",
        ]
        .iter()
        .any(|c| game::has_condition(state, actor, c))
        && residents::nearby(state, actor, id).is_ok()
}
pub(crate) fn check(state: &Value, cmd: &Value, id: &str) -> Step {
    let actor = js::s(cmd.get("actor_id"));
    let target = js::s(cmd["target_ids"].get(0));
    let option = js::s(cmd.get("spell_option"));
    if id == MASK && face(&option).is_none() {
        return Err(rule("Выберите облик для иллюзии.", "SPELL_OPTION_REQUIRED"));
    }
    if id == MOUTH && inscription(&option).is_none() {
        return Err(rule(
            "Задайте пароль и сообщение до 25 слов.",
            "INVALID_INSCRIPTION",
        ));
    }
    if id == MASK
        && (target.is_empty() || target == actor)
        && cmd["target_ids"].as_array().is_none_or(|a| a.len() <= 1)
    {
        return Ok(());
    }
    if !near(state, &actor, &target) || cmd["target_ids"].as_array().is_none_or(|a| a.len() != 1) {
        return Err(rule(
            "Подойдите к одному видимому жителю вне боя и пошагового режима.",
            "INVALID_SPELL_TARGET",
        ));
    }
    if id == MOUTH
        && !residents::nearby(state, &actor, &target).is_ok_and(residents::has_fixed_post)
    {
        return Err(rule(
            "Нужна табличка у неподвижного поста или прилавка. У прохожего её нет.",
            "MOUTH_REQUIRES_FIXED_POST",
        ));
    }
    if id == MOUTH && state[KEY]["mouths"][&target].is_object() {
        return Err(rule("Эта табличка уже зачарована.", "MOUTH_OCCUPIED"));
    }
    Ok(())
}
fn record(r: &mut Resolve<'_>, kind: &str, data: Value) {
    let mut source = r.command.clone();
    source["visibility"] = json!("gm_only");
    let event = crate::core::event_from(
        &source,
        EVENT,
        Some(json!({"schema_version":1,"policy_id":RULE,"kind":kind,"data":data})),
        Some(&json!([])),
    );
    r.events.push(event);
}
pub(super) fn cast(r: &mut Resolve<'_>, cast: &Cast) -> Flow {
    let id = cast.spell_id();
    let resident = &cast.command["target_ids"][0];
    let option = js::s(cast.command.get("spell_option"));
    if id == MOUTH {
        let (mode, word, text) = inscription(&option).ok_or_else(|| {
            rule::<crate::pause::Interrupt>("Проверьте надпись.", "INVALID_INSCRIPTION")
        })?;
        record(
            r,
            MOUTH,
            json!({"resident":resident,"word":word,"repeat":mode=="repeat","message":text,"owner":cast.actor_id}),
        );
        return Ok(());
    }
    let start = crate::world_clock::world_time_seconds(&r.state);
    let duration = if id == MASK { 3600. } else { 60. }
        * if cast.metamagic.contains("metamagic-extended") {
            2.
        } else {
            1.
        };
    let payload = json!({"condition":id,"spell_id":id,"effect_id":cast.effect_id,"duration":if id==MASK{"timed"}else{"concentration"},
 "source_actor":cast.actor_id,"save_dc":cast.spell_save_dc,"timing_version":2,"started_at_seconds":start,"expires_at_seconds":start+duration,
 "expiry_policy":sk_combat_content::combat_spells::DND_2014_TIMED_BUFF_EXPIRY_POLICY});
    r.push_ruled(
        &[crate::command::rules::rule_ids::CONDITIONS],
        "ConditionAdded",
        payload,
        json!([cast.actor_id]),
    );
    record(
        r,
        &id,
        json!({"effect":cast.effect_id,"resident":resident,"appearance":face(&option),"dc":cast.spell_save_dc}),
    );
    Ok(())
}
pub(crate) fn apply(state: &mut Value, event: &Event) {
    let p = &event.payload;
    let Some(actor) = event.actor_id.as_deref() else {
        return;
    };
    if p["schema_version"] != 1 || p["policy_id"] != RULE {
        return;
    }
    let data = &p["data"];
    let resident = js::s(data.get("resident"));
    match js::s(p.get("kind")).as_str() {
        MOUTH => state[KEY]["mouths"][&resident] = data.clone(),
        MASK | MIND => state[KEY]["actors"][actor][js::s(p.get("kind"))] = data.clone(),
        "inspect" => state[KEY]["actors"][actor][MASK]["checks"][&resident] = data.clone(),
        "probe" | "focus" => state[KEY]["actors"][actor][MIND] = data.clone(),
        "speak" => {
            state[KEY]["actors"][actor]["spoken"] = data.clone();
            if state[KEY]["mouths"][&resident]["repeat"] != true {
                state[KEY]["mouths"][&resident] = Value::Null
            }
        }
        _ => (),
    }
}
fn active<'a>(s: &'a Value, a: &str, id: &str) -> Option<&'a Value> {
    let item = &s[KEY]["actors"][a][id];
    let effect = item["effect"].as_str()?;
    if id == MIND && game::mechanics(s)["concentration"][a]["effect_id"] != effect {
        return None;
    }
    game::conditions(s, a)
        .iter()
        .any(|c| {
            c["source_actor"] == a
                && c["id"] == id
                && c["effect_id"] == effect
                && js::number(c.get("expires_at_seconds"))
                    > crate::world_clock::world_time_seconds(s)
        })
        .then_some(item)
}
fn thoughts(person: &Resident) -> (&'static str, &'static str) {
    let role = format!("{} {}", person.name, person.role).to_lowercase();
    if role.contains("весов") || role.contains("учётч") {
        ("Опять недостача. На этот раз ровно на вес мокрой верёвки…","Стыд за вчерашнее обвинение. Под весами лежит синяя накидка, в ней завёрнута сухая верёвка. Она могла бы оправдать грузчика.")
    } else if role.contains("приврат") {
        (
            "Если снова услышу два удара, сам выйду к воротам.",
            "Тревога из-за вчерашнего стука. Мальчишка с чужой караульной накидкой побежал к весам у склада.",
        )
    } else if role.contains("караул") || role.contains("страж") || role.contains("дозор")
    {
        ("Синяя накидка… У кого сегодня вторая смена?","Покоя не даёт пропажа накидки. Привратник Арне слышал два удара в дверь сразу после смены.")
    } else {
        ("Не забыть бы спросить, кто стучал у ворот.","Беспокойство за близких. В памяти два удара в дверь и шаги, затихающие на мокрой мостовой.")
    }
}
pub fn dialogue(s: &Value, a: &str, person: &Resident) -> Value {
    let id = person.id.as_str();
    let mut out = Value::Null;
    if !near(s, a, id) {
        return out;
    }
    if let Some(mask) = active(s, a, MASK) {
        let check = &mask["checks"][id];
        if check["success"] != true {
            out["appearance"] = mask["appearance"].clone()
        }
        out["mask"] = mask["appearance"].clone();
        out["inspection"] = check.clone();
    }
    if let Some(mind) = active(s, a, MIND) {
        out["focused"] = json!(mind["resident"] == id);
        if mind["resident"] == id {
            let (surface, deep) = thoughts(person);
            out["thought"] = json!(if mind["success"] == false {
                deep
            } else {
                surface
            });
            out["probe"] = mind["roll"].clone();
        }
    } else {
        let last = &s[KEY]["actors"][a][MIND];
        if last["resident"] == id && last["success"] == true {
            out["resisted"] = last["roll"].clone()
        }
    }
    let mouth = &s[KEY]["mouths"][id];
    if mouth.is_object() {
        out["plaque"] = json!(true);
        if mouth["owner"] == a {
            out["word"] = mouth["word"].clone()
        }
    }
    let spoken = &s[KEY]["actors"][a]["spoken"];
    if spoken["resident"] == id {
        out["spoken"] = spoken["message"].clone()
    }
    out
}
pub(crate) fn validate(v: &mut crate::validate::Validation<'_>) -> Step {
    if v.command["command_type"] != COMMAND {
        return Ok(());
    }
    let a = js::s(v.command.get("actor_id"));
    let id = js::s(v.command.get("resident_id"));
    let act = js::s(v.command.get("choice_id"));
    let s = v.state;
    let mask = active(s, &a, MASK);
    let mind = active(s, &a, MIND);
    let ok = near(s, &a, &id)
        && match act.as_str() {
            "inspect" => mask.is_some_and(|m| m["checks"][&id].is_null()),
            "dismiss" => mask.is_some(),
            "probe" => mind.is_some_and(|m| m["resident"] == id && m["roll"].is_null()),
            "focus" => mind.is_some_and(|m| m["resident"] != id),
            "end" => mind.is_some(),
            "bell" | "watch" => {
                s[KEY]["mouths"][&id]["word"] == act && !game::has_condition(s, &a, "silenced")
            }
            _ => false,
        };
    if !ok {
        return Err(rule(
            "Сейчас это действие недоступно. Проверьте собеседника, пароль и срок чар.",
            "RESIDENT_SPELL_UNAVAILABLE",
        ));
    }
    v.command["house_rule_id"] = json!(RULE);
    Ok(())
}
pub(crate) fn interact(r: &mut Resolve<'_>) -> Flow {
    let a = js::s(r.command.get("actor_id"));
    let id = js::s(r.command.get("resident_id"));
    let act = js::s(r.command.get("choice_id"));
    let mut data = r.state[KEY]["actors"][&a][if matches!(act.as_str(), "dismiss" | "inspect") {
        MASK
    } else {
        MIND
    }]
    .clone();
    match act.as_str() {
        "dismiss" => r.push_ruled(
            &[crate::command::rules::rule_ids::CONDITIONS],
            "ConditionRemoved",
            json!({"condition":MASK,"effect_id":data["effect"]}),
            json!([a]),
        ),
        "end" => super::common::end_concentration(r)?,
        "watch" | "bell" => record(
            r,
            "speak",
            json!({"resident":id,"message":r.state[KEY]["mouths"][&id]["message"]}),
        ),
        "focus" => {
            data["resident"] = json!(id);
            data["success"] = Value::Null;
            data["roll"] = Value::Null;
            record(r, "focus", data)
        }
        _ => {
            // Мирные жители без боевого листа используют обычные Мдр 10 и Инт 10.
            let roll = r.spell_roll(
                json!("1d20"),
                if act == "inspect" {
                    "investigation:disguise-self"
                } else {
                    "spell_save:detect-thoughts:wis"
                },
            )?;
            let success = js::number(roll.get("total")) >= js::number(data.get("dc"));
            data = json!({"resident":id,"dc":data["dc"],"roll":roll["total"],"success":success,"effect":data["effect"]});
            record(r, &act, data);
            if act == "probe" && success {
                super::common::end_concentration(r)?
            }
        }
    }
    if !matches!(act.as_str(), "end" | "bell" | "watch") {
        r.append_world_time_consequences(
            &r.command.clone(),
            Some(&json!(6)),
            Some(&json!("second")),
            Default::default(),
        )?;
    }
    Ok(())
}
