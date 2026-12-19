// После pnpm build и сборки Rust с test-hooks задайте SKAZANIE_RUST_SERVER_BIN.
// Сценарий использует две обычные учётные записи и отдельное временное хранилище.
import { returnToBoard } from './return-to-board.mjs'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState } from '../test/kit/fixtures.mjs'

// С --departure создаётся новая партия с аудиенцией, без него — прежняя запись.
const departure = process.argv.includes('--departure')
const code = departure ? 'OPEN-WORLD-INTRO' : 'OPEN-WORLD-BROWSER'
const players = [
  { id: 'lada', character: 'Лада', characterClass: 'barbarian', level: 7, hp: 68, maxHp: 68, inventory: [] },
  { id: 'gleb', character: 'Глеб', characterClass: 'fighter', level: 7, hp: 60, maxHp: 60, inventory: [] },
]
const timeoutMs = 90000
const { vendors } = JSON.parse(await readFile(new URL('../data/stormberg-shops.json', import.meta.url)))
const vendor = vendors.find(v => v.name === 'Алхимическая лавка «Вереск»')
const route = '/api/campaigns/'+code+'/merchants/'+vendor.id
const market = '.open-world-party .city-trade'
const kit = 'herbalism-kit', potion = 'potion-of-healing'
const product = id => vendor.stock.find(item => item.stock_id === id)
const price = (view,id) => view.buy_quotes.find(q => q.stock_id === id).unit_price_cp
const money = player => {
  const { copper, silver, gold, platinum } = player.currency
  return copper + silver*10 + gold*100 + platinum*1000
}
async function buyer(client) {
  return expectStatus(await client.get('/api/rooms/'+code)).state.players.find(p => p.id==='gleb')
}
async function quote(client) {
  const view = expectStatus(await client.get(route+'?actor_id=gleb')).merchant_view
  assert.equal(view.actor_id, 'gleb')
  assert.equal(view.merchant.id, vendor.id)
  return view
}
const output = resolve(REPO_ROOT, 'tmp', 'open-world', 'storm-polish', departure ? 'party' : 'legacy-party')
const cleanup = []
const failures = []
const warnings = new Set()
const court = '.cinematic-dialogue[data-actor="astohan-ares"]'
const frameSelector = '.open-world-party iframe'

async function portrait(page, heroId) {
  await page.waitFor(root => {
    const scene = document.querySelector(root)
    const canvas = scene?.querySelector('canvas[data-portrait="ready"]')
    if (!canvas || !canvas.width || !canvas.height) return false
    const box = canvas.getBoundingClientRect()
    return box.width > 100 && box.height > 100 && box.right > 0 && box.bottom > 0 &&
      box.left < innerWidth && box.top < innerHeight && getComputedStyle(canvas).visibility === 'visible'
      && !!scene.querySelector('.cinematic-quote')?.textContent.trim()
  }, {args:[court], timeoutMs:30000, label:'Кадр Ареса и его реплика'})
  await page.screenshot(resolve(output,heroId+'-ares-first.png'), {fullPage:false})
}

async function courtHistory(page, label, oldReply) {
  await page.waitFor((root,oldReply) => {
    const reply = document.querySelector(root+' .cinematic-quote')?.textContent.trim()
    return Boolean(reply && reply !== oldReply)
  }, {args:[court,oldReply],label:'Арес ответил на выбранную реплику'})
  const next = court+' .cinematic-more'
  await page.waitForSelector(next)
  for (let step=0; step<10; step++) {
    const [before, end] = await page.evaluate(root => {
      const text = document.querySelector(root+' .cinematic-quote')
      return [text.scrollTop, text.scrollTop + 1 >= text.scrollHeight - text.clientHeight]
    },court)
    if (end) break
    await page.waitFor(selector => document.querySelector(selector).textContent.includes('Дальше'),{args:[next]})
    await page.click(next)
    await page.waitFor((root,y) => document.querySelector(root+' .cinematic-quote').scrollTop>y,
      {args:[court,before],label:'Дальше показывает продолжение ответа Ареса'})
  }
  await page.waitFor(selector => document.querySelector(selector).textContent.includes('К началу'),{args:[next],label:'Конец ответа Ареса'})
  await page.screenshot(resolve(output,'ares-end.png'),{fullPage:false})
  await page.click(next)
  await page.waitFor(root => document.querySelector(root+' .cinematic-quote').scrollTop===0,{args:[court],label:'Возврат к началу ответа'})
  await page.click(court+' .cinematic-history-toggle')
  await page.waitFor((root,label) => {
    const history = document.querySelector(root+' .cinematic-history')
    return history?.getClientRects().length && history.textContent.includes(label)
  }, {args:[court,label],label:'Выбранная реплика записана в истории Ареса'})
  assert.equal(await page.evaluate(() => !!document.querySelector('.open-world-party')),false)
  await wait(650)
  await page.screenshot(resolve(output,'ares-history.png'), {fullPage:false})
  await page.click(court+' .cinematic-history-toggle')
  await page.waitFor(root => !document.querySelector(root+' .cinematic-history')?.getClientRects().length,
    {args:[court],label:'История Ареса закрылась'})
  await page.waitForSelector(court+' .royal-departure button:enabled')
}

