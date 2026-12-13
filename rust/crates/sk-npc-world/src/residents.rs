//! Местные жители новых кампаний. При первом визите берём уже готовую карту,
//! не меняем её геометрию, набор встреч или сценарных собеседников.
//! В журнал попадают сами профили и посты, replay не вызывает генератор.

use crate::common::{array, text};
use crate::npc_positioning::{apply_npc_world_event, plan_scene_npc_placement_events};
use serde_json::{json, Value};
use sk_core::hash;
use sk_geometry::world_map::world_location_by_id;

mod astohan;

pub const POLICY: &str = "skazanie:residents-v1";

/// Только на результате мастера создания, до нормализации первого снимка.
/// Уже расставленные герои и NPC пролога сохраняют свои клетки.
pub fn populate_new_campaign(state: &mut Value) {
    state["resident_policy_id"] = json!(POLICY);
    let residents = new_scene_residents(state);
    if residents.is_empty() {
        return;
    }
    let Some(npcs) = state["social"]["npcs"].as_array_mut() else { return };
    npcs.extend(residents);
    for (index, mut event) in plan_scene_npc_placement_events(state).into_iter().enumerate() {
        event["event_id"] = json!(format!("bootstrap-resident-{}", index + 1));
        state["npc_world"] = apply_npc_world_event(state.get("npc_world"), &event, &Value::Null);
    }
}

/// Профили для штатной команды UpsertNpcSocialProfile. При возвращении
/// не заменяем знакомых, даже если изменились обстановка или карта.
pub fn new_scene_residents(state: &Value) -> Vec<Value> {
    let scene = &state["scene"];
    let location_id = scene["location_id"].as_str().unwrap_or_default();
    if state["resident_policy_id"] != POLICY || location_id.is_empty() {
        return Vec::new();
    }
    let known = array(state["social"].get("npcs"));
    if known.iter().any(|npc| npc["location_id"] == location_id && array(npc.get("tags")).iter().any(|tag| tag == "resident")) {
        return Vec::new();
    }
    let concept = &state["campaignConcept"];
    let mut residents = if concept["world_template_id"] == "astohan-plains" {
        astohan::locals(location_id)
    } else {
        generated(state, location_id)
    };
    residents.retain_mut(|npc| {
        npc["location_id"] = json!(location_id);
        npc["location"] = scene["location"].clone();
        !known.iter().any(|other| other["id"] == npc["id"] || other["name"] == npc["name"])
            && state["npc_world"]["vitals"].get(npc["id"].as_str().unwrap_or_default()).is_none()
    });
    residents
}

struct Work {
    role: &'static str,
    activity: &'static str,
    appearance: &'static str,
    biography: &'static str,
    voice: &'static str,
    goal: &'static str,
    belief: &'static str,
}

impl Work {
    fn profile(&self, id: &str, name: &str, anchor: Option<&str>) -> Value {
        let mut tags = vec!["resident".to_string(), format!("activity:{}", self.activity), self.appearance.into()];
        if let Some(prop) = anchor {
            tags.push(format!("anchor:{prop}"));
        }
        let mut npc = json!({
            "id": format!("resident-{id}"), "name": name, "role": self.role, "public_summary": self.biography,
            "voice": self.voice, "goals": [self.goal], "beliefs": [self.belief], "known_fact_ids": [],
            "visibility": "gm_only", "reveal_on_presence": true, "available": true, "tags": tags,
        });
        npc["speech_profile"] = sk_social::npc_social::npc_speech_profile(&npc);
        npc
    }
}

