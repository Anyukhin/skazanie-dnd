import { strict as assert } from 'node:assert'
import test from 'node:test'
import { mergeAuthoritativeState, mergeTacticalCommandState } from '../src/game-session-state.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [world, { places }, jobs, combat] } = await compileClientModules([
  'src/open-world-party.ts', 'tools/open-world/world.ts', 'src/city-jobs.ts', 'src/open-world-combat.ts',
])
const player = { id: 'hero', character: 'Лада', hp: 24, inventory: ['secret'], currency: { gold: 2, silver: 3, copper: 8, platinum: 1 } }
const scene = { location_id: 'astohan-stormberg' }

test('Из окна прогулки принимаем только цель кражи и номер заявки', () => {
  const request = { type:'residentPocket', seq:1, residentId:'resident' }
  assert.deepEqual(world.worldAction({ ...request, actor_id:'guest', item:'forged', verified_roll:20 }, []), request)
  for (const residentId of [null, '', '  ', 'a'.repeat(121)]) {
    assert.equal(world.worldAction({ ...request, residentId }, []), null)
  }
})

test('На улице остаются переход и нападение, решение об Аресе проходит отдельно', () => {
  const vote = {type:'vote',status:'open',eligibleActorIds:['hero','twin','friend'],
    voterByActorId:{hero:'first',twin:'first',friend:'second'},votes:{hero:'accept'},
    scenarioHostility:{schemaVersion:1,actorId:'hero',npcId:'world-assault'}}
  assert.equal(world.worldVote(vote),vote)
  assert.equal(world.worldVote(vote,true),vote)
  assert.equal(world.worldVote({type:'vote',worldTravel:{schemaVersion:1}},true),null)
  assert.equal(world.worldVote({type:'vote',scenarioTreaty:{}},true),null)
  assert.ok(world.worldVote({type:'vote',worldTravel:{schemaVersion:1}}))
  assert.equal(world.worldVote({...vote,scenarioHostility:{...vote.scenarioHostility,npcId:'astohan-ares'}}),null)
  assert.equal(world.worldVote({...vote,type:'roll'}),null)
  assert.equal(world.worldVote(null),null)
  assert.deepEqual(world.worldVoteStatus(vote,'twin'),{canVote:true,accepted:1,required:2,selected:'accept'})
  assert.deepEqual(world.worldVoteStatus(vote,'friend'),{canVote:true,accepted:1,required:2,selected:undefined})
  assert.equal(world.worldVoteStatus({...vote,votes:{hero:'accept',twin:'accept'}},'friend').accepted,1)
  assert.equal(world.worldVoteStatus(vote,'guest').canVote,false)
  assert.equal(world.worldVoteStatus({...vote,status:'resolved',resolvedOptionId:'decline'},'friend').canVote,false)
  assert.equal(world.worldVoteStatus({...vote,abstainedVoterIds:['second']},'friend').canVote,false)
})

test('Момент патруля переживает переподключение только для голосования о нападении и согласия на заклинание', () => {
  const vote = {type:'vote',createdAt:1800000123456,scenarioHostility:{schemaVersion:1,npcId:'world-assault'}}
  assert.equal(world.patrolPauseAt({agentInteraction:vote}),vote.createdAt)
  assert.equal(world.patrolPauseAt({agentInteraction:{...vote,worldTravel:{},scenarioHostility:undefined}}),undefined)
  assert.equal(world.patrolPauseAt({agentInteraction:{...vote,createdAt:NaN}}),undefined)
  const reaction = (trigger,opened_at) => ({mechanics:{combat:{reaction_window:{trigger,opened_at}}}})
  assert.equal(world.patrolPauseAt(reaction('spell-consent',vote.createdAt)),vote.createdAt)
  assert.equal(world.patrolPauseAt(reaction('attack-hit',vote.createdAt)),undefined)
  assert.equal(world.patrolPauseAt(reaction('spell-consent',undefined)),undefined)
  assert.equal(world.patrolPauseAt({}),undefined)
})

