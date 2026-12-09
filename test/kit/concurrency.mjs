// Сколько файлов `node --test` гонит одновременно: от числа ядер, с потолком и
// переменной окружения для переопределения. Раньше числа были вписаны в
// раннеры (контракт — 2, корпус клиента — 4) и не росли с машиной.
import os from 'node:os'

/** Переменная, которой задаётся число потоков контракта HTTP. */
export const CONTRACT_CONCURRENCY_ENV = 'SKAZANIE_CONTRACT_CONCURRENCY'
/** Переменная, которой задаётся число потоков модульного корпуса. */
export const SUITE_CONCURRENCY_ENV = 'SKAZANIE_TEST_CONCURRENCY'

/** Жёсткий потолок: значение из окружения выше него — ошибка, а не тихая обрезка. */
export const CONCURRENCY_LIMIT = 32

/**
 * @param {{ env?: string, perCore: number, min: number, max: number, cores?: number, source?: Record<string, string | undefined> }} options
 *   `env` — имя переменной с явным числом; `perCore` — доля ядер; `min`/`max` —
 *   границы значения по умолчанию (на явное число не действуют).
 * @returns {number}
 */
export function testConcurrency({ env, perCore, min, max, cores = os.availableParallelism(), source = process.env }) {
  const raw = env ? (source[env] ?? '').trim() : ''
  if (raw) {
    if (!/^\d+$/u.test(raw) || Number(raw) < 1 || Number(raw) > CONCURRENCY_LIMIT) {
      throw new Error(`${env}=${raw}: ожидается целое от 1 до ${CONCURRENCY_LIMIT}`)
    }
    return Number(raw)
  }
  return Math.min(max, Math.max(min, Math.floor(cores * perCore)))
}

/**
 * Контракт HTTP: каждый файл держит свой сервер (процесс бинаря) и процесс
 * теста, поэтому на файл — около трёх ядер. Четыре ядра раннера CI дают
 * прежние два потока.
 *
 * @param {{ cores?: number, source?: Record<string, string | undefined> }} [options]
 * @returns {number}
 */
export function contractConcurrency(options = {}) {
  return testConcurrency({ env: CONTRACT_CONCURRENCY_ENV, perCore: 1 / 3, min: 2, max: 6, ...options })
}

/**
 * Модульный корпус без сервера: файл — один процесс. До шестнадцати ядер —
 * прежние четыре потока: замер 2026-12-09 на 16 ядрах дал 141 с на четырёх и
 * 141–163 с на восьми — конец прогона определяет один файл
 * (`small-tactical-maps`, 127 с), а не число потоков.
 *
 * @param {{ cores?: number, source?: Record<string, string | undefined> }} [options]
 * @returns {number}
 */
export function suiteConcurrency(options = {}) {
  return testConcurrency({ env: SUITE_CONCURRENCY_ENV, perCore: 1 / 4, min: 4, max: 8, ...options })
}
