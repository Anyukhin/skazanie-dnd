//! География нового «Своего мира». Только при создании, до записи пролога.
//! Результат — обычный источник для нормализатора карты. У загрузки и replay
//! нет зависимости ни от этого генератора, ни от исходного текста истории.

use super::{clean, list, lower, seeded_index, world_text};
use serde_json::{json, Map, Value};
use sk_core::{js, re, text};

fn biome(description: &str) -> Option<&'static str> {
    let value = lower(description);
    let has = |parts: &[&str]| parts.iter().any(|part| value.contains(part));
    if has(&["болот", "топи", "трясин", "затоплен"]) {
        Some("marsh")
    } else if value == "порт" || has(&["морск", "моря", "море", "побереж", "портов", "порт ", "гаван", "маяк", "остров", "прибреж", "фьорд"]) {
        Some("coast")
    } else if has(&["пустын", "бархан", "песчан", "оазис"]) {
        Some("desert")
    } else if has(&["пустош", "постапок", "разломанной трассы", "орбитальн"]) {
        Some("wastes")
    } else if has(&["горн", "горах", "горы", "перевал", "скал", "руднич", "шахт", "подземн"]) {
        Some("mountains")
    } else if value == "лес" || has(&["лесн", "лесу", "леса", "лес ", "чащ", "рощ", "бору", "тайг"]) {
        Some("forest")
    } else if has(&["снеж", "тундр", "ледян", "льд", "арктик", "север"]) {
        Some("tundra")
    } else if has(&["степ", "равнин", "поля", "луг", "переправ"]) {
        Some("plains")
    } else {
        None
    }
}

fn place_kind(description: &str) -> Option<&'static str> {
    let s = lower(description);
    [
        ("port", &["порт", "гаван", "пристань"][..]),
        ("fortress", &["крепост", "замок", "застав", "цитадел"]),
        ("ruin", &["руин", "развалин", "заброшен"]),
        ("capital", &["столиц"]),
        ("town", &["городок", "городка", "посад", "поселение"]),
        ("city", &["город", "район", "квартал", "мегаполис"]),
        ("village", &["деревн", "посёл", "поселок", "село", "хутор"]),
        ("dungeon", &["пещер", "склеп", "подземель", "шахт"]),
        ("landmark", &["маяк", "мост", "монастыр", "скит", "переправ", "стоянк", "станци", "башн", "таверн", "трактир"]),
        ("wilds", &["лес", "роща", "чаща", "пустын", "болот", "тундр", "перевал", "пустош"]),
    ].into_iter().find(|(_, words)| s.split(|c: char| !c.is_alphabetic()).any(|token| words.iter().any(|word| token.starts_with(word)))).map(|(kind, _)| kind)
}

/// Нужен именно топоним, а не любое имя из фразы. Английские идентификаторы,
/// имена NPC и произвольный текст в кавычках сами по себе мест не создают.
fn named_places(story: &str, start: &str) -> Vec<(String, &'static str)> {
    let pattern = re!(r"(?:^|[^А-Яа-яЁё-])((?i:город|деревня|село|посёлок|крепость|замок|порт|пристань|столица|башня|маяк|монастырь|лес|руины|станция))\s+(?:«([А-ЯЁ][А-Яа-яЁё -]{1,48})»|([А-ЯЁ][а-яё-]{2,30}(?:\s+[А-ЯЁ][а-яё-]{2,30})?))");
    let mut result = Vec::new();
    for parts in pattern.captures_iter(story).flatten() {
        let Some(name) = parts.get(2).or_else(|| parts.get(3)) else { continue };
        let name = name.as_str().trim();
        if lower(start).contains(&lower(name)) || result.iter().any(|(other, _)| other == name) {
            continue;
        }
        if let Some(kind) = place_kind(&parts[1]) {
            result.push((name.to_owned(), kind));
        }
        if result.len() >= 6 {
            break;
        }
    }
    result
}

/// Зацепка остаётся вопросом. Никаких ответов на загадку, новых противников
/// или выданных за свершившийся факт слухов в записи места.
fn question(hook: &str) -> &'static str {
    let hook = lower(hook);
    let has = |words: &[&str]| words.iter().any(|word| hook.contains(word));
    if has(&["пропа", "исчез", "розыск", "вернул"]) {
        "Кто ещё был в пути в день исчезновения?"
    } else if has(&["долг", "подлог", "наслед", "суд", "печат", "документ"]) {
        "У кого могла сохраниться вторая копия старой записи?"
    } else if has(&["засух", "эпидеми", "болезн", "осад", "переселен"]) {
        "Куда ушли последние запасы и когда ждать следующую поставку?"
    } else if has(&["контрабанд", "обоз", "караван", "торгов", "груз"]) {
        "Что везли по этой дороге и кто принимал груз?"
    } else {
        "Что слышали об этом в соседних местах?"
    }
}

