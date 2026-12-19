//! Рабочий пост жителя нового поселения. Публичную манеру выбираем
//! из словаря, закрытые записи и строки из заявок не используются.

use super::{array, hash, likes, Work};
use serde_json::Value;
use sk_tactical::tactical_map::{cell_at, deserialize_tactical_map, edge_neighbor, movement_step_blocked, TacticalMap};
use std::collections::{HashMap, HashSet, VecDeque};

type Cell = (i64, i64);

pub struct Temperament {
    pub character: &'static str,
    pub aim: &'static str,
    pub speech: &'static str,
    pub dispute: &'static str,
    pub trust: &'static str,
}

/// Идентификатор профессии в одной локации может совпасть в разных мирах.
/// Имя участвует только в выборе индексов, оно не становится инструкцией.
pub fn temperament(profile: &Value) -> Option<Temperament> {
    let code = profile["id"].as_str()?.strip_prefix("resident-")?;
    if code.len() != 16 || !code.bytes().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let seed = hash::sha256(format!("{code}\0{}", profile["name"].as_str()?).as_bytes());
    let (character, aim, dispute, trust) = [
        ("Заботится о тех, кого легко обойти вниманием.", "Помочь тому, кого забыли спросить.", "Спрашивает, кто останется без помощи.", "Открыто просит о содействии."),
        ("Дорожит самостоятельностью.", "Справиться своими силами.", "Сердится на непрошеную опеку.", "Признаёт, в чём нужна подсказка."),
        ("Любит докопаться до причины.", "Понять, отчего вышла заминка.", "Просит привести один проверяемый пример.", "Делится догадкой, оговаривает сомнения."),
        ("Болезненно относится к несправедливости.", "Разделить заботы поровну.", "Уточняет, кому достанется тяжёлая часть.", "Предлагает взять часть дела на себя."),
        ("Заранее продумывает мелочи.", "Оставить запас на случай неудачи.", "Требует назвать запасной выход.", "Говорит о своих опасениях прямо."),
        ("Ценит честность больше учтивости.", "Добиться ясного ответа без намёков.", "Задаёт неудобный вопрос в лоб.", "Без смущения признаёт ошибку."),
        ("Берегёт доброе имя соседей.", "Не дать слуху испортить человеку жизнь.", "Отказывается повторять чужие обвинения.", "Охотно поясняет, за что ручается лично."),
        ("Больше всего любит учиться.", "Попробовать незнакомый способ работы.", "Предлагает сравнить оба способа.", "Искренне расспрашивает о чужом опыте."),
    ][seed[0] as usize % 8];
    let speech = [
        "Называет самое важное одним словом, затем поясняет.",
        "Говорит негромко и особенно чётко произносит числа.",
        "Волнуясь, начинает торопиться и поправляет себя.",
        "Завершает мысль короткой ироничной оговоркой.",
        "Ставит ударение на глаголе, опускает лишние обращения.",
        "Выдерживает паузу перед любым обещанием.",
        "Любит простые примеры, обходит книжные слова.",
        "Сначала называет причину, а вывод произносит тише.",
        "Обращается на вы даже в дружеском разговоре.",
        "Вместо пространного объяснения задаёт точный вопрос.",
        "Подбирает мягкие слова для неприятных новостей.",
        "В сомнении замедляется и подчёркивает границы знания.",
    ][seed[1] as usize % 12];
    Some(Temperament { character, aim, speech, dispute, trust })
}

pub(super) struct Posts {
    map: TacticalMap,
    occupied: HashSet<Cell>,
    furniture: HashSet<Cell>,
    arrival: HashMap<Cell, usize>,
    workers: Vec<Cell>,
}

impl Posts {
    pub(super) fn new(state: &Value) -> Option<Self> {
        let map = deserialize_tactical_map(state["scene"].get("map")?).ok()?;
        let mut occupied = HashSet::new();
        let mut origin = None;
        for key in ["players", "enemies", "actors"] {
            for actor in array(state.get(key)) {
                let id = actor["id"].as_str().unwrap_or_default();
                let p = state["mechanics"]["positions"].get(id).unwrap_or(actor);
                if let (Some(x), Some(y)) = (p["x"].as_i64(), p["y"].as_i64()) {
                    if key == "players" && origin.is_none() {
                        origin = Some((x,y));
                    }
                    let n = actor["footprint"]["size"].as_i64().unwrap_or(1).clamp(1,4);
                    for dx in 0..n {
                        for dy in 0..n {
                            occupied.insert((x+dx,y+dy));
                        }
                    }
                }
            }
        }
        for p in array(state["npc_world"].get("placements")) {
            if p["location_id"] == map.location_id {
                occupied.insert((p["x"].as_i64()?, p["y"].as_i64()?));
            }
        }
        for p in &map.props {
            if p.blocks_move {
                occupied.extend(cells(p));
            }
        }
        let mut furniture: HashSet<_> = map.props.iter().flat_map(cells).collect();
        for door in &map.doors {
            furniture.insert((door.x, door.y));
            furniture.insert(edge_neighbor(door.x, door.y, door.dir));
        }
        for p in &map.spawn_points {
            furniture.insert((p.x,p.y));
        }
        let mut result = Self { map, occupied, furniture, arrival: HashMap::new(), workers: Vec::new() };
        result.arrival = result.distances(origin?, 28);
        Some(result)
    }