const PORTER: Work = Work {
    role: "носильщик", activity: "carry", appearance: "male",
    biography: "Начинал посыльным. После первого разбитого груза сам вяжет стропы и просит расписку за каждый ящик.",
    voice: "Говорит быстро. О расстоянии судит по тому, сколько раз придётся остановиться с грузом.",
    goal: "Разнести тюки до смены караула", belief: "Кто принимает груз, тот и отвечает за него",
};
const COOK: Work = Work {
    role: "повариха", activity: "cook", appearance: "female",
    biography: "Кормила дорожную артель, пока у неё не появилась своя кухня. Узнаёт постоянных гостей по тому, что они оставляют на тарелке.",
    voice: "Говорит тепло и чуть насмешливо. Вспоминая человека, называет его любимое блюдо.",
    goal: "Оставить горячее для тех, кто задержался", belief: "На голодный желудок люди ссорятся зря",
};
const WATCH: Work = Work {
    role: "дозорная", activity: "watch", appearance: "female",
    biography: "В первый дозор заблудилась в тумане. Теперь записывает, откуда дует ветер, и проверяет каждую отметку на пути.",
    voice: "Говорит коротко. Отделяет то, что видела сама, от чужих рассказов.",
    goal: "Вовремя заметить неладное на подходе", belief: "За ложную тревогу тоже надо отвечать",
};
const MAKER: Work = Work {
    role: "мастер по ремонту", activity: "craft", appearance: "male",
    biography: "Унаследовал от матери набор инструментов. Чинит застёжки и петли, а за испорченную работу денег не берёт.",
    voice: "Говорит неторопливо, подбирая точное название каждой детали.",
    goal: "Закончить срочную починку", belief: "Мелкая поломка редко бывает одна",
};
const CLERK: Work = Work {
    role: "учётчица грузов", activity: "study", appearance: "female",
    biography: "Училась счёту в семейной лавке. После спора из-за недостачи завела собственную книгу приёмки.",
    voice: "Задаёт точные вопросы о количестве и сроках, за словом в карман не лезет.",
    goal: "Сверить приход с остатками", belief: "Даже у крошечной недостачи есть причина",
};
const FISHER: Work = Work {
    role: "рыбак", activity: "fish", appearance: "male",
    biography: "С детства ходил с отцом за рыбой. Ещё до рассвета разбирает сети и по зацепам узнаёт, куда течением снесло коряги.",
    voice: "Отвечает медленно, любит присказки о погоде.",
    goal: "Успеть залатать сеть до выхода", belief: "Кто умеет ждать, с пустыми руками не вернётся",
};
const GROWER: Work = Work {
    role: "садовница", activity: "tend", appearance: "female",
    biography: "Вырастила первую рассаду на подоконнике. Теперь отвечает за посадки и делится семенами с соседями.",
    voice: "Мягко расспрашивает о воде и почве, замечает мелкие перемены.",
    goal: "Уберечь молодые побеги", belief: "Семена лучше хранить у разных людей",
};
const TECH: Work = Work {
    role: "техник смены", activity: "craft", appearance: "male",
    biography: "До аварии работал на погрузке. Научился обслуживать насосы и различает неисправности на слух.",
    voice: "Говорит отрывисто, прислушивается к гулу оборудования.",
    goal: "Сдать смену без новых поломок", belief: "Любая система сначала подаёт знак",
};
const SCOUT: Work = Work {
    role: "следопыт", activity: "watch", appearance: "male",
    biography: "Когда-то заблудился со старой картой в руках. С тех пор проверяет тропы сам и наблюдает, какие следы остаются после дождя.",
    voice: "Сначала называет примету, затем объясняет, что она значит. Осторожен в догадках.",
    goal: "Найти обратную дорогу до темноты", belief: "Чернила на карте не поспевают за переменами на земле",
};

fn likes(activity: &str, asset: &str) -> bool {
    match activity {
        "cook" => matches!(asset, "kitchen_stove" | "bread_oven" | "cauldron" | "bar_counter" | "campfire" | "hearth_fire"),
        "fish" => matches!(asset, "fish_rack" | "fishing_nets" | "rowboat" | "mooring_post" | "fishing_crates"),
        "study" => matches!(asset, "writing_desk" | "scales_table" | "book_lectern" | "scroll_rack"),
        "tend" => matches!(asset, "town_well" | "well" | "flower_bed" | "flowers" | "planter" | "garden_bed"),
        "craft" => matches!(asset, "workbench" | "anvil" | "forge" | "millstone" | "cart"),
        "watch" => matches!(asset, "guard_brazier" | "signpost" | "notice_board" | "banner" | "campfire" | "lantern_post"),
        "carry" => matches!(asset, "crate" | "crate_stack" | "barrel" | "market_stall" | "sack" | "cart" | "grain_sacks"),
        _ => false,
    }
}

