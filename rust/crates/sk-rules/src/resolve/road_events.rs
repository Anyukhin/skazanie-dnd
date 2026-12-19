//! Дорожные встречи отряда. Стоянки видны с дороги, но сведения и ответы
//! появляются лишь в пределах разговора. Выбор сохраняем вместе с текстом
//! исхода, чтобы поздняя правка реплик не меняла старые записи журнала.
use super::Resolve;
use crate::core::{command_with, event_from};
use crate::geometry::stormberg;
use crate::pause::{rule, Flow, Halt, Step};
use crate::validate::Validation;
use serde_json::{json, Value};
use sk_core::Event;

pub const COMMAND: &str = "AdvanceRoadEvent";
pub const EVENT: &str = "RoadEventAdvanced";
const KEY: &str = "road_events";
const POLICY: &str = "skazanie:astohan-road-v1";

struct Stop {
    id: &'static str,
    x: f64,
    z: f64,
    kind: &'static str,
    title: &'static str,
    intro: &'static str,
    examine: &'static str,
    clue: &'static str,
    answers: &'static [Answer],
}
struct Answer {
    id: &'static str,
    label: &'static str,
    result: &'static str,
    requires: Option<(&'static str, &'static str)>,
}
const fn answer(id: &'static str, label: &'static str, result: &'static str) -> Answer {
    Answer {
        id,
        label,
        result,
        requires: None,
    }
}

const STOPS: &[Stop] = &[
    Stop {
        id: "ash",
        x: 980.36,
        z: 186.50,
        kind: "caravan",
        title: "Две пошлины за одну телегу",
        intro: "Возчица мнёт в руке две квитанции. «До самой заставы одна подать, а этот в сером требует ещё одну». Сборщик уже отвязывает лошадь.",
        examine: "Сличить оттиски на квитанциях",
        clue: "На старой печати птица смотрит влево. На свежей — вправо. У сборщика на большом пальце синяя краска, а на поясе висит резная картофелина.",
        answers: &[
            answer(
                "expose",
                "Попросить сборщика показать печать",
                "Сборщик бросил печать и скрылся. Лошадь осталась в упряжи. Возчица зарисовала для вас примету подделки — птицу, глядящую вправо.",
            ),
            answer(
                "escort",
                "Увести обоз к заставе под охраной возчиков",
                "Возчики сомкнули телеги и увели лошадь. Сборщик успел спрятать печать. Без оттиска его сообщников будет трудно уличить.",
            ),
        ],
    },
    Stop {
        id: "lake",
        x: 1017.55,
        z: 343.73,
        kind: "caravan",
        title: "Попутчик в мокром плаще",
        intro: "Хозяин обоза велит мальчишке слезть с передка телеги. Тот твердит, что бежал из лесу и знает, как миновать разбойников. «А сапоги-то сухие», — бурчит хозяин.",
        examine: "Спросить, отчего плащ мокрый, а сапоги сухие",
        clue: "«Я прятался под мостками. Сапоги у меня за пазухой были». Из голенища сыплется сухая хвоя. На подоле плаща прилипли ряска и щепки.",
        answers: &[
            answer(
                "shelter",
                "Поручиться за беглеца и усадить его в телегу",
                "Беглец едет под защитой обоза. Он показал, как лесные дозорные отзывают своих — два коротких свиста и один длинный.",
            ),
            answer(
                "send",
                "Посоветовать ему дождаться дозора у воды",
                "Мальчишка ушёл к рыбакам. Хозяин отправил вперёд двух разведчиков и больше никого не берёт на козлы.",
            ),
        ],
    },
    Stop {
        id: "mill",
        x: 1229.94,
        z: 667.74,
        kind: "caravan",
        title: "Мука с синей меткой",
        intro: "Мельничиха и приказчик тянут в разные стороны один мешок. Она везёт муку в Митглайд, он требует отдать десятину в лесную караулку.",
        examine: "Осмотреть шов и печать на мешке",
        clue: "Верх мешка зашили заново. На заплате синяя птица клювом вправо. Приказчик прикрывает ладонью такую же птицу на своей грамоте.",
        answers: &[
            Answer {
                requires: Some(("ash", "expose")),
                ..answer(
                    "prove",
                    "Сопоставить печать с рисунком возчицы",
                    "Приказчика выдала поддельная печать. Мельничиха сохранила весь груз, а возчики забрали у него список тайников у брода.",
                )
            },
            answer(
                "unpick",
                "Помочь мельничихе распороть заплату",
                "Под заплатой нашлась старая бирка с именем хозяйки. Пока возчики разбирались, приказчик улизнул с бумагами. Мука доедет до Митглайда.",
            ),
            answer(
                "yield",
                "Поверить грамоте и отдать мешок",
                "Приказчик унёс муку к лесу. Мельничиха поехала дальше с неполным возом.",
            ),
        ],
    },
    Stop {
        id: "snare",
        x: 999.21,
        z: 561.57,
        kind: "forest",
        title: "Петля в папоротнике",
        intro: "Вдоль тропы тянется бечёвка. Двое за деревьями следят за вашими ногами.",
        examine: "Проследить, куда ведёт бечёвка",
        clue: "Петля затянется на первой лошади. Из кустов шипят: «Пропусти пеших. Ждём свист от старшего».",
        answers: &[
            Answer {
                requires: Some(("lake", "shelter")),
                ..answer(
                    "signal",
                    "Повторить свист беглеца",
                    "Дозорные приняли сигнал отбоя, смотали петлю и ушли. На тропе снова можно вести лошадей.",
                )
            },
            answer(
                "warn",
                "Отойти и предупредить встречных возчиков",
                "Караваны пойдут в обход. Ловушка осталась в лесу, но приманки здесь больше не ждут.",
            ),
            answer(
                "fight",
                "Вступить в бой с засадой",
                "Засада разбита. Возчики сняли петлю и нашли у дозорных записку с именем главаря у брода — Клин.",
            ),
        ],
    },
    Stop {
        id: "ford",
        x: 806.29,
        z: 567.15,
        kind: "forest",
        title: "Стража без знамени",
        intro: "Двое в разных мундирах требуют плату за проход. За ними кто-то тихо перекладывает мешки.",
        examine: "Потребовать назвать начальника караула",
        clue: "Один отвечает «сотник», другой — «атаман». Старший обрывает обоих. «Можете идти пешком. Обозы останутся у нас».",
        answers: &[
            Answer {
                requires: Some(("mill", "prove")),
                ..answer(
                    "cache",
                    "Перечислить тайники из списка приказчика",
                    "Разбойники бросились спасать добычу. Возчики вывели обозы и завалили входы в тайники.",
                )
            },
            Answer {
                requires: Some(("snare", "fight")),
                ..answer(
                    "name",
                    "Окликнуть Клина по имени и показать записку",
                    "Клин понял, что дозор не вернётся. В обмен на свободный уход его люди пропустили обозы и оставили мешки.",
                )
            },
            answer(
                "pass",
                "Принять предложение и пройти пешком",
                "Лжестража пропустила пеших. Возчикам пришлось оставить часть груза у брода.",
            ),
            answer(
                "fight",
                "Вступить в бой за обозы",
                "Разбойники у брода разбиты. Возчики забрали мешки и разобрали заграждение.",
            ),
        ],
    },
];

