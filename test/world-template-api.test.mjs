import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaign, createClient, expectStatus, registerUser, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { chatCompletion, startFakeProvider } from './kit/llm.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

test('при создании свободного мира игрок видит только открытые места и пути, администратор — всю карту', { timeout: runnerTimeout(30_000) }, async (t) => {
  const opening = {
    scene: { location: 'Пристань' },
    secrets: [{ clue: 'Город «Крамольск» укрыт за могильной стеной.' }],
    worldMap: {
      locations: [
        { id: 'shore', name: 'Пристань', known: true },
        { id: 'town', name: 'Город', known: true },
        { id: 'cache', name: 'Тайник лодочника', known: false },
      ],
      routes: [
        { id: 'town-road', from: 'shore', to: 'town', discovered: true },
        { id: 'secret-trail', from: 'shore', to: 'cache', discovered: false },
      ],
    },
  }
  const provider = await startFakeProvider(t, (request) => chatCompletion(
    request.text.includes('PROMPT_ID: campaign_creator/') ? opening : 'Город вырос у пристани.',
  ))
  const server = await startTestServer(t, { env: provider.env })
  const { client: admin } = await setupAdmin(server)
  const { client: player } = await registerUser(server)
  const bootstrap = { slotCount: 1 }
  const created = await createCampaign(player, { code: 'PLAYER-MAP', bootstrap })
  const room = expectStatus(await player.get('/api/rooms/PLAYER-MAP'))
  const full = await createCampaign(admin, { code: 'ADMIN-MAP', bootstrap })
  for (const response of [full, expectStatus(await admin.get('/api/rooms/PLAYER-MAP'))]) {
    assert.ok(response.state.worldMap.locations.some((place) => place.id === 'cache' && !place.known))
    assert.ok(response.state.worldMap.routes.some((route) => route.id === 'secret-trail' && !route.discovered))
    assert.ok(response.state.worldMemory.facts.some((fact) => fact.predicate === 'gm_secret'))
  }
  for (const response of [created, room]) {
    assert.ok(!/Тайник лодочника|secret-trail|Крамольск/u.test(JSON.stringify(response)), 'тайник, путь к нему и секрет ведущего скрыты')
    assert.ok(!Object.hasOwn(response.state, 'npc_world'))
    assert.ok(!Object.hasOwn(response.state.worldMap, 'seed'))
    assert.ok(response.state.worldMap.routes.some((route) => route.id === 'town-road'))
    assert.ok(response.state.players.some((hero) => hero.characterSetupRequired))
  }
  assert.deepEqual(created.state.worldMap, room.state.worldMap)
})

