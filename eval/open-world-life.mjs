// node eval/open-world-life.mjs before|after [watch tavern fountain cycle]
// Исходная копия на 18957, текущая версия на 18945. Обе слушают только loopback.
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {wait} from '../.agent-tasks/browser.mjs'
import {tour} from './open-world-route.mjs'

const stage=process.argv[2], selected=process.argv.slice(3)
assert.ok(['before','after'].includes(stage))
const root=resolve('tmp/open-world/life')
const out=resolve(root,stage)
await mkdir(out,{recursive:true})
const url='http://127.0.0.1:'+(stage==='before'?18957:18945)+'/'
const load=async path=>JSON.parse(await readFile(resolve(path,'route.json'),'utf8'))
const baseline=stage==='after'?await load(resolve(root,'before')):null
const shots=selected.length?await load(out).catch(()=>({})):{}
const failures=[]
await tour(out,[],async({page,move,turn,zoom,toggle,read})=>{
  async function route(name,time,fn) {
    if(selected.length&&!selected.includes(name))return
    await page.navigate(url+(time==='auto'?'':'?time='+time))
    await page.waitFor(time=>{
      const s=document.querySelector('#world')?.dataset
      return s?.mode==='walk'&&s.light===time
    },{args:[time],timeoutMs:60000})
    await wait(2400)
    try {await fn()}catch(error){
      failures.push(name+' '+time+' '+String(error))
      console.error(failures.at(-1))
      await page.screenshot(resolve(out,'failed-'+name+'.png'),{fullPage:false})
    }
  }
  async function key(code,key,windowsVirtualKeyCode){
    for(const type of ['keyDown','keyUp'])await page.command('Input.dispatchKeyEvent',{type,code,key,windowsVirtualKeyCode})
  }
  async function shot(name,delay=900){
    await wait(delay)
    const s=await read()
    const detail=await page.evaluate(()=>({
      hint:document.querySelector('#hint').hidden?'':document.querySelector('#hint').textContent,
      speaking:document.body.dataset.speaking??'',
      labels:[...document.querySelectorAll('[data-highlight]')].map(e=>e.textContent),
      line:[...document.querySelectorAll('body>div:not([hidden])')].find(el=>
        el.style.pointerEvents==='none'&&el.style.transform.includes('translate(')&&Number(el.style.opacity)>.55)?.textContent,
    }))
    shots[name]={...s,...detail}
    await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
    await writeFile(resolve(out,'route.json'),JSON.stringify(shots,null,2))
    console.log(name,s.x,s.z,s.light,s.crowd,s.walking,detail.hint,detail.speaking)
    if(baseline?.[name]){
      const old=baseline[name]
      assert.ok(Math.hypot(s.x-old.x,s.z-old.z)<(name==='tavern-door'?.95:.55),name+' — другая точка')
      assert.equal(s.light,old.light)
      assert.equal(s.inside,old.inside)
    }
    return shots[name]
  }
  async function labels(name){
    const alt={code:'AltLeft',key:'Alt',windowsVirtualKeyCode:18}
    await page.command('Input.dispatchKeyEvent',{type:'keyDown',modifiers:1,...alt})
    try{
      const s=await shot(name,500)
      assert.ok(s.labels.length>0,name)
      console.log('Подписи',s.labels)
    }finally{await page.command('Input.dispatchKeyEvent',{type:'keyUp',...alt})}
    await page.waitFor(()=>!document.querySelector('[data-highlight]'))
  }
  async function hear(name,previous=''){
    await page.waitFor(previous=>[...document.querySelectorAll('body>div:not([hidden])')].some(el=>
      el.style.pointerEvents==='none'&&el.style.transform.includes('translate(')&&Number(el.style.opacity)>.8
      &&el.textContent&&el.textContent!==previous),{args:[previous],timeoutMs:15000,label:'Реплика '+name})
    const s=await shot(name,0)
    assert.ok(s.line&&s.line!==previous,name)
    console.log('Реплика',s.line)
    return s.line
  }
  for(const time of ['day','night'])await route('avenue',time,async()=>{
    await turn(683,23)
    await shot('avenue-'+time)
  })
  for(const time of ['day','night'])await route('vista',time,async()=>{
    await move('z',208)
    await toggle()
    await turn(228,-97)
    await zoom(250)
    await shot('horizon-'+time,1600)
    await toggle()
    await move('z',219)
    await move('x',1114)
    await turn(341,16)
    await shot('street-'+time)
  })
  await route('watch','night',async()=>{
    await shot('square-night')
    await move('z',208)
    await turn(70,23)
    await shot('watch-night')
    await labels('watch-alt')
  })
  await route('tavern','night',async()=>{
    await move('z',219)
    await move('x',1114)
    await move('z',212)
    await turn(341,4)
    await shot('tavern-door')
    await turn(-341,-4)
    await move('x',1122.3)
    await turn(341,78)
    const room=await shot('tavern')
    assert.equal(room.inside,'astohan-stormberg-tavern-3')
    if(stage==='after'){
      try{
        await labels('tavern-alt')
        const line=await hear('tavern-call')
        await hear('tavern-answer',line)
      }catch(error){failures.push(String(error));console.error(error)}
    }
    await turn(116,0)
    await shot('visitors')
    await turn(-457,-78)
    await move('x',1126)
    await move('z',211.17)
    await turn(341,40)
    await shot('bar')
    for(let i=0;i<8;i++){
      const hint=await page.evaluate(()=>document.querySelector('#hint').textContent)
      if(hint.includes('Матильда'))break
      await key('Tab','Tab',9)
      await wait(180)
    }
    await page.waitFor(()=>!document.querySelector('#hint').hidden&&document.querySelector('#hint').textContent.includes('Матильда'),{timeoutMs:5000})
    await key('KeyE','e',69)
    await page.waitFor(()=>!!document.body.dataset.speaking&&!!document.querySelector('.cinematic-face[data-portrait="ready"]'),{timeoutMs:20000})
    assert.equal((await shot('host')).speaking,'astohan-stormberg-tavern-3-resident-0')
    await key('Escape','Escape',27)
    await page.waitFor(()=>!document.body.dataset.speaking)
  })
  await route('fountain','day',async()=>{
    await move('z',213.2)
    await move('x',1101.3)
    await turn(-222,48)
    await zoom(-760)
    await shot('fountain')
    await turn(222,-48)
    await move('z',210.48)
    await turn(-352,62)
    await shot('fountain-bench')
  })
  await route('cycle','auto',async()=>{
    await move('z',208)
    await turn(70,23)
    await shot('watch-day')
    await key('KeyT','t',84)
    await shot('watch-changing',2800)
    const night=await shot('watch-changed',10500)
    assert.equal(night.light,'night')
    assert.ok(Number(night.night)>.95)
    for(const mode of ['morning','day','evening','auto']){
      await key('KeyT','t',84)
      await page.waitFor(m=>document.querySelector('#world').dataset.light===m,{args:[mode]})
    }
    assert.equal((await shot('watch-auto',13000)).light,'auto')
  })
})
assert.deepEqual(failures,[])
assert.equal(new Set(Object.values(shots).map(s=>s.build)).size,1)