test('Удар на улице использует только оружие ленты и жителя из городского каталога', () => {
  const request = {type:'residentAttack',seq:5,key:'ready',residentId:'baker'}
  const residents = new Set(['baker'])
  const weapons = [
    {key:'ready',name:'Кулак',armed:false},
    {key:'ready',name:'Меч',armed:true,itemId:'sword',attackMode:'melee'},
    {key:'ready',name:'Лук',armed:false,itemId:'bow',attackMode:'ranged',attackAbility:'dex'},
  ]
  for (const weapon of weapons) {
    const street = {residents,weapon}
    assert.deepEqual(world.worldAction({...request, actor_id:'guest', item_id:'other', target_id:'other', weapon:null},[],street),
      {type:request.type,seq:5,residentId:'baker',weapon})
    for (const override of [{residentId:'guest'},{residentId:null},{key:'old'},{seq:-1}]) {
      assert.equal(world.worldAction({...request,...override},[],street),null)
    }
  }
  assert.equal(world.worldAction(request,[]),null)
})

test('Один удар при переходе в бой, дубли ответа и SSE пропускаются', () => {
  const seen = new Set(['rejoin'])
  const hit = {eventId:'hit'}
  const list = [{eventId:'rejoin'},hit,hit]
  assert.deepEqual(world.newFieldEffects(seen,list),[hit])
  assert.deepEqual(world.newFieldEffects(seen,list),[])
  const room = {scene,players:[player],mechanics:{combat:{active:true,world_origin:{
    version:1,center:{x:19,z:23,floor:1},originCell:{x:2,y:2}}}}}
  assert.equal(combat.worldCampActive(room),true)
  assert.equal(world.worldHero(room,player).floor,1)
  const bystander = {...room,worldBystander:{location_id:scene.location_id,x:502,z:3},worldResidents:[{}],worldUnavailableResidents:['guard'],worldScorches:[{}]}
  assert.equal(world.worldHero(bystander,player).x,502)
  const next = mergeTacticalCommandState(bystander,room,{},'after')
  for(const key of ['worldBystander','worldResidents','worldUnavailableResidents','worldScorches'])assert.equal(next[key],undefined)
})

test('Карта у Ареса зависит от личного отправления, карта чужого мира остаётся доступна', () => {
  const state = { scene, awaiting_departure: ['hero'] }
  assert.equal(world.worldMapMode(state, player, true), 'hidden')
  assert.equal(world.worldMapMode(state, { ...player, id: 'guest' }, true), 'overview')
  assert.equal(world.worldMapMode({ scene }, player, true), 'overview')
  assert.equal(world.worldMapMode({ scene }, player, false), 'hidden')
  assert.equal(world.worldMapMode({ scene, mechanics: { combat: { active: true } } }, player, true), 'hidden')
  assert.equal(world.worldMapMode({ scene, mechanics: { crown_trial: { status: 'held' } } }, player, true), 'hidden')
  assert.equal(world.worldMapMode({ scene: { location_id: 'another-world' } }, player, true), 'classic')
  assert.equal(world.worldMapMode({ scene: { ...scene, level: { index: -1 } } }, player, true), 'classic')
})

