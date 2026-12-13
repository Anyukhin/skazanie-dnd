//! Видимость врагов для одного зрителя. Проверяем исходную сцену до
//! дополнительного освещения зала и до сборки карточек и прогноза.

use super::{arr, coalesce, for_narrator, integer, text_of, tmap, PublicPoint, Scene};
use serde_json::{json, Map, Value};
use sk_core::indexmap::IndexSet;
use std::collections::{HashMap, HashSet};

#[derive(Default)]
pub(super) struct EnemySight {
    pub(super) hidden: HashSet<String>,
    partial: HashMap<String, PublicPoint>,
    private_names: Vec<String>,
}

impl EnemySight {
    pub fn new(state: &Value, viewer: &Value) -> Self {
        let mut sight = Self::default();
        let scene = Scene::new(state);
        let options = for_narrator();
        for enemy in arr(state.get("enemies")) {
            let id = text_of(coalesce(enemy.get("id"), enemy.get("actor_id")), 120);
            if !sk_tactics::security::survives_projection(enemy, Some(viewer), Some(&options)) {
                // Система боя называет участника в именительном или винительном
                // падеже. Уход с открытой клетки не стирает прежние упоминания.
                let name = ["character", "name"].iter().find_map(|key| enemy[*key].as_str().filter(|s| !s.is_empty())).unwrap_or(&id);
                if !name.is_empty() {
                    sight.private_names.push(name.to_string());
                    if let Some(target) = sk_narration_base::combat_phrases::confident_accusative(name) {
                        sight.private_names.push(target);
                    }
                }
                sight.hidden.insert(id);
                continue;
            }
            // Старая сцена без карты может описывать только отдельные клетки.
            // Если нет ни одной клетки фигуры, сохраняем прежний показ.
            let position = state["mechanics"]["positions"].get(&id);
            let cells = sk_geometry::actor_footprint::footprint_cells_for(Some(enemy), position);
            let mut first = None;
            let mut covered = false;
            let mut placed = false;
            for cell in &cells {
                let point = sk_geometry::Point::new(cell.x as f64, cell.y as f64);
                let entry = scene.cell(point);
                let map = scene.map();
                placed |= entry.is_some() || map.is_some();
                let revealed = entry.is_none_or(|entry| entry["revealed"] == true)
                    && map.is_none_or(|map| tmap::cell_at(map, cell.x, cell.y).is_some_and(|entry| entry.revealed))
                    && (entry.is_some() || map.is_some());
                if revealed {
                    first.get_or_insert(PublicPoint { x: cell.x, y: cell.y });
                } else {
                    covered = true;
                }
            }
            if placed && covered {
                if let Some(point) = first {
                    sight.partial.insert(id, point);
                } else {
                    sight.hidden.insert(id);
                }
            }
        }
        sight.private_names.sort_by_key(|name| std::cmp::Reverse(name.len()));
        sight.private_names.dedup();
        sight
    }

    /// В старой летописи хранится готовый текст без ссылок на участников.
    /// Не рассматриваем заметки игроков, реплики NPC и текст рассказчика.
    pub fn redact_combat_text(&self, id: &Value, speaker: &Value, author: &Value, body: &mut String) {
        if speaker != "system" || author != "Система боя" || !id.as_str().is_some_and(|s| s.starts_with("combat-")) {
            return;
        }
        let word = |ch: char| ch.is_alphanumeric() || matches!(ch, '-' | '_');
        for name in &self.private_names {
            let matches: Vec<_> = body.match_indices(name).filter_map(|(start, _)| {
                let end = start + name.len();
                (!body[..start].chars().next_back().is_some_and(word) && !body[end..].chars().next().is_some_and(word)).then_some(start..end)
            }).collect();
            for range in matches.into_iter().rev() {
                let replacement = if range.start == 0 { "Неизвестное существо" } else { "неизвестное существо" };
                body.replace_range(range, replacement);
            }
        }
    }

    pub fn hidden(&self, id: &str) -> bool {
        self.hidden.contains(id)
    }

    pub fn hides(&self, value: &Value) -> bool {
        value.as_str().is_some_and(|id| self.hidden(id))
    }

    pub fn hides_roll(&self, roll: &Value) -> bool {
        self.hides(&roll["actor_id"]) || self.hides(&roll["actorId"])
    }

    pub fn cards(&self, enemies: &[Value], state: &Value, actor: &Value) -> super::R<Vec<Value>> {
        let mut cards = Vec::new();
        for enemy in enemies {
            let id = text_of(coalesce(enemy.get("id"), enemy.get("actor_id")), 120);
            if self.hidden(&id) {
                continue;
            }
            let mut card = super::public_enemy_for(Some(enemy), Some(state), Some(actor))?;
            if let Some(point) = self.partial.get(&id) {
                card["x"] = json!(point.x);
                card["y"] = json!(point.y);
                card.as_object_mut().unwrap().shift_remove("footprint");
            }
            cards.push(card);
        }
        Ok(cards)
    }

    pub fn filter_ids(&self, fields: &mut Map<String, Value>, key: &str) {
        if let Some(Value::Array(ids)) = fields.get_mut(key) {
            ids.retain(|id| !self.hides(id));
        }
    }

    pub fn filter_owners(&self, fields: &mut Map<String, Value>, key: &str) {
        if let Some(Value::Object(owners)) = fields.get_mut(key) {
            owners.retain(|id, _| !self.hidden(id));
        }
    }

    pub fn positions(&self, fields: &mut Map<String, Value>) {
        self.filter_owners(fields, "positions");
        if let Some(Value::Object(positions)) = fields.get_mut("positions") {
            for (id, point) in &self.partial {
                if let Some(position) = positions.get_mut(id) {
                    *position = point.to_value();
                }
            }
        }
    }

    pub fn initiative(&self, fields: &mut Map<String, Value>, enemies: &IndexSet<String>) {
        let active = integer(fields.get("active_index"), -1);
        let mut order = Vec::new();
        for (index, entry) in arr(fields.get("initiative")).iter().enumerate() {
            let id = text_of(entry.get("actor_id"), 120);
            if self.hidden(&id) {
                // Нельзя отдать ход следующему герою, пока сервер ходит за
                // скрытого врага. В очереди остаётся только его пустое место.
                if index as i64 == active {
                    order.push(json!({"actor_id":""}));
                }
                continue;
            }
            let mut public = if enemies.contains(&id) {
                let mut row = json!({"actor_id":id});
                if !entry["shared_with"].is_null() {
                    row["shared_with"] = super::text_value(entry.get("shared_with"), 120);
                }
                row
            } else {
                entry.clone()
            };
            if self.hides(&public["shared_with"]) {
                public.as_object_mut().unwrap().shift_remove("shared_with");
            }
            order.push(public);
        }
        if let Some(index) = self.projected_index(fields, arr(fields.get("initiative"))) {
            fields.insert("active_index".into(), index);
        }
        fields.insert("initiative".into(), Value::Array(order));
    }

    pub fn projected_index(&self, fields: &Map<String, Value>, order: &[Value]) -> Option<Value> {
        let active = integer(fields.get("active_index"), -1);
        if active > 0 && active < order.len() as i64 {
            let skipped = order[..active as usize].iter().filter(|entry| self.hides(&entry["actor_id"])).count();
            if skipped > 0 {
                return Some(json!(active - skipped as i64));
            }
        }
        None
    }
}
