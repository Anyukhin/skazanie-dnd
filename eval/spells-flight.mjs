// Из корня репозитория, с тестовым сервером SKAZANIE_RUST_SERVER_BIN.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { startTestServer, REPO_ROOT } from '../test/kit/http.mjs'

const dir = resolve('tmp/flight-proof', String(Date.now()))
mkdirSync(dir, {recursive:true})
console.log(dir)
const key = randomBytes(32).toString('hex')
let cleanup
const server = await startTestServer({ after: fn => { cleanup = fn } }, {
  env: { DND_DATA_DIR: resolve(REPO_ROOT,'tmp/open-world/integration'), DND_FRIENDS_OWNER_KEY:key },
  storagePrefix:'skazanie-flight-',
})
const width=1440,height=900
const config = {
  mapId:'salt-wharf',
  party:[{source:'class', classId:'wizard', level:5, x:2, y:6, spellIds:['fly','feather-fall']}],
  enemies:[{monsterId:'dnd_5e_2014:monster:ogre', x:16,y:4}],
}
try {
  await withBrowser({pageCount:1,gpu:true,windowSize:{width,height}},async browser=>{
    const [page]=browser.pages
    await page.command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
    const url=server.baseUrl+'/?combatLab=1&sandbox=1'
    await page.navigate(server.baseUrl+'/favicon.ico')
    const request=async (path,body)=>page.evaluate(async (path,body)=>{
      const response=await fetch(path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      const data=await response.json()
      if(!response.ok)throw Error(JSON.stringify(data))
      return data
    },path,body)
    await request('/api/auth/owner',{key,nickname:'Тест'})
    const play='/api/admin/combat-lab/play'
    const snap=async name=>{
      await wait(450)
      await page.screenshot(dir+'/'+name+'.png',{fullPage:false})
      console.log(name)
    }
    const button=async text=>{
      const locate=text=> {
        const e=[...document.querySelectorAll('button')].find(e=>!e.disabled&&e.getBoundingClientRect().width&&[e.innerText.trim(),e.ariaLabel,e.title].some(t=>t?.includes(text)))
        if(!e)return null
        e.scrollIntoView({block:'center',behavior:'instant'})
        const b=e.getBoundingClientRect()
        return [b.x+b.width/2,b.y+b.height/2]
      }
      await page.waitFor(locate,{args:[text],label:text,timeoutMs:4000})
      const [x,y]=await page.evaluate(locate,text)
      for(const type of ['mouseMoved','mousePressed','mouseReleased'])await page.command('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1})
      await wait(450)
    }
    const errors = [], runs = [], frames = []
    let segment
    page.on('Runtime.exceptionThrown', ({ exceptionDetails }) => errors.push(exceptionDetails.exception?.description || exceptionDetails.text))
    page.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      void page.command('Page.screencastFrameAck', { sessionId }).catch(() => {})
      if (!segment) return
      writeFileSync(dir+'/'+frames.length+'.jpg', Buffer.from(data, 'base64'))
      frames.push({time:metadata.timestamp, segment})
    })
    const recording = process.argv.includes('--record')
    const hover = (x,y) => page.command('Input.dispatchMouseEvent',{ type:'mouseMoved',x,y })
    async function run(saved) {
      const label = saved ? 'feather' : 'fall'
      await page.navigate(server.baseUrl+'/favicon.ico')
      const setup=await request(play,{config,seed:1})
      const hero=setup.actorId
      assert.equal(hero,'hero-1')
      const cast = {command_type:'CastSpell', spell_id:'fly', actor_id:hero, target_id:hero}
      let battle=await request(play+'/step',{id:setup.id,version:setup.version,command:cast})
      const hp=()=>battle.view.players.find(p=>p.id===hero).hp
      const position=()=>battle.view.mechanics.positions[hero]
      const slots=()=>battle.view.mechanics.resources[hero].spell_slots_1.current
      const base=hp(), initialSlots=slots()
      const steps=[]
      const read=async name=>{
        const expected=battle.version+1
        await page.waitFor(async (url,v)=>(await (await fetch(url)).json()).version>=v,{args:[play,expected],label:name,timeoutMs:8000})
        battle=await request(play)
        assert.equal(battle.version,expected)
        const entry={name,version:battle.version,position:position(),hp:hp(),slots:slots(),reaction:battle.view.mechanics.combat.reaction_window?.trigger}
        console.log(JSON.stringify(entry))
        steps.push(entry)
      }
      await page.navigate(url)
      await page.waitForSelector('.lab-battle canvas')
      await page.waitFor(()=>document.fonts.status==='loaded')
      await wait(3000)
      await button('Общие')
      await page.command('Input.dispatchMouseEvent',{type:'mouseWheel',x:545,y:365,deltaX:0,deltaY:-1810,modifiers:1})
      await wait(750)
      await hover(650,365)
      await page.command('Input.dispatchMouseEvent',{type:'mousePressed',x:650,y:365,button:'left',clickCount:1})
      for(let i=1;i<=12;i++)await page.command('Input.dispatchMouseEvent',{type:'mouseMoved',x:650-i*14,y:365+i*13,button:'left',buttons:1})
      await page.command('Input.dispatchMouseEvent',{type:'mouseReleased',x:482,y:521,button:'left',clickCount:1})
      await hover(18,110)
      await wait(500)
      if(recording) {
        segment=label
        await page.command('Page.startScreencast',{format:'jpeg',quality:94,maxWidth:width,maxHeight:height})
      }
      const renderedY=()=>page.evaluate(id=>document.querySelector('[data-actor-id="'+id+'"]')?.getBoundingClientRect().y,hero)
      await snap(label+'-ground')
      const groundY=await renderedY()
      for(let i=1;i<=4;i++) {
        await button('Подъём')
        await hover(18,110)
        await read('ascend')
        assert.equal(position().altitude_ft,i*5)
        await wait(250)
      }
      await snap(label+'-air')
      const airY=await renderedY()
      assert.ok(groundY-airY > 90, 'Фигурка должна подняться над проекцией на карте')
      await button('Цель упадёт')
      await hover(18,110)
      await read('dismiss-flight')
      assert.equal(battle.view.mechanics.combat.reaction_window?.trigger,'fall')
      assert.equal(hp(),base)
      await snap(label+'-reaction')
      await wait(700)
      await button(saved?'Падение пёрышком':'Не реагировать')
      await hover(18,110)
      await read(saved?'cast:feather-fall':'decline-reaction')
      await wait(2200)
      await snap(label+'-landed')
      const prone=battle.view.mechanics.conditions[hero]?.some(c=>c.id==='prone')??false
      assert.equal(prone,!saved)
      assert.equal(position().altitude_ft??0,0)
      assert.equal(slots(),initialSlots-Number(saved))
      assert.ok(saved?hp()===base:hp()<base)
      const landedY=await renderedY()
      assert.ok(Math.abs(landedY-groundY) < 3, 'После посадки фигура должна вернуться на поверхность')
      runs.push({label,base,hp:hp(),prone,groundY,airY,landedY,steps})
      writeFileSync(dir+'/results.json',JSON.stringify(runs,null,2))
      if(recording) {
        await page.command('Page.stopScreencast')
        segment=null
      }
    }
    try {
      await run(false)
      await run(true)
      assert.deepEqual(errors,[])
      if(recording){
        let elapsed=0
        const stamps=new Map()
        const files=frames.map(({time,segment},i)=>{
          const next=frames[i+1]
          const duration=next?.segment===segment?Math.max(.01,Math.min(1,next.time-time)):1.5
          if(!stamps.has(segment))stamps.set(segment,elapsed)
          elapsed+=duration
          return "file '"+i+".jpg'\noption framerate 1000\nduration "+duration
        })
        writeFileSync(dir+'/frames.txt',files.join('\n')+"\nfile '"+(frames.length-1)+".jpg'\noption framerate 1000\n")
        const cues=[]
        function cue(start,end,text){
          const time=t=>new Date(t*1000).toISOString().slice(11,23).replace('.',',')
          cues.push([String(cues.length+1),time(start)+' --> '+time(end),text,''].join('\n'))
        }
        for(const run of runs){
          const start=stamps.get(run.label), end=run.label==='fall'?stamps.get('feather'):elapsed
          const safe=run.label==='feather'
          cue(start,end-3,safe?'2   ·   С реакцией «Падение пёрышком»':'1   ·   Падение с 6,1 м без реакции')
          cue(end-3,end,safe?'Мягкое приземление  ·  '+run.hp+' из '+run.base+' ОЗ':'Падение  ·  −'+(run.base-run.hp)+' ОЗ  ·  герой сбит с ног')
        }
        writeFileSync(dir+'/flight.srt',cues.join('\n'))
        execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','concat','-safe','0','-i','frames.txt','-vf',"fps=30,subtitles=flight.srt:force_style='FontName=Segoe UI,FontSize=12,PrimaryColour=&H00EAF6FF,OutlineColour=&H00121212,BorderStyle=3,Outline=2,Alignment=6,MarginV=4'",'-c:v','libx264','-threads','3','-preset','veryfast','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart','flight.mp4'],{cwd:dir})
      }
    } catch(error) {
      await snap('failure')
      console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1200)))
      throw error
    }
  })
} finally { await cleanup() }