    fn distances(&self, start: Cell, limit: usize) -> HashMap<Cell, usize> {
        let mut result = HashMap::from([(start,0)]);
        let mut open = VecDeque::from([start]);
        while let Some((x,y)) = open.pop_front() {
            let n = result[&(x,y)];
            if n >= limit {
                continue;
            }
            for p in [(x-1,y),(x+1,y),(x,y-1),(x,y+1)] {
                if !result.contains_key(&p) && !self.occupied.contains(&p)
                    && cell_at(&self.map, p.0, p.1).is_some_and(|c| c.revealed && c.passable && c.hazard_id.is_none() && c.surface == "none")
                    && !movement_step_blocked(&self.map, x,y,p.0,p.1).unwrap_or(true)
                {
                    result.insert(p,n+1);
                    open.push_back(p);
                }
            }
        }
        result
    }

    fn exits(&self, (x, y): Cell) -> impl Iterator<Item = Cell> + '_ {
        [(x-1,y),(x+1,y),(x,y-1),(x,y+1)].into_iter().filter(move |&p| {
            self.arrival.contains_key(&p) && !self.occupied.contains(&p)
                && !movement_step_blocked(&self.map, x, y, p.0, p.1).unwrap_or(true)
        })
    }

    pub(super) fn work(&self, work: &Work) -> Option<(usize, String, Cell)> {
        let mut best: Option<(usize, String, Cell)> = None;
        let nearby = self.workers.first().map(|&first| self.distances(first, 5));
        for prop in &self.map.props {
            if !likes(work.activity, &prop.asset_id) || prop.id.is_empty() || prop.id.encode_utf16().count() > 53
                || prop.state == "destroyed" || prop.mount.is_some()
            {
                continue;
            }
            for (x,y) in cells(prop) {
                let Some(c) = cell_at(&self.map,x,y).filter(|c| c.revealed) else { continue };
                if self.map.zones.iter().any(|z| z.id == c.zone && ["Дом ", "Жильё", "Спальня", "Усадьба", "Семейный двор", "Подворье", "Резиденция"]
                    .iter().any(|prefix| z.label.starts_with(prefix))) {
                    continue;
                }
                for p in [(x-1,y),(x+1,y),(x,y-1),(x,y+1),(x-1,y-1),(x+1,y+1),(x-1,y+1),(x+1,y-1)] {
                    let Some(&steps) = self.arrival.get(&p) else { continue };
                    if self.occupied.contains(&p) || self.furniture.contains(&p)
                        || !cell_at(&self.map,p.0,p.1).is_some_and(|cell| cell.zone == c.zone)
                    {
                        continue;
                    }
                    let distance = match &nearby {
                        Some(cells) => match cells.get(&p) {
                            Some(&steps) => steps,
                            None => continue,
                        },
                        None => 0,
                    };
                    let exits = self.exits(p).count();
                    if exits < 2 { continue; }
                    // На тесном посту игрок может перекрыть единственный
                    // подход стражи. Предпочитаем несколько выходов.
                    let score = steps.abs_diff(5) + distance + 8 * 3usize.saturating_sub(exits);
                    let choice = (score, prop.id.clone(), p);
                    if best.as_ref().is_none_or(|old| choice < *old) {
                        best = Some(choice);
                    }
                }
            }
        }
        best
    }

    pub(super) fn neighbor(&self) -> Option<Cell> {
        let options = self.workers.first().map(|&first| self.distances(first, 4));
        options.as_ref().unwrap_or(&self.arrival).iter()
            .filter(|(p,n)| **n >= 1 && !self.furniture.contains(*p) && !self.occupied.contains(*p)
                && self.arrival.contains_key(*p) && self.exits(**p).count() >= 2)
            .min_by_key(|(p,n)| (if options.is_some() { **n } else { n.abs_diff(5) }, self.arrival[*p].abs_diff(5), **p))
            .map(|(&p,_)| p)
    }

    pub(super) fn reserve(&mut self, p: Cell) {
        self.workers.push(p);
        self.occupied.insert(p);
    }

    /// Отдельный пост в нескольких шагах от работника. Путь проверяем
    /// с учётом уже занятых мест. Дверь и площадь мебели не годятся.
    pub(super) fn patrol(&self) -> Option<Cell> {
        let approaches: Vec<_> = self.workers.iter().map(|&at| {
            self.exits(at).map(|p| self.distances(p, 8)).collect::<Vec<_>>()
        }).collect();
        self.distances(*self.workers.first()?, 9).into_iter()
            .filter(|(p,n)| *n >= 3 && !self.furniture.contains(p) && self.arrival.contains_key(p))
            .min_by_key(|(p,n)| {
                let fewest = approaches.iter().map(|sides| sides.iter().filter(|reach| reach.contains_key(p)).count()).min().unwrap_or(0);
                let close = self.workers.iter().any(|at| p.0.abs_diff(at.0).max(p.1.abs_diff(at.1)) < 3);
                (close, std::cmp::Reverse(fewest), n.abs_diff(5), self.arrival[p].abs_diff(6), *p)
            })
            .map(|(p,_)| p)
    }
}

fn cells(prop: &sk_tactical::tactical_map::TacticalProp) -> Vec<Cell> {
    if prop.footprint.is_empty() {
        vec![(prop.x.floor() as i64, prop.y.floor() as i64)]
    } else {
        prop.footprint.iter().map(|p| (p.x,p.y)).collect()
    }
}
