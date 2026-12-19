// Прогулка из центра Штормберга к двум парусникам через реальный порт 18945.
// Команда из корня проекта после запуска образца: node eval/open-world-port.mjs
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait } from '../.agent-tasks/browser.mjs'
import { harborAnswer, harborQuestion } from '../tools/open-world/harbor-life.ts'
import { tour } from './open-world-route.mjs'

const out = resolve('tmp/open-world/port-review')
await mkdir(out,{recursive:true})
const shots = {}
await tour(out,process.argv.slice(2),async ({page,leg,turn,move,zoom,toggle,read}) => {
  // Образец запускается в изолированном Chrome с --mute-audio. Измеряем
  // только выход микшера игры, не обращаясь к микрофону и системному звуку.
  await page.command('Page.addScriptToEvaluateOnNewDocument',{source:`
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (target) {
      if (target === this.context.destination && this instanceof GainNode) {
        const scope = this.context.createAnalyser()
        connect.call(this,scope)
        const samples = new Float32Array(scope.fftSize)
        window.gameMeter = () => {
          scope.getFloatTimeDomainData(samples)
          return { gain:this.gain.value, peak:Math.max(...samples.map(Math.abs)), state:this.context.state }
        }
      }
      return connect.apply(this,arguments)
    }
  `})
  const levels = {}
  async function signal(name, expected) {
    await page.waitFor(value => {
      const reading = window.gameMeter?.()
      return reading?.state==='running' && Math.abs(reading.gain-value)<.015 && reading.peak>0
    }, {args:[expected],label:'Сигнал микшера '+name})
    levels[name] = await page.evaluate(()=>window.gameMeter())
    await writeFile(resolve(out,'audio.json'),JSON.stringify(levels,null,2))
  }
  async function press(code,key) {
    for (const type of ['keyDown','keyUp']) {
      await page.command('Input.dispatchKeyEvent',{type,code,key,windowsVirtualKeyCode:key==='Escape'?27:key.toUpperCase().charCodeAt(0)})
    }
  }
  async function capture(name,extra={}) {
    await wait(800)
    const state = await read()
    assert.equal(state.inside,'')
    shots[name] = {...state,...extra}
    await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
    if (!name.startsWith('auto-')) await writeFile(resolve(out,'route.json'),JSON.stringify(shots,null,2))
    console.log(name,state.x,state.z,state.area,extra.name??'')
  }
  async function sailor(name,crew) {
    await page.waitFor(() => !document.querySelector('#hint').hidden && document.querySelector('#hint').textContent.includes('Говорить'),
      {label:'Моряк у прохода '+name,timeoutMs:18000})
    await press('KeyE','e')
    await page.waitFor(() => !!document.body.dataset.speaking
      && !!document.querySelector('.cinematic-dialogue[open] .cinematic-face[data-portrait="ready"]')
      && !!document.querySelector('.world-choice:nth-child(2):enabled'),
      {label:'Личный разговор с моряком '+name,timeoutMs:30000})
    const person = await page.evaluate(() => ({
      id:document.body.dataset.speaking,
      name:document.querySelector('.cinematic-dialogue h2').textContent.trim(),
      question:document.querySelector('.world-choice:nth-child(2)').textContent.replace(/^2\s*/u,'').trim(),
    }))
    assert.ok(crew.includes(person.name),'Неожиданный собеседник '+person.name)
    assert.equal(person.question,harborQuestion(person.id))
    const reply = harborAnswer(person.id,person.question)
    assert.ok(reply)
    await page.click('.world-choice:nth-child(2)')
    await page.waitFor(text => document.querySelector('.cinematic-quote')?.textContent.trim()===text,
      {args:[reply],label:'Личная реплика '+person.name})
    await signal(name,.15)
    await capture(name,{...person,reply})
    await press('Escape','Escape')
    await page.waitFor(() => !document.body.dataset.speaking && !document.querySelector('.cinematic-dialogue[open]'))
  }
  async function ship(name) {
    await zoom(1080)
    await wait(3600)
    await capture(name)
    await zoom(-1080)
    await wait(500)
  }
  await leg('harbor',async()=>{
    await press('KeyV','v')
    await signal('square',1)
    await capture('01-square')
    await move('z',219);await move('x',1162);await move('z',216);await move('x',1202)
    await signal('quay',1)
    await capture('02-quay')
    await move('z',202)
    await sailor('03-quay-talk',['Матрос Кай','Сигнальщица Эдда'])
    await move('z',186)
    await turn(275,28);await capture('04-south-pier');await turn(-275,-28)
    await move('x',1232)
    await ship('05-tide')
    await sailor('06-tide-talk',['Рулевой Арно','Кок Рика'])
    await move('x',1260)
    await turn(-320,70);await capture('07-south-end');await turn(320,-70)
    await move('x',1202);await move('z',158)
    await move('x',1190)
    await turn(341,30);await capture('08-warehouses');await turn(-341,-30)
    await move('x',1202)
    await turn(283,26);await capture('08-north-pier');await turn(-283,-26)
    await move('x',1239)
    await sailor('09-dawn-talk',['Шкипер Хельга','Матрос Свен'])
    await move('x',1242)
    await ship('10-dawn')
    await toggle();await zoom(-500);await wait(600);await capture('11-harbor-G')
    assert.ok(shots['11-harbor-G'].high)
    await signal('high',.15)
    await toggle()
    await signal('back',1)
    await move('x',1268)
    await turn(-310,67);await capture('12-north-end')
    await press('KeyV','v')
    await page.waitFor(()=>window.gameMeter().state==='suspended',{label:'Приостановка звука клавишей V'})
    assert.equal(new Set(Object.values(shots).map(s=>s.build)).size,1)
  })
  await leg('auto',async()=>{
    await page.navigate('http://127.0.0.1:18945/?route=port')
    await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:60000})
    const start = await read()
    assert.ok(Math.hypot(start.x-1104,start.z-224)<.1)
    await capture('auto-start')
    await press('KeyF','f')
    await page.waitFor(()=>document.querySelector('#world').dataset.mode==='travel',{label:'Отправление по F'})
    await page.waitFor(()=>document.querySelector('#world').dataset.mode==='walk',{timeoutMs:90000,label:'Прибытие на набережную'})
    const finish = await read()
    assert.ok(Math.hypot(finish.x-1202,finish.z-186)<.35,JSON.stringify(finish))
    await wait(2200)
    await capture('auto-arrival')
    await toggle()
    await turn(135,-22)
    await capture('auto-harbor-wide')
    await zoom(-290)
    await capture('auto-harbor-close')
    assert.ok(shots['auto-harbor-close'].high)
    await writeFile(resolve(out,'auto-route.json'),JSON.stringify({start,finish},null,2))
  })
})