test('Бой в лагере переживает вход без городской позиции и отдаёт только видимые фигуры и цели', () => {
  const hero = { ...player, x: 0, y: 0 }
  const location_id = 'bandit-camp-a'
  const cells = [0, 1, 2].map(x => ({ x, y: 0, type: 'floor', revealed: x !== 2 }))
  const site = { x: 1106, z: 321, name: 'Луг' }
  const state = {
    scene: { location_id, cells }, state_version: 12,
    mechanics: { combat: { active: true }, positions: { hero: { combat_point: { x: 0.1, z: 0.2 } } } },
    city_jobs: [{ kind: 'bandits', stage: 'investigating', site }],
    enemies: [
      { id: 'enemy', name: 'Вышибала', x: 1, y: 0, alive: true, healthKnown: 'banded', hp: 99, armor: 17 },
      { id: 'hidden', name: 'Скрытый', x: 2, y: 0, alive: true },
    ],
    battleLog: [
      { id: 'attack', type: 'attack', actorId: hero.id, targetId: 'enemy', hpAfter: 99, tactic: 'secret' },
      { id: 'attack2', type: 'attack', actorId: 'hidden', targetId: hero.id },
    ],
  }
  assert.equal(combat.worldCampActive(state), true)
  const position = world.worldHero(state, hero)
  assert.deepEqual([position.x, position.z], [site.x, site.z])
  const hud = { reachable: cells, selectedId: 'hidden', path: cells }
  state.scouts = [
    { ownerId: hero.id, spellId: 'arcane-eye', x: 1, y: 0, cells: [{ x: 2, y: 0, open: true }] },
    { ownerId: 'hidden', spellId: 'secret', x: 1, y: 0 },
  ]
  state.scene.impressions = [
    { id: 'real', form: 'barrel', point: { x: 1, y: 0 }, label: 'Бочка', recognized: false, detail: 'secret', actions: [{ id: 'secret' }] },
    { id: 'hidden', form: 'chest', point: { x: 2, y: 0 }, label: 'secret' },
  ]
  const hiddenState = { ...state, mechanics: { ...state.mechanics, conditions: {
    hero: [{ id: 'hidden', check_total: 99 }], enemy: [{ id: 'hidden' }],
  } } }
  assert.equal(world.worldHero(hiddenState, hero).crouched, true)
  assert.equal(position.crouched, undefined)
  const crouched = combat.projectWorldCombat(hiddenState, hero, [hero], hud)
  assert.deepEqual(crouched.actors.map(actor => actor.crouched), [true, undefined])
  assert.doesNotMatch(JSON.stringify(crouched), /check_total|99/u)
  const dto = combat.projectWorldCombat(state, hero, [hero], hud)
  assert.equal(dto.actors[0].crouched, undefined)
  assert.deepEqual(dto.scouts.map(scout => scout.spellId), ['arcane-eye'])
  assert.equal(dto.scouts[0].cells, undefined)
  assert.deepEqual(dto.impressions.map(item => item.id), ['real'])
  assert.deepEqual(dto.actors.map(actor => actor.id), ['hero', 'enemy'])
  assert.deepEqual(dto.actors[0].point, { x: 0.1, z: 0.2 })
  assert.deepEqual(dto.cells.map(c => c.x), [0, 1])
  assert.deepEqual(dto.path, [{ x: 0, y: 0 }, { x: 1, y: 0 }])
  assert.doesNotMatch(JSON.stringify(dto), /secret|hidden|hpAfter|armor|99/u)
  const message = { locationId: location_id, version: 12 }
  const pick = payload => combat.worldCombatPick({ ...message, ...payload }, dto)
  assert.deepEqual(pick({ actorId: 'enemy', command_type: 'Attack' }), { actorId: 'enemy' })
  assert.equal(pick({ actorId: 'hidden' }), null)
  assert.equal(pick({ actorId: 'enemy', version: 11 }), null)
  assert.equal(pick({ cell: { x: 2, y: 0 } }), null)
  const click = { cell: { x: 1, y: 0 }, point: { x: 1.49, z: 0.1 } }
  assert.deepEqual(pick(click), click)
  assert.equal(pick({ ...click, point: { x: 100, z: 0 } }), null)
  state.city_jobs[0].stage = 'return'
  assert.equal(combat.worldCampActive(state), false)
  state.scene = scene
  state.mechanics.combat.active = false
  state.mechanics.positions.hero.world = { ...scene, x: 1107, z: 321.8 }
  assert.equal(combat.projectWorldCombat(state, hero, [hero], hud), null)
  assert.equal(world.worldHero(state, hero).x, 1107)
})

