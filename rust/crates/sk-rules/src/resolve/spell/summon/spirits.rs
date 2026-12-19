//! Блоки духов из TCE и FTD. Форма берётся из проверенного spell_option.
//! В журнал попадает уже вычисленный блок, поэтому replay не зависит от каталога.
use serde_json::{json, Value};

pub(super) fn definition(id: &str, form: &str, slot: i64, dc: i64) -> Option<Value> {
    let (kind, size, armor, hp, speed, scores) = match id {
        "summon-beast" => (
            "beast",
            "small",
            11,
            (if form == "air" { 20 } else { 30 }) + 5 * (slot - 2),
            if form == "air" { 60 } else { 30 },
            [18, 11, 16, 4, 14, 5],
        ),
        "summon-undead" => (
            "undead",
            "medium",
            11,
            (if form == "skeletal" { 20 } else { 30 }) + 10 * (slot - 3),
            if form == "ghostly" { 40 } else { 30 },
            [12, 16, 15, 4, 10, 9],
        ),
        "summon-shadowspawn" => ("monstrosity", "medium", 11, 35 + 15 * (slot - 3), 40, [13, 16, 15, 4, 10, 16]),
        "summon-fey" => ("fey", "small", 12, 30 + 10 * (slot - 3), 40, [13, 16, 14, 14, 11, 16]),
        "summon-aberration" => ("aberration", "medium", 11, 40 + 10 * (slot - 4), 30, [16, 10, 15, 16, 10, 6]),
        "summon-construct" => ("construct", "medium", 13, 40 + 15 * (slot - 4), 30, [18, 10, 18, 14, 11, 5]),
        "summon-elemental" => ("elemental", "medium", 11, 50 + 10 * (slot - 4), 40, [18, 15, 17, 4, 10, 16]),
        "summon-draconic-spirit" => ("dragon", "large", 14, 50 + 10 * (slot - 5), 60, [19, 14, 17, 10, 14, 14]),
        "summon-celestial" => (
            "celestial",
            "large",
            if form == "defender" { 13 } else { 11 },
            40 + 10 * (slot - 5),
            40,
            [16, 14, 16, 10, 14, 16],
        ),
        "summon-fiend" => (
            "fiend",
            "large",
            12,
            (match form {
                "demon" => 50,
                "devil" => 40,
                _ => 60,
            }) + 15 * (slot - 6),
            40,
            [13, 16, 15, 10, 10, 16],
        ),
        _ => return None,
    };
    let (name, attack, dice, bonus, damage, range) = match (kind, form) {
        ("beast", "land" | "air" | "water") => ("Дух зверя", "Растерзание", "1d8", 4, "piercing", 5),
        ("undead", "skeletal") => ("Дух скелета", "Могильный болт", "2d4", 3, "necrotic", 150),
        ("undead", "ghostly") => ("Дух призрака", "Смертельное прикосновение", "1d8", 3, "necrotic", 5),
        ("undead", "putrid") => ("Гнилой дух", "Гниющие когти", "1d6", 3, "slashing", 5),
        ("monstrosity", "fury" | "despair" | "fear") => ("Дух тени", "Леденящее раздирание", "1d12", 3, "cold", 5),
        ("fey", "fuming" | "mirthful" | "tricksy") => ("Дух феи", "Короткий меч", "1d6", 3, "piercing", 5),
        ("aberration", "beholder") => ("Дух бехолдера", "Луч из глаз", "1d8", 3, "psychic", 150),
        ("aberration", "slaad") => ("Дух слаада", "Когти", "1d10", 3, "slashing", 5),
        ("aberration", "star-spawn") => ("Дух звёздного порождения", "Психический удар", "1d8", 3, "psychic", 5),
        ("construct", "clay" | "metal" | "stone") => ("Дух конструкта", "Удар", "1d8", 4, "bludgeoning", 5),
        ("elemental", "air" | "water" | "earth" | "fire") => {
            ("Дух стихии", "Удар", "1d10", 4, if form == "fire" { "fire" } else { "bludgeoning" }, 5)
        }
        ("dragon", "chromatic" | "metallic" | "gem") => ("Дух дракона", "Раздирание", "1d6", 4, "piercing", 10),
        ("celestial", "avenger") => ("Небожитель-мститель", "Сияющий лук", "2d6", 2, "radiant", 600),
        ("celestial", "defender") => ("Небожитель-защитник", "Сияющая булава", "1d10", 3, "radiant", 5),
        ("fiend", "demon") => ("Дух демона", "Укус", "1d12", 3, "necrotic", 5),
        ("fiend", "devil") => ("Дух дьявола", "Метание пламени", "2d6", 3, "fire", 150),
        ("fiend", "yugoloth") => ("Дух юголота", "Когти", "1d8", 3, "slashing", 5),
        _ => return None,
    };
    let [str_, dex, con, int, wis, cha] = scores;
    let mut block = json!({
        "name":name, "size":size, "hp":hp, "armor":armor+slot, "speed":speed,
        "abilities":{"str":str_, "dex":dex,"con":con,"int":int,"wis":wis,"cha":cha},
        "attackName":attack, "damage":format!("{dice}+{}",bonus+slot), "range":range, "damageType":damage,
        "creature_type":kind, "spirit_form":form, "spirit_slot":slot,
        "senses":{"darkvision_ft":if kind == "monstrosity" {120} else {60}},
    });
    match kind {
        "beast" if form != "air" => block["traits"] = json!(["pack-tactics"]),
        "undead" => {
            block["damage_immunities"] = json!(["necrotic", "poison"]);
            block["condition_immunities"] = json!(["poisoned", "paralyzed", "frightened", "exhaustion"]);
            if form == "ghostly" {
                block["on_hit"] = json!({"save_ability":"wis","save_dc":dc,"condition":"frightened","duration":"until-own-turn-end"});
            }
        }
        "monstrosity" => {
            block["damage_resistances"] = json!(["necrotic"]);
            block["condition_immunities"] = json!(["frightened"]);
        }
        "fey" => {
            block["condition_immunities"] = json!(["charmed"]);
            block["on_hit"] = json!({"damage_expression":"1d6","damage_type":"force"});
        }
        "aberration" => {
            block["damage_immunities"] = json!(["psychic"]);
            if form == "slaad" {
                block["on_hit"] = json!({"condition":"healing-blocked","duration":"until-source-next-turn"});
            }
        }
        "construct" => {
            block["damage_resistances"] = json!(["poison"]);
            block["condition_immunities"] = json!([
                "frightened",
                "exhaustion",
                "incapacitated",
                "petrified",
                "poisoned",
                "charmed",
                "paralyzed"
            ]);
        }
        "elemental" => {
            block["damage_immunities"] = if form == "fire" { json!(["poison", "fire"]) } else { json!(["poison"]) };
            block["damage_resistances"] = match form {
                "air" => json!(["thunder", "lightning"]),
                "water" => json!(["acid"]),
                "earth" => json!(["piercing", "slashing"]),
                _ => json!([]),
            };
            block["condition_immunities"] = json!(["petrified", "poisoned", "paralyzed", "exhaustion"]);
        }
        "dragon" => {
            block["senses"]["blindsight_ft"] = json!(30);
            block["damage_resistances"] = if form == "gem" {
                json!(["thunder", "radiant", "necrotic", "psychic", "force"])
            } else {
                json!(["acid", "fire", "cold", "lightning", "poison"])
            };
            block["condition_immunities"] = json!(["poisoned", "charmed", "frightened"]);
        }
        "celestial" => {
            block["damage_resistances"] = json!(["radiant"]);
            block["condition_immunities"] = json!(["charmed", "frightened"]);
        }
        "fiend" => {
            block["damage_resistances"] = json!(["fire"]);
            block["damage_immunities"] = json!(["poison"]);
            block["condition_immunities"] = json!(["poisoned"]);
        }
        _ => {}
    }
    Some(block)
}

