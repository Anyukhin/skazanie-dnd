//! Одна генерация на весь локальный процесс. Совпадающие наборы видимых
//! жителей ждут общий результат, остальные получают паузу без очереди
//! устаревающих сцен. Готовые строки не переживают перезапуск сервера.

use std::collections::{HashSet, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::watch;

use super::{pair, speech::{self, Line}, Batch};
use crate::ambient_engine::AmbientEngine;
use crate::limits::Limits;

const REUSE: Duration = Duration::from_secs(45);
const REPEAT: Duration = Duration::from_secs(180);

#[derive(Default, Clone)]
pub(crate) struct Ambient(Arc<Mutex<Cache>>);

#[derive(Default)]
struct Cache {
    running: Option<(Batch, watch::Receiver<bool>)>,
    cooldown: Option<Instant>,
    recent: VecDeque<Entry>,
}

struct Entry {
    batch: Batch,
    focus: usize,
    when: Instant,
    lines: Vec<Line>,
    shown: HashSet<String>,
    pair_window: Option<u64>,
}

impl Cache {
    fn ready(&mut self, batch: &Batch) -> Option<&mut Entry> {
        self.recent.iter_mut().rev().find(|e| {
            let ttl = if batch.pair { REPEAT } else { REUSE };
            e.when.elapsed() < ttl && &e.batch == batch && e.pair_window.is_none()
        })
    }

    fn next_focus(&self, batch: &Batch) -> usize {
        self.recent.iter().rev()
            .find(|e| e.batch.room == batch.room && e.batch.speakers.iter().any(|old| batch.speakers.iter().any(|new| old.id == new.id)))
            .map_or(0, |previous| previous.focus.wrapping_add(1))
    }

    fn finish(&mut self, batch: Batch, focus: usize, mut lines: Vec<Line>, failed: bool) {
        self.running = None;
        self.cooldown = failed.then(|| Instant::now() + Duration::from_secs(60));
        self.recent.retain(|entry| entry.when.elapsed() < REPEAT);
        let mut heard: HashSet<_> = self.recent.iter().filter(|e| e.batch.room == batch.room)
            .flat_map(|e| e.lines.iter().map(|line| fingerprint(&line.text))).collect();
        lines.retain(|line| heard.insert(fingerprint(&line.text)));
        if batch.pair && lines.len() != 2 {
            lines.clear();
        }
        self.push(Entry { batch, focus, when: Instant::now(), lines, shown: HashSet::new(), pair_window: None });
    }

    fn push(&mut self, entry: Entry) {
        if self.recent.len() >= 64 {
            self.recent.pop_front();
        }
        self.recent.push_back(entry);
    }
}

fn fingerprint(text: &str) -> String {
    text.to_lowercase().chars().filter(|c| c.is_alphabetic()).collect()
}

impl Ambient {
    /// Возвращает задержку, если подготовить этот набор сейчас нельзя.
    pub(super) async fn prepare(&self, engine: &AmbientEngine, batch: &Batch, limits: &Limits, viewer: &str) -> Option<u64> {
        let mut completion = {
            let Ok(mut cache) = self.0.lock() else { return Some(60_000) };
            if cache.cooldown.is_some_and(|end| end > Instant::now()) {
                return Some(60_000);
            }
            if batch.pair {
                let window = sk_core::clock::now_ms().max(0) as u64 / 45_000;
                if cache.recent.iter().any(|e| e.pair_window == Some(window) && &e.batch == batch) {
                    return None;
                }
            }
            if cache.ready(batch).is_some() {
                return None;
            }
            if let Some((active, signal)) = &cache.running {
                if active != batch {
                    return Some(5_000);
                }
                signal.clone()
            } else {
                if limits.exceeds_rate(&format!("ambient-generate:{viewer}"), 6, Some(60_000))
                    || limits.exceeds_rate(&format!("ambient-room:{}", batch.room), 10, Some(60_000)) {
                    return Some(30_000);
                }
                let (done, signal) = watch::channel(false);
                let focus = cache.next_focus(batch);
                cache.running = Some((batch.clone(), signal.clone()));
                let (batch, engine, queue) = (batch.clone(), engine.clone(), self.clone());
                // Отключение первой вкладки не прерывает общий запрос.
                tokio::spawn(async move {
                    let (input, keys) = speech::input(&batch, focus);
                    let system = if batch.pair { pair::SYSTEM } else { speech::SYSTEM };
                    let raw = engine.generate(system, input, &keys).await;
                    let lines = raw.as_deref().map(|s| speech::validate(&batch, &keys, s)).unwrap_or_default();
                    if let Ok(mut cache) = queue.0.lock() {
                        cache.finish(batch, focus, lines, raw.is_none());
                    }
                    done.send_replace(raw.is_some());
                });
                signal
            }
        };
        if completion.changed().await.is_err() || !*completion.borrow() { Some(60_000) } else { None }
    }

    // В течение окна оба зрителя слышат один и тот же обмен. Поздний
    // результат модели остаётся для следующего окна с той же парой.
    pub(super) fn exchange(&self, batch: &Batch, window: u64) -> Vec<Line> {
        let Ok(mut cache) = self.0.lock() else { return pair::offline(batch, window) };
        if let Some(entry) = cache.recent.iter().find(|e| e.pair_window == Some(window) && &e.batch == batch) {
            return entry.lines.clone();
        }
        if let Some(entry) = cache.ready(batch) {
            entry.pair_window = Some(window);
            if entry.lines.is_empty() {
                entry.lines = pair::offline(batch, window);
            }
            return entry.lines.clone();
        }
        let lines = pair::offline(batch, window);
        let focus = cache.next_focus(batch);
        cache.push(Entry {
            batch: batch.clone(), focus, when: Instant::now(), lines: lines.clone(),
            shown: HashSet::new(), pair_window: Some(window),
        });
        lines
    }

    pub(super) fn take(&self, batch: &Batch, viewer: &str) -> Vec<Line> {
        let Ok(mut cache) = self.0.lock() else { return vec![] };
        let Some(entry) = cache.ready(batch) else { return vec![] };
        if !entry.shown.insert(viewer.to_owned()) {
            return vec![];
        }
        entry.lines.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_delivery_per_viewer_and_no_repeat_across_batches_in_the_same_room() {
        let ambient = Ambient::default();
        let mut batch = Batch { pair: false, room: "A".into(), location: "first".into(), seed: String::new(), level: 0, speakers: vec![] };
        let deliver = |b: &Batch, punctuation: char| {
            let line = Line { npc_id: "a".into(), text: format!("Я распутываю леску у воды{punctuation}") };
            ambient.0.lock().unwrap().finish(b.clone(), 0, vec![line], false);
            ambient.take(b, "one").len()
        };
        assert_eq!(deliver(&batch, '.'), 1);
        assert!(ambient.take(&batch, "one").is_empty());
        assert_eq!(ambient.take(&batch, "two").len(), 1);
        batch.location = "next".into();
        assert_eq!(deliver(&batch, '!'), 0);
        batch.room = "B".into();
        assert_eq!(deliver(&batch, '!'), 1);
    }

    #[test]
    fn late_pair_waits_for_next_window_and_is_never_split() {
        let speaker = |id: &str| super::super::Speaker {
            id: id.into(), role: String::new(), manner: String::new(), tone: pair::Tone::Neutral, activity: "Перебирает травы".into(), kind: "tend".into(),
        };
        let batch = Batch { pair: true, room: "A".into(), location: "yard".into(), seed: String::new(), level: 0,
            speakers: vec![speaker("b"), speaker("a")] };
        let ambient = Ambient::default();
        let fallback = ambient.exchange(&batch, 1);
        // Даже внутри одного окна смена отношения меняет ключ пакета.
        let mut changed = batch.clone();
        changed.speakers[0].tone = pair::Tone::Concerned;
        let caring = ambient.exchange(&changed, 1);
        assert_ne!(caring[0].text, fallback[0].text);
        assert_eq!(ambient.exchange(&changed, 1)[0].text, caring[0].text);
        changed.speakers[1].tone = pair::Tone::Guarded;
        let distant = ambient.exchange(&changed, 1);
        assert_eq!(distant[0].text, caring[0].text);
        assert_ne!(distant[1].text, caring[1].text);
        assert_eq!(ambient.exchange(&batch, 1)[0].text, fallback[0].text);
        let (_, keys) = speech::input(&batch, 0);
        let question = "Почему эти травы так пахнут?";
        let generate = |answer: &str| speech::validate(&batch, &keys, &serde_json::json!({"n1":question, "n2":answer}).to_string());
        assert!(generate("Я знаю тайну этих трав.").is_empty());
        assert!(generate("Ветер сегодня треплет волосы.").is_empty());
        assert!(generate("Почему эти травы так пахнут.").is_empty());
        let reply = generate("Эти травы ещё пахнут летом.");
        assert_eq!(reply.len(), 2);
        ambient.0.lock().unwrap().finish(batch.clone(), 0, reply.clone(), false);
        assert_eq!(ambient.exchange(&batch, 1)[0].text, fallback[0].text);
        assert_eq!(ambient.exchange(&batch, 2)[0].text, question);
        ambient.0.lock().unwrap().finish(batch.clone(), 1, reply, false);
        let next = ambient.exchange(&batch, 3);
        assert_eq!(next.len(), 2);
        assert_ne!(next[0].text, question);
    }
}