fn stop(id: &str) -> Option<&'static Stop> {
    STOPS.iter().find(|s| s.id == id)
}
pub fn site(id: &str) -> Option<Value> {
    stop(id).map(|s| json!({"x":s.x,"z":s.z}))
}

fn near(state: &Value, actor: &str, s: &Stop, radius: f64) -> bool {
    stormberg::near_road_event(state, actor, s.x, s.z, radius)
}
fn available<'a>(state: &'a Value, s: &'static Stop) -> impl Iterator<Item = &'static Answer> + 'a {
    s.answers.iter().filter(move |a| {
        a.requires
            .is_none_or(|(id, action)| state[KEY][id]["action"] == action)
    })
}
fn stage<'a>(state: &'a Value, s: &Stop) -> &'a str {
    state[KEY][s.id]["stage"].as_str().unwrap_or("start")
}

pub fn private_event(event: &Value) -> bool {
    matches!(
        event["event_type"].as_str(),
        Some(EVENT | super::road_fight::START | super::road_fight::FINISH)
    )
}

pub fn project(room: &mut Value, state: &Value, own: &[Value], viewer: &Value) {
    if let Some(fields) = room.as_object_mut() {
        fields.shift_remove(KEY);
        fields.shift_remove("road_fight");
        fields.shift_remove("road_survivors");
    }
    let Some(actor) = own
        .iter()
        .find(|v| *v == viewer)
        .or_else(|| own.first())
        .and_then(Value::as_str)
    else {
        return;
    };
    if !sk_scenario::protected_npcs::astohan_adventure(state)
        || sk_core::game::player_actor(state, actor).is_none()
        || sk_story::campaign_dialogues::awaits_departure(state, actor)
    {
        return;
    }
    let mut list = Vec::new();
    for s in STOPS {
        let phase = stage(state, s);
        if phase == "start" && !near(state, actor, s, 32.) {
            continue;
        }
        let mut choices = Vec::new();
        let close = phase != "done" && near(state, actor, s, 3.);
        if close {
            if phase == "start" {
                choices.push(json!({"id":"examine","label":s.examine}));
            } else {
                choices.extend(available(state, s).map(|a| json!({"id":a.id,"label":a.label})));
            }
        }
        let text = if phase == "start" {
            if close {
                s.intro
            } else {
                ""
            }
        } else {
            state[KEY][s.id]["text"].as_str().unwrap_or_default()
        };
        list.push(json!({"id":s.id,"site":site(s.id),"kind":s.kind,"title":s.title,"text":text,"stage":phase,"choices":choices}));
    }
    if !list.is_empty() {
        room[KEY] = Value::Array(list);
    }
}

