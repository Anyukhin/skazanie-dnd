// После сборки клиента и Rust с test-hooks задайте SKAZANIE_RUST_SERVER_BIN.
// Только начальная позиция задана в фикстуре. Все решения принимаются в 3D.
import { returnToBoard } from './return-to-board.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState } from '../test/kit/fixtures.mjs'

const output=resolve(REPO_ROOT,'tmp/open-world/capital/errands')
const code='OPEN-WORLD-ERRANDS', hero='lada', id='two-names'
const catalog=async file=>JSON.parse(await readFile(new URL('../data/'+file+'.json',import.meta.url)))
const quest=(await catalog('stormberg-errands')).errands.find(q=>q.id===id)
const {residents}=await catalog('open-world-residents')
const people=quest.steps.map(step=>residents.find(p=>p.id===step.resident_id))
export const frame='.open-world-party iframe'
const capture=async (page,name)=>{
  await wait(650)
  await page.screenshot(resolve(output,name+'.png'),{fullPage:false})
}
export async function press(page,key,code,windowsVirtualKeyCode){
  await page.evaluate(frame=>document.querySelector(frame).contentWindow.focus(),frame)
  for(const type of ['keyDown','keyUp'])await page.command('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode})
}

export async function returnFromJournal(page,actor){
  await page.waitFor(()=>{
    if(document.querySelector('.open-world-party[open]'))return true
    const b=document.querySelector('.open-world-entry:enabled')
    if(!b)return false
    const r=b.getBoundingClientRect()
    return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
  },{label:'Доступен вход в мир',timeoutMs:30000})
  if(!await page.evaluate(()=>!!document.querySelector('.open-world-party[open]')))await page.click('.open-world-entry')
  await waitForParty(page,actor)
}
export async function waitForParty(page,actor){
  await page.waitFor((frame,hero)=>{
    document.querySelector('.audio-mixer-done')?.click()
    const w=document.querySelector(frame)?.contentWindow
    return w?.partyState?.hero.id===hero && w.document.querySelector('#loading')?.hidden
  },{args:[frame,actor],timeoutMs:90000,label:'3D-мир в партии'})
}
async function journal(page,row,name){
  await page.click('.rail-item[aria-label="Задачи"]')
  await page.waitFor((row)=>Array.from(document.querySelectorAll('.quest-board .quest-card')).some(card=>
    card.querySelector('h3')?.textContent===row.title && card.querySelector('p')?.textContent===(row.done?row.last_reply:row.hint)
    && card.querySelector('small')?.textContent===(row.done?'Завершено':'Этап '+(row.stage+1)) && card.getClientRects().length),
  {args:[row],label:'Поручение и текущая цель в задачах'})
  await capture(page,name)
}

export async function clickChoice(page,selector,beforeClick){
  const point=await page.evaluate((frame,selector)=>{
    const f=document.querySelector(frame),doc=f.contentDocument,b=doc.querySelector(selector)
    b.scrollIntoView({block:'nearest'})
    const r=b.getBoundingClientRect(),box=f.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2
    if(!b.contains(doc.elementFromPoint(x,y)))throw Error('Кнопка поручения перекрыта')
    return {x:x+box.x+f.clientLeft,y:y+box.y+f.clientTop}
  },frame,selector)
  await beforeClick()
  for(const type of ['mousePressed','mouseReleased'])await page.command('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1})
}

async function talk(page,stage,read){
  const step=quest.steps[stage],person=people[stage],choice=step.choices[0]
  const selector='.world-errand button[data-errand="'+id+'"][data-choice="'+choice.id+'"]:enabled'
  const before=await read()
  assert.equal(before.stage,stage)
  assert.equal(before.resident_id,person.id)
  await page.waitFor((frame,name)=>{
    const hint=document.querySelector(frame).contentDocument.querySelector('#hint')
    return !hint.hidden && hint.textContent.includes(name)
  },{args:[frame,person.name],label:'E рядом с '+person.name})
  await press(page,'e','KeyE',69)
  await page.waitFor((frame,selector,person,row,choice)=>{
    const doc=document.querySelector(frame).contentDocument
    const scene=doc.querySelector('.cinematic-dialogue[open]')
    return scene?.dataset.actor===person.id && scene.querySelector('h2')?.textContent.includes(person.name)
      && scene.querySelector('.cinematic-quote')?.textContent.trim()===row.line
      && scene.querySelector('.world-errand small')?.textContent===row.title
      && scene.querySelector(selector)?.textContent.includes(choice.label)
      && !!scene.querySelector('.cinematic-face[data-portrait="ready"]')
  },{args:[frame,selector,person,before,choice],timeoutMs:30000,label:person.name+' предлагает поручение'})
  const prefix=['01-olaf','04-erik','06-olaf'][stage]
  await clickChoice(page,selector,()=>capture(page,prefix+'-offer'))
  await page.waitFor((frame,reply)=>{
    const w=document.querySelector(frame).contentWindow
    if(w.partyError)return true
    return w.document.querySelector('.cinematic-quote')?.textContent.trim()===reply && !w.document.querySelector('.world-errand')
  },{args:[frame,choice.reply],label:'Подтверждённая реплика '+person.name})
  const after=await read()
  assert.equal(after.stage,stage+1)
  assert.equal(after.last_reply,choice.reply)
  assert.equal(after.actor_id,hero)
  assert.equal(after.done,stage===quest.steps.length-1)
  assert.equal(await page.evaluate(frame=>document.querySelector(frame).contentDocument.querySelector('.cinematic-quote').textContent.trim(),frame),after.last_reply)
  await capture(page,prefix+'-reply')
  console.log(person.name,after.stage,after.last_reply)
  await press(page,'Escape','Escape',27)
  await page.waitFor(frame=>!document.querySelector(frame).contentDocument.body.dataset.speaking,{args:[frame]})
  return after
}

export async function walk(page,waypoints){
  for(const [axis,target] of waypoints)await page.evaluate(async (frame,axis,target)=>{
    const w=document.querySelector(frame).contentWindow,world=w.document.querySelector('#world')
    const at=()=>Number(world.dataset[axis])
    const sign=Math.sign(target-at()),start=performance.now()
    const code=axis==='x'?(sign>0?'KeyD':'KeyA'):(sign>0?'KeyS':'KeyW')
    const set=type=>w.dispatchEvent(new w.KeyboardEvent(type,{code}))
    const frameTick=()=>new Promise(resolve=>w.requestAnimationFrame(resolve))
    set('keydown')
    try{
      while((target-at())*sign>.09){
        if(w.partyError || performance.now()-start>20000)throw Error(w.partyError||'Не пройден путь к '+target)
        // Длина последнего шага зависит от FPS. В узком проходе между
        // прохожими отпускаем клавишу и доводим героя короткими нажатиями.
        if(target===213.785 && (target-at())*sign<.34){
          set('keyup')
          await new Promise(resolve=>setTimeout(resolve,300))
          await frameTick()
          set('keydown')
        }
        await frameTick()
      }
    }finally{set('keyup')}
  },frame,axis,target)
  await page.waitFor(frame=>{
    const w=document.querySelector(frame).contentWindow,p=w.partyState.hero,d=w.document.querySelector('#world').dataset
    return Math.hypot(p.x-Number(d.x),p.z-Number(d.z))<.03
  },{args:[frame],label:'Подтверждение сервером пути к собеседнику'})
}

export async function openParty(page,origin,code,actor,client,errors){
  const split=client.cookie.indexOf('=')
  await page.command('Network.enable')
  await page.command('Network.setCookie',{name:client.cookie.slice(0,split),value:client.cookie.slice(split+1),url:origin,httpOnly:true})
  page.on('Runtime.exceptionThrown',({exceptionDetails:e})=>errors.push(e.exception?.description??e.text))
  await page.command('Page.addScriptToEvaluateOnNewDocument',{source:`
    if(window===top)localStorage.setItem('skazanie-audience:${code}:${actor}','1')
    else window.addEventListener('message',e=>{
      if(e.source!==parent||e.origin!==location.origin||e.data?.channel!=='skazanie:stormberg')return
      if(e.data.type==='state')window.partyState=e.data
      if(e.data.type==='error')window.partyError=e.data.message
    })`})
  await page.navigate(origin+'/?room='+code)
  await waitForParty(page,actor)
}

if (import.meta.main) await runErrands()
async function runErrands(){
  const cleanup=[]
  try{
    const server=await startTestServer({after:fn=>cleanup.push(fn)},{storagePrefix:'skazanie-errands-',env:{DND_DATA_DIR:REPO_ROOT}})
    const {client:admin}=await setupAdmin(server)
    const state=await createCampaignState({code,worldTemplateId:'astohan-plains',campaignMode:'adventure',rulesetId:'dnd_5e_2014',
      players:[{id:hero,character:'Лада',characterClass:'barbarian',level:7,hp:68,maxHp:68,inventory:[]}]})
    delete state.ares_departure_required
    const olaf=people[0]
    state.mechanics.positions={ [hero]:{x:state.players[0].x??3,y:state.players[0].y??3,world:{location_id:olaf.location_id,x:olaf.x,z:olaf.z+1.5}}}
    await createCampaign(admin,{code,state})
    const {client}=await addPlayer(server,admin,code,{heroIds:[hero]})
    const read=async()=>expectStatus(await client.get('/api/rooms/'+code)).state.stormberg_errands[id]
    await withBrowser({gpu:true,pageCount:1,timeoutMs:90000,windowSize:{width:1440,height:900}},async browser=>{
      const page=browser.page(0), errors=[]
      try{
        await openParty(page,server.baseUrl,code,hero,client,errors)
        await capture(page,'00-town')
        const accepted=await talk(page,0,read)
        await page.command('Page.reload',{ignoreCache:true})
        await waitForParty(page,hero)
        await returnToBoard(page)
        await page.waitFor(()=>!document.querySelector('.open-world-party'))
        assert.deepEqual(await read(),accepted)
        await journal(page,accepted,'03-tasks-reloaded')
        await page.click('.journal-shortcuts .is-primary')
        await returnFromJournal(page,hero)
        // По кромке площади мимо танцовщицы и музыканта, затем вдоль храма.
        await walk(page,[['z',213.785],['x',1102],['z',215.65],['x',1115.51],['z',226.98]])
        await capture(page,'04-erik-hint')
        await talk(page,1,read)
        await walk(page,[['z',215.65],['x',1102],['z',213.785],['x',1096],['z',209.5]])
        const done=await talk(page,2,read)
        await returnToBoard(page)
        await page.waitFor(()=>!document.querySelector('.open-world-party'))
        await journal(page,done,'08-tasks-done')
        assert.deepEqual(errors,[])
      }catch(error){
        await capture(page,'error').catch(()=>{})
        console.error(await page.evaluate(frame=>{
          const w=document.querySelector(frame)?.contentWindow,doc=w?.document
          return {position:w?.partyState?.hero?.x,z:w?.partyState?.hero?.z,error:w?.partyError,
            hint:doc?.querySelector('#hint')?.textContent,dialog:doc?.querySelector('.cinematic-dialogue[open]')?.innerText}
        },frame).catch(()=>null),errors.slice(0,3))
        throw error
      }
    })
  }finally{for(const fn of cleanup.reverse())await fn()}
}
