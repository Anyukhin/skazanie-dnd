import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createClient, expectStatus, registerUser, setupAdmin, startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const catalog = '/api/voices'
const synthesize = '/api/voices/synthesize'
const sample = { voice: 'aidar', text: 'Сегодня ясная погода.' }

test('озвучка требует локальной сессии, не наследует BotChat и проверяет данные до запуска движка',
  { timeout: runnerTimeout(45_000) }, async t => {
    const server = await startTestServer(t)
    const anonymous = createClient(server)
    expectStatus(await anonymous.get(catalog), 401)
    expectStatus(await anonymous.post(synthesize, sample), 401)

    await setupAdmin(server)
    const { client } = await registerUser(server)
    const status = await client.get(catalog)
    assert.deepEqual(expectStatus(status), { voices: [], available: false })
    assert.equal(status.headers.get('cache-control'), 'no-store')
    expectStatus(await client.get(catalog, { headers: { Origin: 'https://example.org' } }), 403)
    const forwarded = { headers: { 'X-Forwarded-For': '192.0.2.1' } }
    expectStatus(await client.get(catalog, forwarded), 403)
    expectStatus(await client.post(synthesize, sample, forwarded), 403)
    for (const bad of [
      { text: '' }, { text: '  ' }, { text: 'я'.repeat(221) }, { text: 10 },
      { voice: '../other' }, { voice: '' }, { voice: 1 }, { path: 'input.wav' },
      { text: 'a'.repeat(5000) },
    ]) {
      expectStatus(await client.post(synthesize, { ...sample, ...bad }), 400)
    }
    const unavailable = { error: 'Локальная озвучка недоступна.' }
    assert.deepEqual(expectStatus(await client.post(synthesize, { ...sample, text: '🌙'.repeat(220) }), 503), unavailable)
    await server.restart({ env: { SKAZANIE_BOTCHAT_DIR: '.' } })
    assert.deepEqual(expectStatus(await client.get(catalog)), { voices: [], available: false })
    assert.deepEqual(expectStatus(await client.post(synthesize, sample), 503), unavailable)
  })

test('проверенный локальный тембр получает только WAV от Silero, подмена модели отключает только его',
  { skip: process.platform !== 'win32', timeout: runnerTimeout(60_000) }, async t => {
    const server = await startTestServer(t)
    const bot = join(server.storageDir, 'fake-bot')
    const install = spawnSync('python.exe', ['-I', '-B', '-m', 'venv', '--without-pip', join(bot, '.venv-characters')],
      { windowsHide: true, timeout: 15_000 })
    if (install.error?.code === 'ENOENT') return t.skip('Нет локального Python')
    assert.equal(install.status, 0, install.stderr?.toString())
    writeFileSync(join(bot, 'character_voices.py'), fakeVoices)
    const local = join(server.storageDir, 'local')
    mkdirSync(local)
    const path = join(local, 'manifest.json')
    const model = join(local, 'voice.pth')
    const voice = { id: 'local_test', name: 'Тестовый голос', gender: 'male' }
    const sha256 = createHash('sha256').update('verified').digest('hex')
    writeFileSync(model, 'verified')
    writeFileSync(path, JSON.stringify({ ...voice, model: 'voice.pth', sha256 }))
    await server.restart({ env: { SKAZANIE_BOTCHAT_DIR: bot, SKAZANIE_LOCAL_VOICE_MANIFEST: path } })
    const { client } = await setupAdmin(server)
    const list = expectStatus(await client.get(catalog))
    assert.equal(list.voices.length, 3)
    assert.deepEqual(list.voices[2], voice)
    assert.throws(() => writeFileSync(model, 'changed'))
    const body = { ...sample, voice: voice.id }
    const wav = await client.fetch(synthesize, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    assert.equal(wav.status, 200)
    assert.equal(wav.headers.get('content-type'), 'audio/wav')
    assert.equal(wav.headers.get('cache-control'), 'no-store')
    const bytes = Buffer.from(await wav.arrayBuffer())
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
    assert.equal(bytes.toString('ascii', 8, 12), 'WAVE')
    await server.stop()
    writeFileSync(model, 'changed')
    await server.start()
    assert.deepEqual(expectStatus(await client.get(catalog)).voices, list.voices.slice(0, 2))
    expectStatus(await client.post(synthesize, body), 400)
  })

// Подмена только внутри временного каталога теста. Движков и настоящих весов нет.
const fakeVoices = `
import base64, io, json, os, sys, wave
from pathlib import Path
SILERO_VOICES = {"aidar"}
def installed(key):
    return True
def catalog():
    return [dict(ShortName=key, FriendlyName=key, Gender="Male") for key in ("aidar", "rvc")]
def voice_files(key):
    assert key == "rvc"
    return Path.cwd() / "models/characters/rvc/voice.pth", ""
def worker():
    assert "ADMIN_SETUP_TOKEN" not in os.environ
    assert os.environ["HF_HUB_OFFLINE"] == os.environ["TORCH_FORCE_WEIGHTS_ONLY_LOAD"] == "1"
    assert json.loads(input()) == {"voice": "aidar", "text": "Сегодня ясная погода."}
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setparams((1, 2, 16000, 0, "NONE", ""))
        w.writeframes(bytes(32))
    audio = base64.b64encode(out.getvalue()).decode()
    print(json.dumps({"audio": audio}), flush=True)
    req = json.loads(input())
    assert req == {"voice": "local_test", "audio": audio}
    model, index = voice_files(req["voice"])
    assert model.read_bytes() == b"verified" and not index
    print(json.dumps({"audio": audio}), flush=True)
`