// При расстановке группы недостаточно проверить только клетку, выбранную
// игроком. Кольцо вокруг неё может выйти за дальность или за стену.
pub(super) struct Placement<'a> {
    state: &'a Value,
    caster: &'a str,
    origins: Vec<sk_geometry::Point>,
    range: f64,
    scene: crate::tactical_geometry::Scene<'a>,
    sight: Option<crate::tactical_geometry::Scene<'a>>,
}

impl<'a> Placement<'a> {
    pub(super) fn new(state: &'a Value, caster: &'a str, range: f64, requires_sight: bool) -> Self {
        use crate::tactical_geometry::{actor_footprint_cells_at, Scene};
        Self {
            state,
            caster,
            range,
            origins: actor_footprint_cells_at(state, caster, None),
            scene: Scene::new(state),
            sight: requires_sight.then(|| Scene::for_sight(state)),
        }
    }

    pub(super) fn allows(&self, spot: sk_geometry::Point) -> bool {
        use crate::tactical_geometry::{key_of, trajectory_details_in};
        if let Some(sight) = &self.sight {
            if !self.scene.cells().get(&key_of(spot)).is_some_and(|cell| cell["revealed"] == true)
                || crate::spells::field::blind(self.state, self.caster)
                || crate::spells::field::obscured_to(self.state, self.caster, spot)
                || !crate::spells::illumination::can_see_in_dark_zone(self.state, self.caster, spot)
                || !self.origins.iter().any(|from| !trajectory_details_in(sight, *from, spot).blocked)
            {
                return false;
            }
        }
        self.origins.iter().any(|from| {
            (from.x - spot.x).abs().max((from.y - spot.y).abs()) * 5.0 <= self.range && !trajectory_details_in(&self.scene, *from, spot).blocked
        })
    }
}