fn generated(state: &Value, id: &str) -> Vec<Value> {
    let map = &state["worldMap"];
    let place = world_location_by_id(Some(map), id).unwrap_or(&Value::Null);
    let about = |source: &Value, keys: &[&str]| keys.iter().map(|key| text(source.get(key), 1200)).collect::<Vec<_>>().join(" ").to_lowercase();
    let local = about(place, &["name", "summary", "history"]) + " " + &about(&state["scene"], &["location", "theme", "title"]);
    let here = |words: &[&str]| words.iter().any(|word| local.contains(word));
    if here(&["необитаем", "безлюд", "никого нет", "покинут", "заброшен", "вымерш", "опустел", "все погибли", "разорён", "разорен"]) {
        return Vec::new();
    }
    let history = about(&state["campaignConcept"], &["era", "genre", "preset", "worldHistory", "worldSummary"]);
    let tech = ["современн", "космическ", "постапок", "кибер", "орбитальн", "будущ", "электрич"].iter().any(|word| history.contains(word) || local.contains(word));
    let craft = if tech { &TECH } else { &MAKER };
    let kind = place["kind"].as_str().unwrap_or_default();
    let (pool, count): (Vec<&Work>, usize) = match kind {
        "port" if !tech => (vec![&FISHER, &PORTER, &CLERK, &COOK, craft], 3),
        "port" | "capital" | "city" | "town" => (vec![&PORTER, &CLERK, craft, &COOK, &WATCH], 3),
        "village" => (vec![&GROWER, craft, &COOK, &PORTER], 2),
        "fortress" => (vec![&WATCH, &COOK, &CLERK, craft], 2),
        _ if here(&["трактир", "таверн", "постоялый двор"]) => (vec![&COOK, &PORTER], 2),
        _ if here(&["лагерь", "стоянк", "переправ", "застав", "кемпинг"]) => (vec![&SCOUT, &WATCH], 1),
        _ if here(&["станци", "маяк", "мастерск"]) => (vec![craft], 1),
        _ if here(&["рыбац", "рыболов"]) => (vec![&FISHER], 1),
        // В описании руин нередко упоминается старое поселение. Горожане
        // туда не возвращаются из-за одного слова в истории.
        "ruin" | "wilds" | "dungeon" => return Vec::new(),
        _ if here(&["деревн", "посёл", "поселок", "поселение", "village", "settlement"]) => (vec![craft, &COOK, &GROWER], 2),
        _ => return Vec::new(),
    };
    let seed = format!("{}\0{id}\0{local}\0{history}", text(map.get("seed"), 200));
    let props = array(state["scene"]["map"].get("props"));
    let post = |work: &Work| props.iter().filter(|prop| likes(work.activity, prop["assetId"].as_str().unwrap_or_default()))
        .filter_map(|prop| prop["id"].as_str()).find(|id| !id.is_empty() && id.encode_utf16().count() <= 53);
    let mut choices: Vec<_> = pool.into_iter().map(|work| {
        let digest = hash::sha256(format!("{seed}\0{}", work.role).as_bytes());
        (work, post(work), digest)
    }).collect();
    choices.sort_by_key(|(_, anchor, digest)| (anchor.is_none(), *digest));
    let mut residents: Vec<Value> = Vec::new();
    for (work, anchor, digest) in choices.into_iter().take(count) {
        let names = if work.appearance == "female" {
            ["Тея", "Эльна", "Сива", "Яна", "Лика", "Эмма", "Дара", "Марла", "Ника", "Ирма", "Тара", "Айла"]
        } else {
            ["Горн", "Ян", "Эрик", "Дан", "Марк", "Лис", "Гарт", "Эван", "Рей", "Леон", "Алан", "Рен"]
        };
        let families = ["Крон", "Ларс", "Фальк", "Вейн", "Бриг", "Сед", "Ким", "Соль", "Лин", "Орт", "Фенн", "Дорн"];
        let known = array(state["social"].get("npcs"));
        let Some(name) = (0..families.len()).map(|offset| {
            format!("{} {}", names[digest[0] as usize % names.len()], families[(digest[1] as usize + offset) % families.len()])
        }).find(|name| !known.iter().chain(&residents).any(|npc| npc["name"] == *name)) else { continue };
        let key = hash::sha256_hex(format!("{id}\0{}", work.role).as_bytes());
        let mut profile = work.profile(&key[..16], &name, anchor);
        let habits = [
            "По вечерам вырезает из щепок крошечные фигурки.",
            "Знает несколько старых дорожных песен и вечно путает последние куплеты.",
            "Собирает письма от родных и перечитывает их в свободную минуту.",
            "Каждый день откладывает мелочь на путешествие.",
            "Носит на шнурке медное колечко в память о доме.",
            "По утрам делит завтрак с бездомной собакой.",
        ];
        let habit = habits[digest[2] as usize % habits.len()];
        profile["public_summary"] = json!(format!("{} {habit}", work.biography));
        residents.push(profile);
    }
    residents
}