fn current(state: &Value, command: &Value) -> Result<&'static Stop, Halt> {
    let unavailable = || {
        rule::<Halt>(
            "Подойдите к месту встречи и проверьте доступные ответы.",
            "ROAD_EVENT_UNAVAILABLE",
        )
    };
    let actor = command["actor_id"].as_str().unwrap_or_default();
    let s = stop(command["road_id"].as_str().unwrap_or_default()).ok_or_else(unavailable)?;
    let action = &command["road_action"];
    if !sk_scenario::protected_npcs::astohan_adventure(state) || !near(state, actor, s, 3.) {
        return Err(unavailable());
    }
    match stage(state, s) {
        "start" if action == "examine" => Ok(s),
        "examined" if available(state, s).any(|a| action == a.id) => Ok(s),
        _ => Err(unavailable()),
    }
}
pub(crate) fn validate(v: &mut Validation<'_>) -> Step {
    if v.command["command_type"] == COMMAND {
        current(v.state, &v.command)?;
        v.command["house_rule_id"] = json!(POLICY);
    }
    Ok(())
}

fn event(command: &Value, s: &Stop, action: &str) -> Value {
    let (previous, next, text) = if action == "examine" {
        ("start", "examined", s.clue)
    } else {
        (
            "examined",
            "done",
            s.answers
                .iter()
                .find(|a| a.id == action)
                .expect("проверенный ответ встречи")
                .result,
        )
    };
    let source = command_with(command, "visibility", json!("gm_only"));
    let payload = json!({"schema_version":1,"policy_id":POLICY,"previous":previous,
        "record":{"id":s.id,"stage":next,"action":action,"text":text}});
    let mut e = event_from(&source, EVENT, Some(payload), Some(&json!([])));
    e["event_schema_version"] = json!(1);
    e
}
pub(crate) fn victory_event(command: &Value, id: &str) -> Value {
    event(
        command,
        stop(id).expect("проверенная лесная встреча"),
        "fight",
    )
}

pub(super) fn advance(r: &mut Resolve<'_>) -> Flow {
    let s = current(&r.state, &r.command)?;
    let action = r.command["road_action"].as_str().unwrap_or_default();
    if action == "fight" {
        return super::road_fight::start(r);
    }
    r.events.push(event(&r.command, s, action));
    Ok(())
}

pub(crate) fn apply(state: &mut Value, event: &Event) {
    let p = &event.payload;
    let record = &p["record"];
    let Some(id) = record["id"].as_str() else {
        return;
    };
    let old = state[KEY][id]["stage"].as_str().unwrap_or("start");
    if p["schema_version"] != 1
        || p["policy_id"] != POLICY
        || p["previous"] != old
        || !matches!(
            (old, record["stage"].as_str()),
            ("start", Some("examined")) | ("examined", Some("done"))
        )
    {
        return;
    }
    // После отступления можно договориться. Закрытую встречу больше
    // не придётся восстанавливать вместе с ранеными противниками.
    if record["stage"] == "done" {
        if let Some(groups) = state
            .get_mut("road_survivors")
            .and_then(Value::as_object_mut)
        {
            groups.shift_remove(id);
        }
    }
    state[KEY][id] = record.clone();
}
