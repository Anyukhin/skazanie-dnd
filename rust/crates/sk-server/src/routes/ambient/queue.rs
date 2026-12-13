//! Одна генерация на весь локальный процесс. Совпадающие наборы видимых
//! жителей ждут общий результат, остальные получают паузу без очереди
//! устаревающих сцен. Готовые строки не переживают перезапуск сервера.

use std::collections::{HashSet, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::watch;

use super::{speech::{self, Line}, Batch};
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
}

impl Cache {
    fn ready(&mut self, batch: &Batch) -> Option<&mut Entry> {
        self.recent.iter_mut().rev().find(|e| e.when.elapsed() < REUSE && &e.batch == batch)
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
        if self.recent.len() >= 64 {
            self.recent.pop_front();
        }
        self.recent.push_back(Entry { batch, focus, when: Instant::now(), lines, shown: HashSet::new() });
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
                    let raw = engine.generate(speech::SYSTEM, input, &keys).await;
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
        let mut batch = Batch { room: "A".into(), location: "first".into(), seed: String::new(), level: 0, speakers: vec![] };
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
}