test('Обычная стычка на поверхности имеет общий отсчёт, подземелье остаётся на доске', () => {
  const state = { scene, mechanics: { combat: { active: true }, positions: { hero: { world: { ...scene, x: 1105, z: 213 } } } } }
  const party = [{ ...player, x: 4, y: 6 }, { id: 'other', x: 7, y: 6 }]
  assert.deepEqual(combat.worldCombatOrigin(state, party), { center: { x: 1105, z: 213 }, originCell: { x: 4, y: 6 } })
  const origin = { center: { x: 1104, z: 211 }, originCell: { x: 3, y: 5 } }
  state.mechanics.combat.world_origin = { version: 1, ...origin }
  assert.deepEqual(combat.worldCombatOrigin(state, [...party].reverse()), origin)
  assert.equal(combat.worldCampActive({ ...state, scene: { ...scene, level: { index: -1 } } }), false)
})

test('Пошаговая прогулка не принимает из окна чужого героя или подмену остатка', () => {
  for (const action of ['start', 'end', 'stop']) {
    const request = { type: 'turn', action, seq: 4 }
    assert.deepEqual(world.worldAction({ ...request, actor_id: 'other', remaining_m: 999 }, []), request)
  }
  assert.equal(world.worldAction({ type: 'turn', action: 'refill', seq: 4 }, []), null)
})

test('заседание открывается только по видимому делу своего героя, в столице сохраняется прежняя сцена', () => {
  const key = 'case-a'
  const state = {
    scene: { ...scene, cells: [{ x: 2, y: 1, revealed: true }, { x: 3, y: 1, revealed: true }] },
    guard_case: { key, actor_id: 'hero', phase: 'inquiry' },
    guard_inquiry: { key, actor_id: 'hero', guard_id: 'patrol', witness_id: 'baker' },
    scene_npcs: [
      { ...scene, id: 'patrol', alive: true, x: 2, y: 1, guard_call: { key, role: 'guard', arrived: true } },
      { ...scene, id: 'baker', alive: true, x: 3, y: 1, guard_call: { key, role: 'witness' } },
    ],
  }
  assert.equal(world.worldJustice(state, player).venue, 'inquiry')
  state.guard_case.venue = 'court'
  assert.equal(world.worldJustice(state, player).venue, 'court')
  assert.equal(world.worldAvailable(state, player), false)
  assert.equal(world.worldJustice(state, { ...player, id: 'other' }), undefined)
  assert.equal(world.worldJustice({ ...state, awaiting_departure: ['hero'] }, player), undefined)
  assert.equal(world.worldJustice({ ...state, mechanics: { combat: { active: true } } }, player), undefined)
  state.scene.cells[1].revealed = false
  assert.equal(world.worldJustice(state, player), undefined)
})

test('камера, проверка побега и освобождение используют номер дела и место из проекции', () => {
  const card = { key: 'held', actor_id: 'hero', phase: 'custody', venue: 'prison' }
  const state = { scene, guard_case: card, mechanics: { positions: { hero: { world: { ...scene, x: 1124, z: 192.65 } } } } }
  assert.equal(world.worldJustice(state, player).venue, 'prison')
  assert.equal(world.worldAvailable(state, player), false)
  assert.equal(world.worldJustice({ ...state, guard_case: { ...card, venue: undefined } }, player), undefined)
  const pendingCheck = { playerId: 'hero', command: { command_type: 'ResolveGuardEncounter', resolution: 'escape', case_key: 'held' } }
  assert.equal(world.worldJustice({ ...state, pendingCheck }, player).venue, 'prison')
  pendingCheck.command.case_key = 'wrong'
  assert.equal(world.worldJustice({ ...state, pendingCheck }, player), undefined)
  state.guard_case = { ...card, phase: 'wanted', venue: undefined }
  state.mechanics.positions.hero.world.z = 187
  assert.equal(world.worldJustice(state, player), undefined)
  assert.equal(world.worldAvailable(state, player), true)
  assert.equal(world.worldHero(state, player).z, 187)
})

