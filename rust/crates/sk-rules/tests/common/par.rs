//! Параллельный обход независимых случаев эталона.
//!
//! Сверки Р6, Р8–Р10 и `outcome` разбирают тысячи случаев, каждый — со своими
//! костями, счётчиком uuid и состоянием; порядок обхода на ответ не влияет.
//! Случаи раздаются потокам по одному (не кусками: длинные разборы лежат в
//! эталоне рядом), итоги возвращаются в порядке случаев — сообщение о
//! расхождениях то же, что при обходе по очереди.
//!
//! `SK_TEST_THREADS=1` возвращает обход по очереди в одном потоке.

use std::sync::atomic::{AtomicUsize, Ordering};

fn threads(items: usize) -> usize {
    let wanted = std::env::var("SK_TEST_THREADS").ok().and_then(|value| value.parse::<usize>().ok());
    wanted.unwrap_or_else(|| std::thread::available_parallelism().map_or(4, |count| count.get())).clamp(1, 16).min(items.max(1))
}

/// `work(индекс, случай)` по каждому случаю; итоги — в порядке случаев.
/// Паника случая (в том числе `assert!` внутри `work`) роняет тест, как и раньше.
pub fn par_map<T: Sync, R: Send>(items: &[T], work: impl Fn(usize, &T) -> R + Sync) -> Vec<R> {
    let next = AtomicUsize::new(0);
    let mut done: Vec<(usize, R)> = std::thread::scope(|scope| {
        let workers: Vec<_> = (0..threads(items.len()))
            .map(|_| {
                // Стек — как у потока теста с запасом: разбор команды рекурсивен.
                std::thread::Builder::new()
                    .stack_size(16 << 20)
                    .spawn_scoped(scope, || {
                        let mut local = Vec::new();
                        loop {
                            let index = next.fetch_add(1, Ordering::Relaxed);
                            let Some(item) = items.get(index) else { break };
                            local.push((index, work(index, item)));
                        }
                        local
                    })
                    .expect("поток сверки")
            })
            .collect();
        workers.into_iter().flat_map(|worker| worker.join().unwrap_or_else(|panic| std::panic::resume_unwind(panic))).collect()
    });
    done.sort_by_key(|(index, _)| *index);
    done.into_iter().map(|(_, result)| result).collect()
}