fn region_name(seed: &str, biome: &str, index: usize) -> String {
    let names = ["Янтарные", "Дымные", "Синие", "Лунные", "Серые", "Медные", "Тихие", "Белые"];
    let noun = match biome {
        "mountains" => "кряжи",
        "forest" => "леса",
        "coast" => "берега",
        "marsh" => "топи",
        "tundra" => "льды",
        "desert" => "барханы",
        "wastes" => "пустоши",
        _ => "равнины",
    };
    format!("{} {noun}", names[(seeded_index(seed, "regions", names.len()) + index) % names.len()])
}

fn place_names(seed: &str, industrial: bool, orbital: bool) -> Vec<String> {
    let roots = if orbital {
        ["Надир", "Гамма", "Меридиан", "Полюс", "Лира", "Перигей", "Кварц", "Атлас", "Цефей", "Горизонт", "Титан", "Зенит"]
    } else if industrial {
        ["Речной", "Южный узел", "Маячный", "Старый док", "Кедровый", "Пятый участок", "Рудный", "Высокий", "Красный Яр", "Шестая линия", "Новый мост", "Каскад"]
    } else {
        ["Вей", "Лир", "Таль", "Бел", "Ив", "Стор", "Зор", "Кер", "Рат", "Выш", "Вяз", "Рун"]
    };
    let endings = ["мар", "ен", "вик", "мир", "аль", "бург", "град", "гольм", "ин", "ово"];
    let mut names = Vec::new();
    for (i, root) in roots.iter().enumerate() {
        let suffix = seeded_index(seed, &format!("name-{i}"), endings.len());
        let name = if orbital {
            format!("{root}-{}", suffix + 1)
        } else if industrial {
            root.to_string()
        } else {
            format!("{root}{}", endings[suffix])
        };
        names.insert(seeded_index(seed, &format!("order-{i}"), i + 1), name);
    }
    names
}

fn description(kind: &str, biome: &str) -> &'static str {
    match kind {
        "city" | "capital" => "Здесь сходятся торговые пути. На рынке можно услышать вести со всего края.",
        "port" => "У причалов узнают, какие суда пришли и кого из пассажиров ждут на берегу.",
        "village" => "Местные жители помнят путников, которые ночевали здесь по дороге.",
        "town" => "Перевалочный пункт для тех, кто везёт грузы между поселениями.",
        "fortress" => "Отсюда видны подступы к укреплениям и окрестные дороги.",
        "ruin" => "По остаткам построек ещё можно проследить границу старого поселения.",
        _ => match biome {
            "mountains" => "Скальная тропа над глубоким ущельем.",
            "forest" => "Старая тропа уходит под своды леса.",
            "coast" => "С края мыса далеко видна береговая линия.",
            "desert" => "За грядой барханов прячется сухое русло.",
            "marsh" => "Короткий путь по настилам между островками суши.",
            "tundra" => "Низкие каменные гряды дают укрытие от ветра.",
            "wastes" => "Край пустоши, где ещё видны старые путевые знаки.",
            _ => "Открытое место на пересечении старых дорог.",
        },
    }
}

/// Сохраняем даже неполный набор названных регионов. Иначе нормализатор
/// заменит один или два края целиком и старт потеряет заявленный климат.
fn complete_regions(source: &mut Value, seed: &str) {
    let mut regions: Vec<_> = list(source.get("regions")).iter().take(12).filter(|r| !clean(r.get("name"), 100).is_empty()).cloned().collect();
    if !(1..3).contains(&regions.len()) {
        return;
    }
    for (biome, x, y) in [("forest", 235, 185), ("mountains", 760, 155), ("plains", 515, 330)] {
        if !regions.iter().any(|region| region["biome"] == biome) {
            regions.push(json!({"name": region_name(seed, biome, regions.len()), "biome": biome, "x": x, "y": y, "radius": 205}));
        }
        if regions.len() == 3 {
            break;
        }
    }
    source["regions"] = json!(regions);
}