test('городской плен выживших не переносит героев из пролога и не остаётся после приговора', () => {
  const trial = { status: 'held', survivors: ['hero'], venue: 'prison' }
  const state = { scene, mechanics: { crown_trial: trial } }
  assert.equal(world.worldJustice(state, { ...player, hp: 0 }).crown, true)
  assert.equal(world.worldAvailable(state, player), false)
  assert.equal(world.worldJustice(state, { ...player, id: 'other' }), undefined)
  assert.equal(world.worldJustice({ ...state, awaiting_departure: ['hero'] }, player), undefined)
  trial.status = 'released'
  assert.equal(world.worldJustice(state, player), undefined)
})

test('Открытый мир доступен на поверхности Асстохана, но не во время боя или задержания', () => {
  assert.equal(places.length, 14)
  for (const p of places) {
    const state = { scene: { location_id: p.id } }
    assert.ok(world.worldAvailable(state, player))
    const hero = world.worldHero(state, player)
    assert.deepEqual([hero.locationId, hero.x, hero.z], [p.id, p.x, p.z + (p.id === scene.location_id ? 8 : 0)])
  }
  for (const state of [{ scene: { location_id: 'outside' } }, { scene: { ...scene, level: { index: -1 } } },
    { scene, mechanics: { combat: { active: true } } }, { scene, guard_case: { phase: 'custody' } },
    { scene, mechanics: { movement: { hero: { current_speed: 0 } } } }, { scene, pendingCheck: {} }]) {
    assert.equal(world.worldAvailable(state, player), false)
  }
  assert.equal(world.worldAvailable({ scene }, { ...player, hp: 0 }), false)
  assert.equal(world.worldAvailable({ scene, awaiting_departure:['hero'] }, player), false)
  assert.equal(world.worldAvailable({ scene, awaiting_departure:['other'] }, player), true)
})

test('Окно получает только видимую модель и позицию на текущей карте', () => {
  const pos = { ...scene, x: 1105, z: 226 }
  const state = { scene, mechanics: { positions: { hero: { world: pos } } }, actor_appearances: { hero: { model: 'visible' } } }
  const hero = world.worldHero(state, player)
  assert.equal(hero.x, pos.x)
  assert.equal(hero.z, pos.z)
  assert.deepEqual(hero.actor.appearance, state.actor_appearances.hero)
  assert.ok(!JSON.stringify(hero).includes('secret'))
  assert.equal(world.worldBalance(player), 12.38)
  pos.location_id = 'astohan-mirror-lake'
  assert.equal(world.worldHero(state, player).z, 224)
})

test('Событие требует одновременно своё окно, источник и канал', () => {
  const frame = {}
  const origin = 'http://localhost:4173'
  const event = { source: frame, origin, data: { channel: world.worldChannel } }
  assert.ok(world.fromWorld(event, frame, origin))
  for (const change of [{ source: {} }, { source: null }, { origin: 'https://other.invalid' }, { data: {} }]) {
    assert.equal(world.fromWorld({ ...event, ...change }, frame, origin), false)
  }
  assert.equal(world.fromWorld({ ...event, source: null }, null, origin), false)
})

test('3D-клиент не выбирает героя, цену и команду партии', () => {
  const vendors = [{ id: 'a', stock: [{ stock_id: 'b' }] }]
  const move = { type: 'move', seq: 1, path: [{ x: 1105, z: 225 }] }
  assert.deepEqual(world.worldAction({ ...move, actor_id: 'other', path: [{ ...move.path[0], location_id: 'other' }] }, vendors), move)
  assert.deepEqual(world.worldAction({type:'water',seq:3,actor_id:'other',quantity:100,x:0},vendors),{type:'water',seq:3})
  assert.equal(world.worldAction({type:'water',seq:-2},vendors),null)
  const jump = { ...move.path[0], jump: true }
  assert.deepEqual(world.worldAction({ ...move, path: [{ ...jump, strength: 30 }] }, vendors), { ...move, path: [jump] })
  for (const path of [[jump, jump], [{ ...jump, jump: 1 }], [], [null], [{ x: Infinity, z: 5 }], Array(129).fill(move.path[0])]) {
    assert.equal(world.worldAction({ ...move, path }, vendors), null)
  }
  const request = { type: 'shop', npcId: 'a', seq: 2 }
  const trade = { ...request, side: 'buy', quantity: 1, price_cp: 0, actor_id: 'other' }
  assert.deepEqual(world.worldAction(trade, vendors), request)
  for (const change of [{ type:'trade' }, { seq: 0.4 }, { npcId: 'd' }]) {
    assert.equal(world.worldAction({ ...trade, ...change }, vendors), null)
  }
})