async function audience(page, client, heroId) {
  const room = async () => expectStatus(await client.get('/api/rooms/'+code)).state
  const initial = await room()
  assert.deepEqual(initial.awaiting_departure,[heroId])
  await page.waitFor(() => document.querySelector('.sp-skip, .royal-audience[open], .neutral-token') !== null, {timeoutMs:30000})
  if (await page.evaluate(() => !!document.querySelector('.sp-skip'))) {
    await page.screenshot(resolve(output,heroId+'-prologue.png'), {fullPage:false})
    await page.click('.sp-skip')
  }
  const king = '.neutral-token[data-actor-id="astohan-ares"]'
  await page.waitForSelector(king, {timeoutMs:30000})
  // Жетон появляется раньше загрузки фигур. Аудиенция может открыться
  // уже между наведением и нажатием, перехватив клик по королю.
  const overlays = '.royal-audience[open], .audio-mixer-done'
  const ready = () => page.waitFor(overlays => {
    document.querySelector('.royal-audience[open] [title*="Пропустить"]')?.click()
    document.querySelector('.audio-mixer-done')?.click()
    return !document.querySelector(overlays)
  }, {args:[overlays], timeoutMs:30000,label:'Завершение аудиенции'})
  assert.equal(await page.evaluate(() => !!document.querySelector('.open-world-entry:enabled')), false)
  const talk = async () => {
    const talkButton = '.merchant-approach-confirm:enabled, .npc-menu-primary:enabled'
    await ready()
    await page.click(king)
    await page.waitForSelector(talkButton+', '+overlays)
    if (await page.evaluate(selector => !!document.querySelector(selector), overlays)) {
      await ready()
      if (!await page.evaluate(selector => !!document.querySelector(selector), talkButton)) await page.click(king)
    }
    await page.waitForSelector(talkButton)
    await page.click(talkButton)
    await page.waitForSelector('.npc-dialogue-options')
  }
  await talk()
  await portrait(page,heroId)
  await page.waitForSelector(court+' .dialogue-input .voice-input-button')
  const greeting = await page.evaluate(root => document.querySelector(root+' .cinematic-quote').textContent.trim(),court)
  if(heroId==='gleb')assert.doesNotMatch(greeting,/Счастливого пути.*Берегите карту/iu,'Арес не прощается со вторым героем до его отъезда')
  for (const id of ['task','depart']) {
    const current = await room()
    const option = current.scene_dialogues['astohan-ares'].options.find(o => o.id === id)
    assert.ok(option, id)
    if (!await page.evaluate(() => !!document.querySelector('.npc-dialogue-options'))) await talk()
    if (id === 'depart') {
      await page.waitForSelector('.royal-departure button:enabled')
      await wait(650)
      await page.screenshot(resolve(output,heroId+'-ares.png'),{fullPage:false})
      await page.click('.royal-departure button')
    } else {
      await page.waitFor(label => [...document.querySelectorAll('.npc-dialogue-options button:enabled')]
        .some(b => b.textContent.includes(label)),{args:[option.label],label:option.label})
      await page.evaluate(label => [...document.querySelectorAll('.npc-dialogue-options button:enabled')]
        .find(b => b.textContent.includes(label)).click(),option.label)
    }
    await page.waitFor(async (code,heroId,id) => {
      const {state} = await (await fetch('/api/rooms/'+code)).json()
      return id === 'task' ? state.scene_dialogues['astohan-ares'].options.some(o => o.id === 'depart')
        : !state.awaiting_departure?.includes(heroId)
    }, {args:[code,heroId,id],intervalMs:350,label:'Ответ на '+id})
    if (id === 'task') {
      assert.equal(await page.evaluate(() => !!document.querySelector('.open-world-entry:enabled')), false)
      await courtHistory(page,option.label,greeting)
      assert.deepEqual((await room()).awaiting_departure,[heroId])
    }
  }
  console.log(heroId, 'получено поручение и разрешение на путь')
}
async function open(page, origin, client, heroId) {
  const split = client.cookie.indexOf('=')
  await page.command('Network.enable')
  await page.command('Network.setCookie', { name: client.cookie.slice(0,split), value: client.cookie.slice(split+1), url: origin, httpOnly: true })
  page.on('Log.entryAdded', ({entry}) => {
    if (/content security policy|blob:|texture/i.test(entry.text)) failures.push(entry.text.replace(/blob:[^ ]+/gu, 'blob').slice(0, 100))
  })
  await page.command('Log.enable')
  page.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => failures.push(e.exception?.description ?? e.text))
  page.on('Runtime.consoleAPICalled', ({ args }) => {
    const text = args.map(a => a.value).join(' ')
    if (/Couldn't load texture|blob:/i.test(text)) failures.push(text.replace(/blob:[^ ]+/gu, 'blob').slice(0,100))
    if (/GL_INVALID|shader error|WebGLProgram.*error/iu.test(text)) failures.push(text.slice(0, 500))
    else if (/WebGLProgram/iu.test(text)) warnings.add(text.slice(0, 140))
  })
  await page.command('Page.addScriptToEvaluateOnNewDocument', { source: `
    if (window === top && ${!departure}) localStorage.setItem('skazanie-audience:${code}:${heroId}', '1')
    else window.addEventListener('message', e => {
      if(e.origin !== location.origin || e.source !== parent || e.data?.channel !== 'skazanie:stormberg') return
      if(e.data.type === 'state') window.partyState = e.data
      if(e.data.type === 'error') window.partyError = e.data.message
    })
  ` })
  await page.navigate(origin+'/?room='+code)
  if (departure) await audience(page,client,heroId)
  await page.waitFor(id => {
    document.querySelector('.audio-mixer-done')?.click()
    const w = document.querySelector('.open-world-party iframe')?.contentWindow
    return w?.partyState?.hero.id === id && w.document.querySelector('#loading')?.hidden
  }, { args: [heroId], timeoutMs, label: 'Загрузка мира для '+heroId })
  console.log(heroId, 'мир загружен')
  assert.equal(await page.evaluate(() => document.querySelector('.open-world-party iframe').contentWindow.partyState.hero.actor.kind), 'hero')
}
async function walk(page, key) {
  await page.command('Page.bringToFront')
  await page.evaluate(() => document.querySelector('.open-world-party iframe').contentWindow.focus())
  const params = { key, code: 'Key'+key.toUpperCase(), windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) }
  await page.command('Input.dispatchKeyEvent', { type: 'keyDown', ...params })
  if(key==='a'){
    const space={key:' ',code:'Space',windowsVirtualKeyCode:32}
    await page.command('Input.dispatchKeyEvent',{type:'keyDown',...space})
    await page.command('Input.dispatchKeyEvent',{type:'keyUp',...space})
    await page.waitFor(()=>document.querySelector('.open-world-party iframe').contentDocument.querySelector('#world').dataset.airborne==='true',{timeoutMs:2500,label:'Прыжок героя в партии'})
  }
  await wait(1250)
  await page.command('Input.dispatchKeyEvent', { type: 'keyUp', ...params })
  await page.waitFor(() => {
    const w = document.querySelector('.open-world-party iframe')?.contentWindow
    const hero = w?.partyState?.hero
    return w?.partyError || (hero && Math.hypot(hero.x-1104,hero.z-224) > .05)
  }, { timeoutMs: 25000, label: 'Подтверждённое перемещение' })
  assert.equal(await page.evaluate(() => document.querySelector('.open-world-party iframe').contentWindow.partyError), undefined)
}
async function walkTo(page, waypoints) {
  await page.evaluate(() => document.querySelector('.open-world-party iframe').contentWindow.focus())
  for (const [axis, target] of waypoints) {
    await page.evaluate(async (axis, target) => {
      const w = document.querySelector('.open-world-party iframe').contentWindow
      const canvas = w.document.querySelector('#world')
      const at = () => Number(canvas.dataset[axis])
      const sign = Math.sign(target - at())
      const code = axis === 'x' ? (sign > 0 ? 'KeyD' : 'KeyA') : (sign > 0 ? 'KeyS' : 'KeyW')
      const start = performance.now()
      w.dispatchEvent(new w.KeyboardEvent('keydown', { code }))
      try {
        while ((target - at())*sign > .08) {
          if (w.partyError || performance.now()-start > 30000) throw new Error(w.partyError || 'Путь прервался '+canvas.dataset.x+', '+canvas.dataset.z)
          await new Promise(resolve => w.requestAnimationFrame(resolve))
        }
      } finally {
        w.dispatchEvent(new w.KeyboardEvent('keyup', { code }))
      }
    }, axis, target)
    console.log('Пройдено до', axis, target)
  }
}

