import test from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ witnessHistory }] } = await compileClientModules(['src/witness-history.ts'])
const reply = { question: { id: 'a', name: 'Что видели?', speaker: 'Купец' }, answer: 'Телегу.' }

test('повторная проекция не добавляет копий, изменённый ответ остаётся у своего вопроса', () => {
  const first = witnessHistory([], reply)
  assert.equal(witnessHistory(first, structuredClone(reply)), first)
  const next = { ...reply, answer: 'Два мешка.' }
  const both = witnessHistory(first, next)
  assert.deepEqual(both, [next, reply])
  assert.deepEqual(witnessHistory(both, reply), [reply, next])
  assert.deepEqual(first, [reply])
})

test('одноимённые вопросы разных свидетелей различаются, при потере доступа история очищается', () => {
  const second = { ...reply, question: { ...reply.question, speaker: 'Страж' } }
  const history = witnessHistory([reply], second)
  assert.deepEqual(history, [second, reply])
  assert.deepEqual(witnessHistory(history, null), [])
  assert.deepEqual(witnessHistory(history, undefined), [])
})