test('Ответ Ареса снимает ожидание своего героя даже при отсутствии поля в проекции', () => {
  const ready = { scene, players:[player], activePlayerId:player.id, messages:[] }
  const waiting = { ...ready, awaiting_departure:[player.id] }
  for (const merge of [
    (before,after) => mergeTacticalCommandState(before,after,{},'departure'),
    (before,after) => mergeAuthoritativeState(before,{authoritative_state:after}),
  ]) {
    assert.equal(world.worldAvailable(merge(waiting,ready),player),true)
    assert.equal(world.worldAvailable(merge(ready,waiting),player),false)
    assert.deepEqual(merge(waiting,{ ...ready, awaiting_departure:['other'] }).awaiting_departure,['other'])
  }
})

test('Доска передаёт только номер заказа и выбранное действие, а оплату назначает сервер', () => {
  for (const jobAction of ['accept','inspect','complete','claim']) {
    const action = { type:'job', seq:3, jobId:'city-cargo-1', jobAction }
    assert.deepEqual(world.worldAction({ ...action, actor_id:'other', reward_cp:90000, proof:'x' }, []),action)
    for (const forged of [{ jobAction:'pay' }, { jobId:'' }, { jobId:'../cargo' }, { seq:-1 }]) {
      assert.equal(world.worldAction({ ...action, ...forged }, []),null)
    }
  }
})

test('После сдачи заказа и ухода из региона в проекции не остаются прежние цели', () => {
  const active = { scene, players:[player], activePlayerId:player.id, messages:[],
    city_jobs:[{ id:'city-cargo-1', stage:'active', site:{ x:10, z:12 } }] }
  const done = { ...active, city_jobs:[{ id:'city-cargo-1', stage:'done' }] }
  const outside = { scene, players:[player], activePlayerId:player.id, messages:[] }
  for (const merge of [
    (before,after) => mergeTacticalCommandState(before,after,{},'city-cargo'),
    (before,after) => mergeAuthoritativeState(before,{authoritative_state:after}),
  ]) {
    assert.deepEqual(merge(active,done).city_jobs,done.city_jobs)
    assert.equal(merge(active,outside).city_jobs,undefined)
  }
})

test('Наведение заказа использует только текущую открытую цель и ведёт к двери до сдачи', () => {
  const from = { x: 1100, z: 205 }
  const site = { x: 1100, z: 221, name:'Дорога' }
  assert.equal(jobs.jobBearing(from,site),'16 м на юг')
  assert.equal(jobs.jobBearing(site,from),'16 м на север')
  assert.equal(jobs.jobBearing(from,{ x:1102,z:205 }),'Вы рядом')
  assert.equal(jobs.jobTarget({ stage:'offered',site }),undefined)
  assert.equal(jobs.jobTarget({ stage:'active',site }),site)
  assert.equal(jobs.jobTarget({ stage:'investigating',site }),site)
  assert.equal(jobs.jobTarget({ stage:'return',site }),jobs.clerkDoor)
  assert.equal(jobs.jobTarget({ stage:'done',site }),undefined)
  assert.equal(jobs.jobPay({ reward_cp:1850 }),'18,5 зм')
})
test('Проекция боя сохраняет метрические повороты и размер только в раскрытой области', () => {
  const hero = { ...player, x: 0, y: 0, footprint: { version: 1, size: 2 } }
  const cells = [0,1,2,3,4,5].map(i => ({ x: i%3, y: Math.floor(i/3), type: 'floor', revealed: i%3 !== 2 }))
  const path = [{ x: .21, z: 0 }, { x: .2, z: .42 }, { x: 1.51, z: .42 }]
  const state = {
    scene: { ...scene, cells }, mechanics: { combat: { active: true } },
    battleLog: [{ id: 'm', type: 'move', actorId: hero.id, combatPath: path }],
  }
  const project = () => combat.projectWorldCombat(state,hero,[hero],{
    reachable: [], movementMode: true, preview: { point: path.at(-1), path, valid: true, label: '1,73 м' },
  })
  const dto = project()
  assert.equal(dto.actors[0].side, 2)
  assert.deepEqual(dto.battleLog[0].combatPath,path)
  assert.deepEqual(dto.preview.path,path)
  path[1] = { x: 3.1, z: .42 }
  cells[4].revealed = false
  const limited = project()
  assert.equal(limited.actors[0].side,1)
  assert.equal(limited.battleLog[0].combatPath,undefined)
  assert.deepEqual(limited.preview.path,[])
})