async function speak(page, text, tone) {
  await page.evaluate(selector => document.querySelector(selector).contentDocument.querySelector('.world-line-input').focus(), frameSelector)
  await page.command('Input.insertText',{text})
  await page.waitFor((selector,text) => {
    const doc = document.querySelector(selector).contentDocument
    return doc.querySelector('.world-line-input').value===text && !!doc.querySelector('.world-say button[type=submit]:enabled')
  }, {args:[frameSelector,text],label:'Поле свободной реплики'})
  if (tone === 'warm') {
    for (const type of ['keyDown','keyUp']) {
      await page.command('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
    }
  } else await page.evaluate(selector => document.querySelector(selector).contentDocument.querySelector('.world-say button[type=submit]').click(),frameSelector)
  await page.waitFor((selector,tone) => {
    const doc = document.querySelector(selector).contentDocument
    return !!doc.querySelector('[data-world-tone="'+tone+'"] .cinematic-quote')?.getClientRects().length
  }, {args:[frameSelector,tone],label:'Реакция алхимика на фразу «'+text+'»'})
  await wait(900)
  await page.screenshot(resolve(output,'alchemist-'+tone+'.png'),{fullPage:false})
}

async function alchemist(page) {
  await page.waitFor(selector => {
    const doc = document.querySelector(selector).contentDocument
    const canvas = doc.querySelector('.cinematic-face[data-portrait="ready"]')
    const scene = doc.querySelector('.cinematic-dialogue[open]')
    return doc.body.dataset.speaking && scene?.dataset.actor === doc.body.dataset.speaking
      && scene.querySelector('h2')?.textContent.includes('алхимик')
      && canvas?.width > 100 && canvas.height > 100 && canvas.getBoundingClientRect().width > 100 &&
      !!doc.querySelector('.dialogue-input .world-line-input:enabled')?.getClientRects().length
      && !!doc.querySelector('.dialogue-input .voice-input-button')?.getClientRects().length
      && !!doc.querySelector('.world-choice:enabled')?.getClientRects().length
  }, {args:[frameSelector], timeoutMs:30000,label:'Алхимик в кадре и варианты ответа'})
  await wait(850)
  await page.screenshot(resolve(output,'alchemist-first.png'),{fullPage:false})
  const [question,greeting] = await page.evaluate(selector => {
    const doc = document.querySelector(selector).contentDocument
    doc.querySelector('.world-line-input').focus()
    const line = doc.querySelector('.world-choice:enabled').textContent.replace(/^\d+\s*/u,'').trim()
    return [line,doc.querySelector('.cinematic-quote').textContent]
  },frameSelector)
  assert.ok(question)
  for (const type of ['keyDown','keyUp']) {
    await page.command('Input.dispatchKeyEvent',{type,key:'1',code:'Digit1',windowsVirtualKeyCode:49})
  }
  await page.waitFor((selector,greeting) => {
    const doc = document.querySelector(selector).contentDocument
    const reply = doc.querySelector('.cinematic-quote')?.textContent
    return reply && reply !== greeting && doc.querySelector('.world-line-input:enabled')?.value === ''
  }, {args:[frameSelector,greeting], label:'Алхимик ответил на первый вопрос по клавише 1'})
  const friendly = 'Спасибо, Теодор, вы мне очень помогли!'
  const angry = 'Да ты хам и обманщик!'
  await speak(page,friendly,'warm')
  await speak(page,angry,'angry')
  const history = () => page.evaluate(selector => {
    document.querySelector(selector).contentDocument.querySelector('.cinematic-history-toggle').click()
  },frameSelector)
  await history()
  await page.waitFor((selector,question,friendly,angry) => {
    const doc = document.querySelector(selector).contentDocument
    const log = doc.querySelector('.world-log')
    return !!log?.getClientRects().length && [question,friendly,angry].every(line => log.textContent.includes(line))
  }, {args:[frameSelector,question,friendly,angry],label:'В истории алхимика видны вопрос и обе фразы'})
  await page.screenshot(resolve(output,'alchemist-history.png'),{fullPage:false})
  await history()
  await page.waitFor(selector => !document.querySelector(selector).contentDocument.querySelector('.world-log')?.getClientRects().length,
    {args:[frameSelector],label:'История алхимика закрылась'})
}

async function enterShop(page, first = false) {
  await walkTo(page, [['x',1113],['z',237.6],['x',1115.45]])
  await page.waitFor(() => {
    const w = document.querySelector('.open-world-party iframe').contentWindow
    return w.document.querySelector('#hint').textContent.includes('алхимик') && w.partyState.hero.x > 1115
  }, { label: 'Подход к алхимику' })
  await page.command('Input.dispatchKeyEvent', { type:'keyDown', key:'e', code:'KeyE', windowsVirtualKeyCode:69 })
  await page.command('Input.dispatchKeyEvent', { type:'keyUp', key:'e', code:'KeyE', windowsVirtualKeyCode:69 })
  await page.waitFor(() => {
    const button = document.querySelector('.open-world-party iframe').contentDocument.querySelector('#stock button:enabled')
    return button?.textContent.includes('Торговать')
  }, { label:'Доступ к торговле с алхимиком' })
  if (first) await alchemist(page)
  await page.evaluate(() => document.querySelector('.open-world-party iframe').contentDocument.querySelector('#stock button:enabled').click())
  await page.waitForSelector(market+' .merchant-customer')
  await page.waitForSelector(market+' #merchant-barter-tab:enabled')
}

async function leaveShop(page) {
  await page.click(market+' .merchant-close')
  await page.waitFor(selector => !document.querySelector(selector), {args:[market], label:'Закрытие лавки'})
  await page.evaluate(selector => document.querySelector(selector).contentWindow.focus(),frameSelector)
  for (const type of ['keyDown','keyUp']) {
    await page.command('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  }
  await page.waitFor(selector => {
    const doc = document.querySelector(selector)?.contentDocument
    return doc && !doc.body.dataset.speaking
  }, {args:[frameSelector],label:'Escape завершает разговор и оставляет героя в мире'})
  await walkTo(page, [['x',1113],['z',246.2]])
  await page.waitFor(() => {
    const w = document.querySelector('.open-world-party iframe').contentWindow
    return !w.document.querySelector('#world').dataset.inside && w.partyState.hero.z > 245
  }, { label:'Герой вышел из лавки на улицу' })
}

const inspect = market+' .merchant-inspect[role="dialog"]'
async function layout(page, mode, switchMode = true) {
  const button = market+' .merchant-layout-switch button[data-mode="'+mode+'"]'
  if (switchMode) await page.click(button)
  await page.waitForSelector(button+'[aria-pressed=true]')
  for (const panel of ['sell','buy']) {
    await page.waitForSelector(market+' .merchant-'+panel+'-panel '+(mode === 'grid' ? '.merchant-slot' : '.merchant-item'))
  }
}

async function gridItem(page, panel, name, amount, barter = false) {
  const slot = market+' .merchant-'+panel+'-panel .merchant-slot[aria-label^="'+name+',"]'
  await page.waitForSelector(slot)
  const point = await page.evaluate(selector => {
    const node = document.querySelector(selector)
    node.scrollIntoView({block:'nearest'})
    const box = node.getBoundingClientRect()
    return { x:box.x + box.width/2, y:box.y + box.height/2 }
  },slot)
  await page.command('Input.dispatchMouseEvent',{ type:'mouseMoved', ...point })
  await page.waitForSelector(market+' .merchant-inspect[role="tooltip"]')
  const cost = await page.evaluate(selector => document.querySelector(selector+' > b').textContent,slot)
  assertCopper(cost,name,amount)
  if (!barter) await page.screenshot(resolve(output,'grid-tooltip.png'),{fullPage:false})
  for (const type of ['mousePressed','mouseReleased']) {
    await page.command('Input.dispatchMouseEvent',{type, ...point, button:'left',clickCount:1})
  }
  await page.waitForSelector(inspect)
  assert.equal(await page.evaluate(selector => document.querySelector(selector+' h3').textContent,inspect),name)
  if (!barter) await page.screenshot(resolve(output,'grid-details.png'),{fullPage:false})
  const action = barter ? '.merchant-stepper button:last-child' : '.merchant-item-actions > button.game-action'
  await page.waitForSelector(inspect+' '+action+':enabled')
  await page.click(inspect+' '+action)
}

async function dismissItem(page) {
  if (await page.evaluate(selector => !!document.querySelector(selector),inspect)) await page.click(inspect+' .merchant-dismiss')
  await page.waitFor(selector => !document.querySelector(selector),{args:[inspect],label:'Карточка предмета закрылась'})
}

async function listOffer(page, name) {
  const selector = market+' .merchant-sell-panel .merchant-item'
  await page.evaluate((selector,name) => {
    const item = [...document.querySelectorAll(selector)].find(row => row.querySelector('h3')?.textContent === name)
    const button = item.querySelector('.merchant-stepper button:last-child:enabled')
    button.scrollIntoView({block:'nearest'})
    button.click()
  },selector,name)
}

async function assertPrice(page, panel, name, amount) {
  const text = await page.evaluate((selector,name) => {
    const row = [...document.querySelectorAll(selector)].find(r => r.querySelector('h3')?.textContent === name)
    return row?.querySelector('summary > b')?.textContent
  },market+' .merchant-'+panel+'-panel .merchant-item',name)
  assertCopper(text,name,amount)
}

function assertCopper(text,name,amount) {
  assert.ok(text,'Не показана цена для «'+name+'»')
  const cp = [...text.replace(/\s/g,'').matchAll(/(\d+)(зм|см|мм)/gu)].reduce(
    (sum,[,n,coin]) => sum + Number(n)*({зм:100,см:10,мм:1})[coin],0)
  assert.equal(cp,amount,'Котировка «'+name+'» расходится с ценой в интерфейсе '+text)
}

async function assertCustomer(page, view) {
  const panel = await page.evaluate(selector => {
    const root = document.querySelector(selector)
    return { terms:root.querySelector('.merchant-customer').textContent, actor:root.querySelector('.merchant-sell-panel h2').textContent }
  },market)
  assert.equal(panel.actor,'Глеб')
  assert.ok(panel.terms.includes('Отношение '+view.customer.relationship+' '), panel.terms)
  assert.ok(panel.terms.includes('Покупок '+view.customer.purchases+' '), panel.terms)
}

async function tradeRefresh(page, cp) {
  await page.waitFor((market,cp) => {
    const popup = document.querySelector(market)
    if (popup?.querySelector('.merchant-error')) return true
    const w = document.querySelector('.open-world-party iframe').contentWindow
    return popup?.querySelector('.merchant-customer') && Math.round(w.partyState.gold*100) === cp
  }, {args:[market,cp],timeoutMs:25000,label:'Обновление кошелька и отношения торговца'})
  assert.equal(await page.evaluate(selector => document.querySelector(selector+' .merchant-error')?.textContent,market), undefined)
}

async function shop(page, client, other) {
  const capture = name => page.screenshot(resolve(output,name+'.png'),{fullPage:false})
  await walkTo(page, [['x',1104],['z',246.2]])
  await enterShop(page,true)
  const before = await quote(client)
  const player = await buyer(client)
  assert.equal(before.balance_cp, money(player))
  assert.equal(before.customer.purchases, 0)
  await layout(page,'list')
  await assertCustomer(page,before)
  await assertPrice(page,'buy',product(kit).name,price(before,kit))
  await capture('01-before-purchase')
  assert.equal(expectStatus(await other.get(route+'?actor_id=gleb'),403).code,'ACTOR_FORBIDDEN')
  const denied = await other.post(route+'/commands', {idempotency_key:'foreign-player', command:{
    command_type:'BuyItem', actor_id:'gleb', stock_id:kit, quantity:1, expected_state_version:before.expected_state_version,
  }})
  assert.equal(expectStatus(denied,403).code,'ACTOR_FORBIDDEN')
  assert.equal((await quote(client)).balance_cp,before.balance_cp)
  await layout(page,'grid')
  await capture('01-grid-before-purchase')
  await gridItem(page,'buy',product(kit).name,price(before,kit))
  const afterBuy = before.balance_cp - price(before,kit)
  await tradeRefresh(page,afterBuy)
  const bought = await quote(client)
  assert.equal(bought.balance_cp,afterBuy)
  assert.equal(bought.customer.relationship,before.customer.relationship+2)
  assert.equal(bought.customer.purchases,1)
  const bag = await buyer(client)
  const herbs = bag.inventory.find(item => item.catalog_id===product(kit).catalog_id)
  assert.ok(herbs && herbs.quantity === 1)
  assert.equal(money(bag),afterBuy)
  await dismissItem(page)
  await assertCustomer(page,bought)
  await capture('02-after-purchase')

  const bid = bought.sell_quotes.find(q => q.item_id===herbs.id)
  assert.ok(bid?.unit_price_cp > 0 && bid.can_sell !== false)
  await layout(page,'list')
  await assertPrice(page,'sell',herbs.name,bid.unit_price_cp)
  await assertPrice(page,'buy',product(potion).name,price(bought,potion))
  const difference = price(bought,potion) - bid.unit_price_cp
  assert.ok(difference > 0 && difference <= afterBuy)
  await page.click(market+' #merchant-barter-tab')
  await listOffer(page, herbs.name)
  await layout(page,'grid')
  await page.waitForSelector(market+' .merchant-sell-panel .merchant-mark')
  await gridItem(page,'buy',product(potion).name,price(bought,potion),true)
  await dismissItem(page)
  await page.waitForSelector(market+' .merchant-buy-panel .merchant-mark')
  await page.click(market+' .merchant-settle button:first-of-type')
  await page.waitForSelector(market+' .merchant-commit:enabled')
  assert.equal(await page.evaluate(selector => document.querySelector(selector+' .merchant-settle input').valueAsNumber,market),difference)
  await capture('03-before-barter')
  await page.click(market+' .merchant-commit')
  await tradeRefresh(page,afterBuy-difference)
  const traded = await quote(client)
  assert.equal(traded.balance_cp,afterBuy-difference)
  assert.equal(traded.customer.relationship,before.customer.relationship+4)
  assert.equal(traded.customer.purchases,2)
  const after = await buyer(client)
  assert.equal(money(after),traded.balance_cp)
  assert.ok(!after.inventory.some(item => item.id===herbs.id))
  assert.equal(after.inventory.find(item => item.catalog_id===product(potion).catalog_id)?.quantity,1)
  await assertCustomer(page,traded)
  await capture('04-after-barter')
  await leaveShop(page)
  const away = await client.get(route+'?actor_id=gleb')
  assert.equal(expectStatus(away,409).code,'MERCHANT_NOT_PRESENT')
  await capture('05-outside')
  await enterShop(page)
  await layout(page,'grid',false)
  const reopened = await quote(client)
  assert.deepEqual(reopened.customer,traded.customer)
  assert.equal(reopened.balance_cp,traded.balance_cp)
  await assertCustomer(page,reopened)
  await capture('06-return')
  await leaveShop(page)
  console.log('Глеб купил набор за',price(before,kit),'мм, обменял на зелье с доплатой',difference,
    'мм. Отношение',before.customer.relationship,'→',bought.customer.relationship,'→',reopened.customer.relationship)
}

try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, { storagePrefix: 'skazanie-open-world-', env: { DND_DATA_DIR: REPO_ROOT } })
  const { client: admin } = await setupAdmin(server)
  const bootstrap = { worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014',
    players: players.map(p => ({ ...p, currency: { gold: 100, silver: 0, copper: 0, platinum: 0 } })) }
  if (departure) {
    await createCampaign(admin, { code, bootstrap })
  } else {
    const state = await createCampaignState({ code, ...bootstrap })
    delete state.ares_departure_required
    for (const p of state.players) p.currency = { gold: 100, silver: 0, copper: 0, platinum: 0 }
    await createCampaign(admin, { code, state })
  }
  const seats = await Promise.all(players.map(p => addPlayer(server, admin, code, { heroIds: [p.id] })))
  await withBrowser({ gpu: true, pageCount: 2, timeoutMs, windowSize: { width: 1440, height: 900 } }, async browser => {
    const pages = [browser.page(0), browser.page(1)]
    try {
      for (const [i,page] of pages.entries()) {
        await page.command('Page.bringToFront')
        await open(page, i ? server.baseUrl : server.baseUrl.replace('127.0.0.1','localhost'), seats[i].client, players[i].id)
        await walk(page, i ? 'd' : 'a')
        console.log(players[i].id,'движение подтверждено')
      }
      for (const [i,page] of pages.entries()) {
        await page.command('Page.bringToFront')
        const view = expectStatus(await seats[i].client.get('/api/rooms/'+code)).state
        const world = view.mechanics.positions[players[i].id].world
        assert.equal(world.location_id, view.scene.location_id)
        assert.ok(i ? world.x > 1104 : world.x < 1104)
        await page.waitFor((id,x,z) => {
          const s = document.querySelector('.open-world-party iframe')?.contentWindow.partyState
          return s?.hero.id === id && s.hero.x === x && s.hero.z === z
        }, { args: [players[i].id, world.x, world.z], label: 'Координаты из проекции' })
        const visible = await page.evaluate(() => document.querySelector('.open-world-party iframe').contentWindow.partyState.heroes)
        assert.ok(visible.every(p => view.mechanics.positions[p.id]?.world && !('inventory' in p) && !('currency' in p)))
        await page.screenshot(resolve(output, players[i].id+'.png'), { fullPage: false })
        if (i===1) await shop(page, seats[i].client, seats[0].client)
        await returnToBoard(page)
        await page.waitFor(() => !document.querySelector('.open-world-party'))
        await page.waitFor(() => {
          const button = document.querySelector('.open-world-entry:enabled')
          if (!button) return false
          const box = button.getBoundingClientRect()
          return button.contains(document.elementFromPoint(box.x + box.width/2, box.y + box.height/2))
        }, { timeoutMs: 10000, label: 'После выхода можно снова открыть мир' })
      }
      assert.deepEqual(failures, [])
      if (warnings.size) console.warn('Предупреждения видеодрайвера', [...warnings])
      console.log('Два игрока вошли в открытый мир, прошли в разные стороны и вернулись к карте.')
    } catch (error) {
      for (const [i,page] of pages.entries()) await page.screenshot(resolve(output,'error-'+i+'.png'), { fullPage: false }).catch(() => {})
      for (const page of pages) console.error(await page.evaluate(() => {
        const w = document.querySelector('.open-world-party iframe')?.contentWindow
        return { scene: document.querySelector('.scene-title')?.textContent,
          portrait: document.querySelector('.cinematic-dialogue canvas[data-portrait]')?.dataset.portrait,
          audience: !!document.querySelector('.royal-audience[open]'),
          status: w?.document.querySelector('#status')?.textContent, actor: w?.partyState?.hero.id,
          error: w?.partyError, hint:w?.document.querySelector('#hint')?.textContent, gold:w?.partyState?.gold }
      }).catch(() => null))
      console.error(failures.slice(0,5),[...warnings].slice(0,3))
      throw error
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
}
