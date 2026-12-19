// После сборки клиента и Rust с test-hooks задайте SKAZANIE_RUST_SERVER_BIN и DND_DATA_DIR.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait, withBrowser } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { cityState } from '../test/shared-world-spell-fixture.mjs'
import { frame, openParty, press, clickChoice, returnFromJournal } from './open-world-errands.mjs'

const code = 'CITY-PARTY-RIBBON'
const output = resolve(REPO_ROOT, 'tmp/hud-party-qa', String(Date.now()))
const size = { width: 1440, height: 900 }
const snap = (page, name) => page.screenshot(resolve(output, name + '.png'), { fullPage: false })
const dist = (a,b) => Math.hypot(a.x-b.x, a.z-b.z)
const cleanup = []
await mkdir(output, { recursive:true })
console.log(output)
try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    storagePrefix:'skazanie-party-ribbon-', env:{ DND_DATA_DIR:process.env.DND_DATA_DIR || REPO_ROOT },
  })
  const {client:admin} = await setupAdmin(server)
  const state = await cityState(code)
  await createCampaign(admin, { code, state })
  const seats = await Promise.all(state.players.map(({id}) => addPlayer(server, admin, code, {heroIds:[id]})))
  const read = async i => expectStatus(await seats[i].client.get('/api/rooms/' + code)).state
  await withBrowser({gpu:true, pageCount:2, timeoutMs:90000, windowSize:size}, async ({pages}) => {
    const errors = [], moves = [[],[]]
    try {
      for (const i of [1,0]) {
        const page = pages[i], id = state.players[i].id
        await page.command('Page.bringToFront')
        await page.command('Emulation.setDeviceMetricsOverride', {...size, deviceScaleFactor:1, mobile:false})
        page.on('Network.requestWillBeSent', ({request}) => {
          if (!request.postData?.includes('MoveActor')) return
          const payload = JSON.parse(request.postData)
          const command = payload.command || payload
          if (command.world_walk?.path.length) moves[i].push(command.actor_id)
        })
        await openParty(page,server.baseUrl,code,id,seats[i].client,errors)
        await page.waitForSelector('.world-party-member[data-own=false]')
        console.log('В мире',id)
      }
      for (const page of pages) assert.equal(await page.evaluate(()=>document.visibilityState),'visible')
      await checkFollow(pages,read,moves)
      await checkMenus(pages,state)
      await checkDisconnect(pages)
      assert.deepEqual(errors,[])
    } catch (error) {
      console.error(errors,moves)
      for (const [i,page] of pages.entries()) {
        await snap(page,'error-'+i).catch(()=>{})
        console.log(await page.evaluate(frame=>[document.querySelector('.world-party-member[data-own=false]')?.getAttribute('aria-label'),
          document.querySelector(frame)?.contentWindow.partyError, document.body.innerText.slice(0,250)],frame).catch(()=>null))
      }
      throw error
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
}

async function checkFollow([me,friend],read,moves) {
  const link = '.world-party-member[data-linked=true]'
  await me.waitFor(()=>document.querySelector('.world-party-member[data-own=false]')?.getAttribute('aria-label').includes('Идти следом'),{label:'Руна в сети рядом с Миртой'})

  // Сверяем подтверждения из 3D-окна и присутствие в каждом снимке. Состояние кнопки может
  // уже стать неактивным до второго G, если связь оборвалась во время шага.
  await me.evaluate(frame=>{
    const child=document.querySelector(frame).contentWindow
    window.linkEvents=[]
    window.memberEvents=[]
    window.addEventListener('message',e=>{
      if(e.source===child && e.data?.channel==='skazanie:stormberg' && e.data.type==='following') {
        window.linkEvents.push(e.data.target ?? null)
      }
    })
    child.addEventListener('message',e=>{
      if(e.source===window && e.data?.channel==='skazanie:stormberg' && e.data.type==='state') {
        window.memberEvents.push(e.data.heroes.map(h=>[h.id,h.online,h.z]))
      }
    })
  },frame)
  await press(me,'g','KeyG',71)
  await me.waitForSelector(link)
  await snap(me,'linked')
  const positions = async () => {
    const {mirta,runa} = (await read(0)).mechanics.positions
    return [mirta.world,runa.world]
  }
  const [a,b] = await positions()
  await friend.command('Page.bringToFront')
  await friend.evaluate(frame=>document.querySelector(frame).contentWindow.focus(),frame)
  const key = type=>friend.command('Input.dispatchKeyEvent',{type,key:'w',code:'KeyW',windowsVirtualKeyCode:87})
  await key('keyDown')
  await wait(1350)
  await key('keyUp')
  await me.waitFor((frame,start)=>{
    const heroes=document.querySelector(frame).contentWindow.partyState?.heroes
    const a=heroes?.find(h=>h.id==='mirta'), b=heroes?.find(h=>h.id==='runa')
    return a && b && start-b.z>=4 && Math.hypot(a.x-b.x,a.z-b.z)<2
  },{args:[frame,b.z],label:'Оба шага подтверждены',timeoutMs:10000})
  const [c,d] = await positions()
  console.log('Движение',a,b,c,d,dist(a,c),dist(b,d),dist(c,d),moves)
  await me.command('Page.bringToFront')
  await snap(me,'walk')
  const before = await me.evaluate(()=>({events:window.linkEvents,heroes:window.memberEvents}))
  console.log('Перед вторым G',JSON.stringify(before))
  assert.deepEqual(before.events,['runa'],'Связь должна сохраниться до повторного G')
  assert.ok(before.heroes.length > 0 && before.heroes.every(row=>row.length===2 && row.every(([,online])=>online===true)),'Во время хода оба игрока остаются в сети')
  assert.ok(await me.evaluate(s=>!!document.querySelector(s),link))
  assert.ok(dist(b,d)>=4 && dist(b,d)<=5,'Руна прошла 4–5 м')
  assert.ok(dist(a,c)>3 && dist(c,d)<2,'Мирта прошла следом')
  for (const [i,id] of ['mirta','runa'].entries()) assert.deepEqual([...new Set(moves[i])],[id])
  await press(me,'g','KeyG',71)
  await me.waitForSelector('.world-party-rail [aria-pressed=false]')
  assert.equal(await me.evaluate(s=>!!document.querySelector(s),link),false)
  await snap(me,'unlinked')
  assert.deepEqual(await me.evaluate(()=>window.linkEvents),['runa',null])
}

async function checkMenus(pages,state) {
  const pouch = state.players[0].inventory[0].name
  assert.ok(pouch)
  for (const [i,page] of pages.entries()) {
    await page.command('Page.bringToFront')
    await press(page,'Tab','Tab',9)
    await page.waitForSelector('.party-page .party-hero-card.locked')
    for (const section of ['Сводка','Навыки и умения','Заклинания','Реакции','Вещи']) {
      const index = await page.evaluate(name=>Array.from(document.querySelectorAll('.party-sections label'))
        .findIndex(label=>label.textContent.trim()===name),section)
      assert.ok(index>=0,section)
      const label = '.party-sections label:nth-child('+(index+1)+')'
      await page.click(label)
      await page.waitForSelector(label+' input:checked',{visible:false})
      assert.equal(await page.evaluate(()=>document.querySelectorAll('.party-hero-card.locked button').length),0)
    }
    const items = await page.evaluate(()=>({
      my:document.querySelector('.party-hero-card.selected .party-notes')?.innerText,
      other:document.querySelector('.party-hero-card.locked .party-notes')?.innerText || '',
      all:document.querySelector('.party-page').innerText,
    }))
    assert.equal(items.other,'')
    assert.ok(items.my.includes(i?'Инвентарь пуст':pouch))
    assert.equal(items.all.includes(pouch),!i)
    await snap(page,'items-'+i)
    console.log('Вкладки отряда и личные вещи',state.players[i].id)
    await page.click('.rail-item[aria-label="Игровая комната"]')
    await returnFromJournal(page,state.players[i].id)
    await page.waitForSelector('.world-party-rail')
    await snap(page,'return-'+i)
  }
  const page = pages[1]
  const zoom = ()=>page.evaluate(frame=>document.querySelector(frame).contentDocument
    .querySelector('[aria-label="Сбросить масштаб мини-карты"]').textContent,frame)
  const before = await zoom()
  await clickChoice(page,'[aria-label="Приблизить мини-карту"]',async()=>{})
  const larger = await zoom()
  assert.notEqual(before,larger)
  await clickChoice(page,'[aria-label="Отдалить мини-карту"]',async()=>{})
  assert.equal(await zoom(),before)
  console.log('Масштаб',before,larger,before)
  await clickChoice(page,'.radar-rest',async()=>{})
  await page.waitForSelector('.ribbon-rest')
  await snap(page,'rest')
  await page.click('.ribbon-rest-close')
  await page.waitFor(()=>!document.querySelector('.ribbon-rest'),{label:'Закрыть привал'})
  console.log('Привал открыт и закрыт')
}

async function checkDisconnect([me,friend]) {
  await me.command('Page.bringToFront')
  await me.waitForSelector('.world-party-member[data-own=false][aria-label*="Идти следом"]')
  await press(me,'g','KeyG',71)
  await me.waitForSelector('.world-party-member[data-linked=true]')
  await friend.close()
  await me.waitForSelector('.world-party-member[data-own=false][data-linked=false][aria-label*="Игрок не в сети"]',{timeoutMs:45000})
  await snap(me,'offline')
  console.log('Выход Руны разорвал связь')
}