/// Две ближайшие развилки в пределах короткого перехода. Внешние края получают по
/// поселению и второй точке. Стороны света и дополнительные пути меняются
/// вместе с сидом. Расстояния считает общий нормализатор карты.
fn generate(seed: &str, scene: &Value, story: &str, setting: &str, hook: &str) -> Value {
    let start = clean(scene.get("location"), 120);
    let theme = clean(scene.get("theme"), 120);
    let kind = place_kind(&start).or_else(|| place_kind(&theme)).unwrap_or("landmark");
    let orbital = text::test(re!(r"орбитальн|космическ|звёздн|звездн", "i"), setting);
    let industrial = text::test(re!(r"современн|постапок|нуар|кибер|будущ", "i"), setting);
    let climate = biome(&start).or_else(|| biome(&theme)).or_else(|| biome(setting)).unwrap_or("plains");
    let mut biomes = vec![climate];
    let belt = match climate {
        "wastes" | "desert" => ["mountains", "desert", "wastes", "plains", "coast"],
        "tundra" => ["mountains", "forest", "coast", "plains", "tundra"],
        _ => ["mountains", "forest", "coast", "plains", "marsh"],
    };
    for candidate in belt {
        if !biomes.contains(&candidate) && biomes.len() < 5 {
            biomes.push(candidate);
        }
    }
    for i in 1..4 {
        biomes.swap(i, i + seeded_index(seed, &format!("biome-{i}"), 5 - i));
    }
    let jitter = |field: &str, i: usize, range: i32| {
        seeded_index(seed, &format!("{field}-{i}"), (range * 2 + 1) as usize) as i32 - range
    };
    let mut regions = Vec::new();
    let mut sites = Vec::new();
    let mut links = vec![(0, 1), (0, 2)];
    let mut add_region = |i: usize, x, y| {
        regions.push(json!({"id": format!("region-{i}"), "name": region_name(seed, biomes[i], i),
            "biome": biomes[i], "x": x, "y": y, "radius": if i == 0 { 230 } else { 205 }}));
    };
    let (cx, cy) = (500 + jitter("centre-x", 0, 45), 320 + jitter("centre-y", 0, 46));
    add_region(0, cx, cy);
    sites.push((cx, cy, 0, kind));
    sites.push((cx - 91, cy + jitter("road", 1, 50), 0, if kind == "port" { "port" } else { "town" }));
    sites.push((cx + 91, cy + jitter("road", 2, 50), 0, if kind == "city" { "village" } else { "city" }));
    for (corner, (dx, dy)) in [(-1, -1), (1, -1), (1, 1), (-1, 1)].into_iter().enumerate() {
        let i = corner + 1;
        let x = 500 + dx * (285 + jitter("x", i, 35));
        let y = 320 + dy * (150 + jitter("y", i, 45));
        add_region(i, x, y);
        let hub = sites.len();
        let (hub_kind, far_kind) = match biomes[i] {
            "coast" => ("port", "landmark"),
            "mountains" => ("fortress", "dungeon"),
            "forest" | "marsh" => ("village", "wilds"),
            "wastes" | "desert" => ("town", "ruin"),
            _ => ("city", "landmark"),
        };
        sites.push((x - dx * 32, y + jitter("hub", i, 38), i, hub_kind));
        sites.push((x + dx * 74, y + jitter("landmark", i, 60), i, far_kind));
        links.push((if dx < 0 { 1 } else { 2 }, hub));
        links.push((hub, hub + 1));
    }
    // Петли через соседние области позволяют обойти стартовую точку.
    for (i, edge) in [(3, 5), (6, 8), (7, 9), (10, 4)].into_iter().enumerate() {
        if i != seeded_index(seed, "gap", 4) {
            links.push(edge);
        }
    }
    let named = named_places(story, &start);
    let mut assigned = vec![None; sites.len()];
    assigned[0] = Some((start.clone(), kind));
    for (name, kind) in &named {
        let available = (1..sites.len()).filter(|&i| assigned[i].is_none());
        let best = available.min_by_key(|&i| {
            let (_, _, region, default_kind) = sites[i];
            match *kind {
                "port" if biomes[region] != "coast" => 2,
                "wilds" if biomes[region] != "forest" => 2,
                "city" | "town" | "village" | "capital" if i <= 2 => 0,
                _ if *kind == default_kind => 0,
                _ => 1,
            }
        });
        if let Some(i) = best {
            assigned[i] = Some((name.clone(), *kind));
        }
    }
    let mut locations = Vec::new();
    let mut names = place_names(seed, industrial, orbital).into_iter().filter(|name|
        lower(name) != lower(&start) && !named.iter().any(|(explicit, _)| lower(explicit) == lower(name))
    );
    for (index, (x, y, region, default_kind)) in sites.iter().copied().enumerate() {
        let (name, kind) = assigned[index].take().unwrap_or_else(|| {
            (names.next().expect("на 11 мест есть 12 разных имён"), default_kind)
        });
        let summary = if index == 0 { "Здесь начинается история отряда." } else { description(kind, biomes[region]) };
        locations.push(json!({"id": format!("location-{}", index + 1), "name": name, "kind": kind, "x": x, "y": y,
            "regionId": regions[region]["id"], "summary": summary, "known": true, "visited": index == 0}));
    }
    let a = js::s(locations[1].get("name"));
    let b = js::s(locations[2].get("name"));
    let clue = question(hook);
    locations[0]["storyHooks"] = json!([format!("На западе — «{a}», на востоке — «{b}».")]);
    locations[1]["storyHooks"] = json!([clue]);
    locations[2]["storyHooks"] = json!([format!("Сравнить здешние рассказы с тем, что говорят на западе. Оттуда ведёт путь через «{a}».")]);
    let mut routes = Vec::new();
    for (from, to) in links {
        let biome = biomes[sites[to].2];
        let kind = if locations[from]["kind"] == "port" && locations[to]["kind"] == "port" {
            "sea"
        } else if from == 0 && to == 1 && text::test(re!(r"речн|рек[аиу]|переправ|паром", "i"), &start) {
            "river"
        } else if biome == "mountains" {
            "pass"
        } else if matches!(biome, "forest" | "marsh") {
            "trail"
        } else {
            "road"
        };
        routes.push(json!({"from":locations[from]["id"], "to":locations[to]["id"], "kind": kind, "discovered":true}));
    }
    json!({"regions":regions,"locations":locations,"routes":routes,"routesComplete":true})
}