test('Дорожная встреча передаёт серверу выбор и убирает устаревшие ответы обоим игрокам', () => {
  const request = { type:'road', seq:1, roadId:'snare', roadAction:'fight' }
  assert.deepEqual(world.worldAction({ ...request, actor_id:'guest', stage:'done', reward:55 }, []), request)
  for (const bad of [{roadId:''},{roadAction:'../start'},{roadAction:5},{seq:-1}]) {
    assert.equal(world.worldAction({ ...request,...bad }, []), null)
  }
  const state = { scene, players:[player], activePlayerId:player.id, messages:[] }
  const before = { ...state, road_events:[{ id:'snare', stage:'examined', choices:[{id:'fight'}] }] }
  const after = { ...state, road_events:[{ id:'snare', stage:'done', choices:[] }] }
  for(const merge of [
    (a,b) => mergeTacticalCommandState(a,b,{},'advance-road'),
    (a,b) => mergeAuthoritativeState(a,{authoritative_state:b}),
  ]){
    assert.deepEqual(merge(before,after).road_events,after.road_events)
    assert.equal(merge(before,state).road_events,undefined)
  }
})

test('Захват и освобождение на улице заменяют список отсутствующих в ответах хода и рассказа',()=>{
  const before={scene,players:[player],activePlayerId:player.id,messages:[]}
  const captive={...before,worldUnavailableResidents:['shopkeeper']}
  const released={...before,worldResidents:[{id:'shopkeeper',hp:4,maxHp:4,dead:false,position:{x:1,z:2,floor:0}}]}
  for(const merge of [
    (a,b)=>mergeTacticalCommandState(a,b,{},'street'),
    (a,b)=>mergeAuthoritativeState(a,{authoritative_state:b}),
  ]){
    const held=merge(before,captive)
    assert.deepEqual(held.worldUnavailableResidents,['shopkeeper'])
    assert.equal(held.worldResidents,undefined)
    assert.equal(merge(held,before).worldUnavailableResidents,undefined)
    const free=merge(held,released)
    assert.equal(free.worldUnavailableResidents,undefined)
    assert.deepEqual(free.worldResidents,released.worldResidents)
  }
})

test('Планы городов доступны только в текущем городе или у известных точек полноценной карты',()=>{
  const locations=['here','known','visited','hidden','no-plan'].map(id=>({
    id,known:id==='known'||id==='no-plan',visited:id==='visited',cityOverview:id==='no-plan'?undefined:{districts:[]},
  }))
  const map={currentLocationId:'here',locations,width:800,height:500,regions:[],routes:[]}
  assert.deepEqual(world.visibleCityPlans(map),['here','known','visited'])
  assert.deepEqual(world.visibleCityPlans({...map,currentLocationId:'known'}),['known','visited'])
  assert.equal(world.roadAtlasAvailable(undefined),false)
  assert.equal(world.roadAtlasAvailable({...map,width:0}),false)
  assert.deepEqual(world.visibleCityPlans({locations,routes:[]}),[])
})
