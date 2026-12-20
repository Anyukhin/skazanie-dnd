// Сценарий для test-hooks. Все чары применяются с кнопок настоящего диалога.
import {writeFileSync} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState } from '../test/kit/fixtures.mjs'
import { clickChoice, frame, openParty, press } from './open-world-errands.mjs'

const output=resolve(REPO_ROOT,'tmp/open-world/minds')
await mkdir(output,{recursive:true})
const {residents}=JSON.parse(await readFile(new URL('../data/open-world-residents.json',import.meta.url)))
const guard=residents.find(r=>r.id==='astohan-stormberg-citadel-resident-0')
const code='MIND-MAGIC',actor='lada'
const cleanup=[],errors=[],report=[]
const spells=['disguise-self','detect-thoughts','magic-mouth']
const hero={id:actor,character:'Лада',characterClass:'wizard',level:7,hp:40,maxHp:40,knownSpellIds:spells,preparedSpellIds:spells,
  abilities:{str:9,dex:12,con:12,int:18,wis:12,cha:10},
  inventory:[{id:'pouch',catalog_id:'srd_5_2_1:component-pouch',quantity:1,component_pouch:true},{id:'jade',catalog_id:'srd_5_2_1:material-magic-mouth-10gp',quantity:1}]}
try {
  const server=await startTestServer({after:fn=>cleanup.push(fn)},{storagePrefix:'skazanie-minds-',
    dice:{format:'skazanie.test-dice/1',rules:[{purpose:'^investigation:disguise-self$',value:7},{purpose:'^spell_save:detect-thoughts:wis$',value:9}]},
    env:{DND_DATA_DIR:process.env.DND_DATA_DIR||REPO_ROOT}})
  const {client:admin}=await setupAdmin(server)
  const state=await createCampaignState({code,worldTemplateId:'astohan-plains',campaignMode:'adventure',rulesetId:'dnd_5e_2014',
    players:[hero,{id:'gleb',character:'Глеб',characterClass:'fighter',level:7,hp:60,maxHp:60,inventory:[]}]})
  delete state.ares_departure_required
  Object.assign(state.players[0],hero)
  state.mechanics.resources??={}
  state.mechanics.resources[actor]={...state.mechanics.resources[actor],spell_slots_1:{current:4,max:4},spell_slots_2:{current:3,max:3}}
  state.mechanics.positions=Object.fromEntries(state.players.map((p,i)=>[p.id,{x:p.x??3+i,y:p.y??3,world:{location_id:guard.location_id,x:guard.x+(i?.65:0),z:guard.z+1.65}}]))
  await createCampaign(admin,{code,state})
  const {client}=await addPlayer(server,admin,code,{heroIds:[actor]})
  const {client:other}=await addPlayer(server,admin,code,{heroIds:['gleb']})
  const query=id=>'/api/campaigns/'+code+'/world-dialogue?actor_id='+id+'&resident_id='+guard.id
  await withBrowser({gpu:true,pageCount:1,timeoutMs:90000,windowSize:{width:1440,height:900}},async browser=>{
    const page=browser.page(0)
    const record=process.argv.includes('--record')
    const requests=[]
    page.on('Network.requestWillBeSent',({request})=>{
      if(request.method==='POST'&&request.postData&&new URL(request.url).pathname.endsWith('/commands'))requests.push(JSON.parse(request.postData))
    })
    const frames=[]
    if(record){
      await mkdir(resolve(output,'frames'),{recursive:true})
      page.on('Page.screencastFrame',({data,metadata,sessionId})=>{
        void page.command('Page.screencastFrameAck',{sessionId}).catch(()=>{})
        if(frames.length&&metadata.timestamp-frames.at(-1).time<.04)return
        const file='frames/'+frames.length+'.jpg'
        writeFileSync(resolve(output,file),Buffer.from(data,'base64'))
        frames.push({file,time:metadata.timestamp})
      })
    }
    const capture=async name=>{
      await wait(record?1700:550)
      await page.screenshot(resolve(output,name+'.png'),{fullPage:false})
      report.push({name,text:await page.evaluate(frame=>document.querySelector(frame)?.contentDocument.querySelector('.mind-spells')?.innerText,frame)})
    }
    const until=async text=>page.waitFor((frame,text)=>{
      const panel=document.querySelector(frame)?.contentDocument.querySelector('.mind-spells')
      return panel?.innerText.includes(text)
    },{args:[frame,text],label:text,timeoutMs:20000})
    const click=async text=>{
      await page.waitFor((frame,text)=>{
        const doc=document.querySelector(frame).contentDocument
        const button=Array.from(doc.querySelectorAll('.mind-spells :is(summary,button:enabled)')).find(el=>el.textContent.includes(text))
        if(!button)return false
        doc.querySelector('[data-mind-click]')?.removeAttribute('data-mind-click')
        button.setAttribute('data-mind-click','')
        return true
      },{args:[frame,text],label:text,timeoutMs:20000})
      await clickChoice(page,'[data-mind-click]',()=>wait(80))
    }
    try{
      await openParty(page,server.baseUrl,code,actor,client,errors)
      await page.waitFor((frame,name)=>document.querySelector(frame).contentDocument.querySelector('#hint').textContent.includes(name),{args:[frame,guard.name],label:'У ворот'})
      if(record)await page.command('Page.startScreencast',{format:'jpeg',quality:90})
      await press(page,'e','KeyE',69)
      await click('Иллюзии и мысли')
      await click('Маскировка')
      await click('Сотворить')
      await until('Ваш облик')
      await capture('01-disguise')
      await click('присмотреться')
      await until('Анализ')
      await capture('02-inspection')
      await click('Обнаружение мыслей')
      await click('Сотворить')
      await until('На уме')
      await capture('03-surface')
      assert.equal((await other.get(query(actor))).status,403)
      assert.equal(expectStatus(await other.get(query('gleb'))).mind_magic,undefined)
      assert.ok(expectStatus(await client.get(query(actor))).mind_magic.thought)
      await click('Углубиться')
      await until('Глубинная мысль')
      await capture('04-probe')
      const probe=requests.find(body=>body.command?.choice_id==='probe')
      assert.ok(probe)
      const path='/api/campaigns/'+code+'/commands'
      const room=async()=>expectStatus(await client.get('/api/rooms/'+code)).state
      const version=(await room()).state_version
      assert.equal((await other.post(path,{...probe,idempotency_key:'minds-other'})).status,403)
      expectStatus(await client.post(path,probe))
      assert.equal((await room()).state_version,version)
      assert.equal(expectStatus(await client.post(path,{...probe,command:{...probe.command,choice_id:'end'}}),409).code,'IDEMPOTENCY_CONFLICT')
      const peer=expectStatus(await other.get('/api/rooms/'+code)).state
      assert.equal(peer.resident_magic,undefined)
      assert.ok(!JSON.stringify(peer).includes('Синяя накидка…'))
      await click('Волшебные уста')
      await page.evaluate(frame=>document.querySelector(frame).contentDocument.querySelector('.mind-spells input:not([type=checkbox])').focus(),frame)
      await page.command('Input.insertText',{text:'Арне, у ворот мальчишка. Верни синюю накидку Берну до смены.'})
      await capture('05-inscription')
      await click('Сотворить')
      await until('Табличка ждёт')
      await click('Два удара')
      await until('С таблички донёсся голос')
      await capture('06-voice')
      const after=await room()
      assert.equal(after.mechanics.resources[actor].spell_slots_2.current,1)
      assert.ok(!after.players.find(p=>p.id===actor).inventory.some(i=>i.id==='jade'&&i.quantity>0))
      assert.equal(expectStatus(await client.get(query(actor))).mind_magic.plaque,undefined)
      if(record){
        await page.command('Page.stopScreencast')
        assert.ok(frames.length>1)
        const timeline=frames.map(({file,time},i)=>'file '+file+'\nduration '+(i===frames.length-1?.04:Math.max(.001,frames[i+1].time-time)).toFixed(6))
        await writeFile(resolve(output,'minds.ffconcat'),'ffconcat version 1.0\n'+timeline.join('\n')+'\n')
        await promisify(execFile)('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','concat','-i','minds.ffconcat','-an','-vf','fps=24,pad=ceil(iw/2)*2:ceil(ih/2)*2','-c:v','libx264','-threads','3','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart','minds.mp4'],{cwd:output,windowsHide:true})
      }
      assert.deepEqual(errors,[])
    } catch(e) {
      await capture('failed').catch(()=>{})
      console.log(await page.evaluate(frame=>{const w=document.querySelector(frame)?.contentWindow;return [w?.partyError,w?.partyState?.magic,w?.document?.querySelector('#hint')?.textContent,w?.document?.querySelector('.world-choices')?.innerText]},frame))
      throw e
    }
  })
} finally {
  for(const fn of cleanup.reverse())await fn()
  await writeFile(resolve(output,'report.json'),JSON.stringify({report,errors},null,2))
}