pub(super) fn prepare(opening: &mut Value, world: &Map<String, Value>, seed: &str, local: bool) {
    let source = &mut opening["worldMap"];
    if list(source.get("locations")).iter().take(40).any(|place| !clean(place.get("name"), 120).is_empty()) {
        complete_regions(source, seed);
        return;
    }
    // Из названий берём только уже прочитанное игроком. Ни тайны, ни
    // служебные сведения из задания модели в географию не попадают.
    let narration = js::s(opening.get("openingNarration"));
    let story = format!("{narration}\n{}", js::s(opening.get("worldHistory")));
    let scene = &opening["scene"];
    let hook = js::s(opening.get("hook"));
    let setting = format!("{} {} {} {} {}", world_text(world, "preset"), world_text(world, "era"),
        world_text(world, "genre"), world_text(world, "premise"), js::s(scene.get("theme")));
    let map_seed = format!("{seed}\0{story}\0{hook}");
    let map = generate(&map_seed, scene, &story, &setting, &hook);
    if local {
        let west = js::s(map["locations"][1].get("name"));
        let east = js::s(map["locations"][2].get("name"));
        let history = js::s(opening.get("worldHistory"));
        opening["worldHistory"] = json!(format!("{history} Издавна здешний путь связывает «{west}» и «{east}»."));
        opening["openingNarration"] = json!(format!("{narration}\n\nОтсюда расходятся два пути. На западе — «{west}», на востоке — «{east}»."));
    }
    // Без исходных узлов ссылка из неполного ответа не имеет адресата.
    // Она не должна случайно выбрать второй узел нового графа вместо старта.
    if let Some(scene) = opening["scene"].as_object_mut() {
        scene.shift_remove("locationId");
    }
    let source = &mut opening["worldMap"];
    // У регионов без единого места нет привязки к географии нового графа.
    // Унаследовав их координаты, можно получить морской порт среди гор.
    for key in ["regions", "locations", "routes", "routesComplete"] {
        source[key] = map[key].clone();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sk_geometry::world_map::{create_campaign_world_map, reconcile_world_map};
    use std::collections::BTreeSet;

    #[test]
    fn generated_roads_stay_connected_and_survive_reconciliation() {
        for i in 0..64 {
            let seed = format!("world-{i}");
            let start = ["Лесная деревня", "Крепость на перевале", "Порт", "Пустыня", "Снежная равнина", "Болотный скит"][i % 6];
            let scene = json!({"location":start});
            let source = generate(&seed, &scene, "", "", "");
            let map = create_campaign_world_map(&json!({"source":source, "seed":seed, "startingLocation":start})).unwrap();
            let locations = list(map.get("locations"));
            let routes = list(map.get("routes"));
            let mut seen = BTreeSet::from([map["currentLocationId"].as_str().unwrap()]);
            loop {
                let before = seen.len();
                for route in routes {
                    let a = route["from"].as_str().unwrap();
                    let b = route["to"].as_str().unwrap();
                    if seen.contains(a) || seen.contains(b) {
                        seen.extend([a,b]);
                    }
                }
                if seen.len() == before { break; }
            }
            assert_eq!(seen.len(), locations.len());
            for (i, a) in locations.iter().enumerate() {
                for b in &locations[..i] {
                    let delta = |axis: &str| a[axis].as_f64().unwrap() - b[axis].as_f64().unwrap();
                    assert!(delta("x").hypot(delta("y")) >= 70.0, "{seed}: {a} и {b}");
                    assert_ne!(a["name"], b["name"]);
                }
            }
            let next = reconcile_world_map(Some(&map), &json!({"currentLocation":start, "currentLocationId":map["currentLocationId"]})).unwrap();
            assert_eq!(next["routes"], map["routes"]);
            assert_eq!(next["locations"], map["locations"]);
        }
    }
}
