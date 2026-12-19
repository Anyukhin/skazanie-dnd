// SKAZANIE_RUST_SERVER_BIN с test-hooks, DND_DATA_DIR с dist.
// node eval/spells-contingency.mjs --record
// Подготовка в интерфейсе игрока. Для срабатывания ведущий наносит 1 урон.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { demoBrowser } from './spells-demo-browser.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { materializeCatalogItem } from '../test/kit/fixtures.mjs'
import { readJournal } from '../test/kit/journal.mjs'

const dir = resolve('tmp/ward-proof', String(Date.now()))
mkdirSync(dir, { recursive: true })
console.log(dir)
const code = 'WARD-SHOW'
const caster = 'hero-slot-1'
const ally = 'hero-slot-2'
const clean = []
const spells = ['contingency', 'mirror-image', 'fire-shield']
const inventory = [
  await materializeCatalogItem('srd_5_2_1:material-ivory-statuette-1500gp', {id:'statue', quantity:1, portrait_actor_id:caster}),
  await materializeCatalogItem('srd_5_2_1:component-pouch', {id:'pouch', quantity:1}),
]
const has = (state, condition) => state.mechanics.conditions[caster]?.some(item => item.id === condition) ?? false
const slots = state => [2,6].map(level => state.mechanics.resources[caster]['spell_slots_' + level].current)
const actor = (id, character, x) => ({
  id, character, characterClass: 'fighter', level: 12, proficiency: 4, hp: 10, maxHp: 60, speed: 30, armor: 14,
  abilities: { str: 14, dex: 14, con: 12, int: 18, wis: 18, cha: 16 },
  characterSetupRequired: false, inventory: [], x, y: 1,
})
const state = {
  ruleset_id:'dnd_5e_2014', ruleset_version:'2014.1.0', enabled_house_rules:['skazanie:2014-preview-legacy-catalogs-v1'],
  partyMemberIds:[caster,ally], activePlayerId:caster, character_start_level:12,
  players:[
    {...actor(caster,'Иара',1), characterClass:'wizard', inventory, knownSpellIds:spells, preparedSpellIds:spells},
    actor(ally,'Бор',2),
  ],
  enemies:[],
  scene: { turn:1, title:'Часовня', location:'chapel', cells:Array.from({length:60},(_,i)=>({
    x:i%12, y:Math.floor(i/12), type:'floor', revealed:true,
  })) },
  mechanics:{
    world_time:{elapsed_minutes:0, elapsed_seconds:0, clock_version:2},
    resources:{[caster]:Object.fromEntries([1,2,3,4,5,6].map(n=>['spell_slots_'+n,{current:2,max:2}]))},
    combat:{active:false, round:0, active_index:0, initiative:[], action_economy:{}},
  },
}
const width=1600, height=960
try {
  const server=await startTestServer({after:fn=>clean.push(fn)}, {
    env:{DND_DATA_DIR:resolve(process.env.DND_DATA_DIR||'.')}, storagePrefix:'skazanie-ward-',
  })
  const {client:gm}=await setupAdmin(server)
  await createCampaign(gm,{code,state})
  const {client:owner}=await addPlayer(server,gm,code,{heroIds:[caster]})
  await addPlayer(server,gm,code,{heroIds:[ally]})
  const replay=async()=>(await readJournal(server,code,{useSnapshots:false})).state
  await withBrowser({pageCount:1, timeoutMs:90000, gpu:true, windowSize:{width,height}},async browser=>{
    const [page]=browser.pages
    const {find,snap,start,finish}=demoBrowser(page,dir)
    await page.command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
    const origin=server.baseUrl
    const split=owner.cookie.indexOf('=')
    await page.command('Network.enable')
    await page.command('Network.setCookie',{name:owner.cookie.slice(0,split),value:owner.cookie.slice(split+1),url:origin,httpOnly:true})
    await page.command('Page.addScriptToEvaluateOnNewDocument',{source:"localStorage.setItem('skazanie-audience:WARD-SHOW:hero-slot-1','1');localStorage.setItem('skazanie-hotbar-spells:hero-slot-1',JSON.stringify(['contingency','mirror-image','fire-shield']))"})
    try{

      await page.navigate(origin+'/?room='+code,{timeoutMs:90000})
      await page.waitForSelector('.turn-rail',{timeoutMs:90000})
      await wait(2000)
      await page.evaluate(()=>Array.from(document.querySelectorAll('button')).find(b=>b.innerText.trim()==='Готово')?.click())
      await wait(800)
      await start()
      await snap('lobby')
      await find('Заклинания')
      await snap('magic')
      await find('Предосторожность','.action-tile')
      await find('Параметры действия','summary')
      await snap('choice')
      await wait(1700)
      await find('При уроне · Отражения','.spell-option-picker button')
      await find('Параметры действия','summary')
      await snap('before')
      await wait(1100)
      await find('Подготовить · При уроне')
      await wait(1200)
      const readable = () => {
        const status = document.querySelector('.hud-ward-status')
        const slots = document.querySelector('.hud-tray .hud-slotbar')
        if (!status || !slots || status.scrollWidth > status.clientWidth + 1) return false
        const rect = status.getBoundingClientRect()
        return rect.height > 0 && rect.top >= 0 && rect.bottom <= slots.getBoundingClientRect().top + 1
      }
      await page.waitFor(readable, {label: 'Условие видно над ячейками'})
      const armedText=await snap('armed')
      await wait(1400)
      const armed=await replay()
      assert.ok(has(armed,'contingency'))
      expectStatus(await sendCommand(gm,code,'hit',{command_type:'ApplyDamage',actor_id:caster,target_id:caster,amount:1,damage_type:'force'}))
      await wait(2200)
      await page.waitFor(readable, {label: 'Сработавшая защита видна над ячейками'})
      const triggeredText=await snap('triggered')
      await wait(1200)
      const protectedState=await replay()
      assert.ok(has(protectedState,'mirror-image:3'))


      assert.deepEqual(slots(armed),[1,1])
      assert.deepEqual(slots(protectedState),slots(armed))
      assert.ok(!has(protectedState,'contingency'))
      assert.ok(armedText.includes('Готово · При уроне'))
      assert.ok(triggeredText.includes('Сработала защита'))
      await finish('contingency.mp4')
    } catch (error) {
      await snap('failure').catch(()=>{})
      throw error
    }
  })
} finally {
  for (const fn of clean.reverse()) await fn()
}