test('HTTP-каталог не раскрывает полный шаблон, а POST создаёт server-owned авторский мир', { timeout: runnerTimeout(30_000) }, async (t) => {
  const server = await startTestServer(t, { setupToken: 'world-template-setup' })
  const logs = server.output

  const unauthorized = await createClient(server).get('/api/world-templates')
  assert.equal(unauthorized.status, 401)

  const setup = await createClient(server).post('/api/auth/setup-admin', {
    name: 'Admin', email: 'world-template-admin@example.test', password: 'very-secure-password', setupToken: 'world-template-setup',
  })
  assert.equal(setup.status, 201, `${setup.text}\n${logs()}`)
  const player = createClient(server)
  const registered = await player.post('/api/auth/register', {
    name: 'Cartographer', email: 'cartographer@example.test', password: 'very-secure-player-password',
  })
  assert.equal(registered.status, 201, registered.text)
  assert.ok(player.cookie)

  const catalog = await player.get('/api/world-templates')
  assert.equal(catalog.status, 200, catalog.text)
  assert.equal(catalog.body.templates.length, 4)
  assert.deepEqual(catalog.body.templates.map((template) => template.id), [
    'league-nine-tides', 'unfading-star-belt', 'ashen-garden-bowl', 'astohan-plains',
  ])
  for (const template of catalog.body.templates) {
    assert.equal(Object.hasOwn(template, 'worldMap'), false)
    assert.equal(Object.hasOwn(template, 'world_map'), false)
    assert.equal(Object.hasOwn(template, 'worldHistory'), false)
    assert.match(template.image, /^\/assets\/maps\/world\/skazanie\/.+-v[1-9][0-9]*\.webp$/u)
    assert.equal(template.locationCount, 14)
    assert.equal(template.routeCount, 18)
    assert.equal(template.cityOverviewCount, 1)
  }

  const created = await player.post('/api/campaigns', {
    code: 'TIDE-TEMPLATE', name: '',
    bootstrap: {
      partyName: '', slotCount: 1, rulesetId: 'srd_5_2_1', worldTemplateId: 'league-nine-tides',
      world: { premise: 'Подмена', startingLocation: 'Подмена', boundaries: 'Без боди-хоррора' },
    },
  })
  assert.equal(created.status, 201, `${created.text}\n${logs()}`)
  const full = (await readJournal(server, 'TIDE-TEMPLATE')).state
  const scenario = full.campaign_scenario
  const bossId = scenario.beats.find((beat) => beat.kind === 'finale').boss.npc_id
  const boss = full.social.npcs.find((npc) => npc.id === bossId)
  const room = await player.get('/api/rooms/TIDE-TEMPLATE')
  assert.equal(room.status, 200)
  for (const response of [created, room]) {
    const view = response.body.state
    assert.ok(!Object.hasOwn(view, 'campaign_scenario'), 'игроку-создателю закрыт сценарий')
    assert.ok(!Object.hasOwn(view, 'npc_world'), 'боевые листы NPC скрыты')
    const visible = JSON.stringify(response.body)
    for (const hidden of [bossId, boss.name, scenario.summary, full.npc_world.profiles[bossId].profile_id]) {
      assert.ok(hidden && !visible.includes(hidden), 'имя, лист, идентификатор противника и замысел скрыты')
    }
    for (const card of scenario.locations) {
      for (const secret of card.secrets ?? []) assert.ok(!visible.includes(secret.clue), `скрыта улика ${secret.id}`)
    }
    assert.ok(!view.worldMemory.facts.some((fact) => fact.predicate === 'gm_secret'))
  }
  assert.ok(created.body.state.players.some((hero) => hero.characterSetupRequired), 'доступен выбор первого героя')
  assert.equal(created.body.state.campaign, 'Лига Девяти Отливов')
  assert.equal(created.body.state.campaignConcept.world_template_id, 'league-nine-tides')
  assert.equal(created.body.state.campaignConcept.generatedBy, 'authored-world-template')
  assert.equal(created.body.state.campaignConcept.boundaries, 'Без боди-хоррора')
  assert.notEqual(created.body.state.campaignConcept.premise, 'Подмена')
  assert.equal(created.body.state.scene.location, 'Вельдбург')
  assert.equal(created.body.state.worldMap.locations.length, 14)
  assert.equal(created.body.state.worldMap.routes.length, 18)
  assert.equal(created.body.state.worldMap.backgroundImage, '/assets/maps/world/skazanie/nine-tides-v2.webp')
  const cityOverview = created.body.state.worldMap.locations.find((location) => location.id === 'tides-veld-burg').cityOverview
  assert.equal(cityOverview.image, '/assets/maps/city/skazanie/veld-burg-v1.webp')
  assert.equal(cityOverview.districts.length, 6)
  assert.equal(cityOverview.places.length, 10)

  const unknown = await player.post('/api/campaigns', {
    code: 'TEMPLATE-BAD', bootstrap: { partyName: '', slotCount: 1, world: {}, worldTemplateId: 'invented-world' },
  })
  assert.equal(unknown.status, 400)
  assert.equal(unknown.body.code, 'WORLD_TEMPLATE_INVALID')

  const forgedVersion = await player.post('/api/campaigns', {
    code: 'TEMPLATE-FORGE', bootstrap: { partyName: '', slotCount: 1, world: {}, worldTemplateId: 'league-nine-tides', worldTemplateVersion: '999' },
  })
  assert.equal(forgedVersion.status, 400)
  assert.equal(forgedVersion.body.code, 'WORLD_TEMPLATE_FIELDS_SERVER_OWNED')

  const forgedMap = await player.post('/api/campaigns', {
    code: 'TEMPLATE-MAP-FORGE', bootstrap: { partyName: '', slotCount: 1, world: {}, worldMap: { locations: [] } },
  })
  assert.equal(forgedMap.status, 400)
  assert.equal(forgedMap.body.code, 'WORLD_TEMPLATE_FIELDS_SERVER_OWNED')
})
