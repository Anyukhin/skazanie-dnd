// node eval/open-world-halls.mjs before|after [hall inn rooms kitchen]
// Прогулка от площади без телепортации в комнаты. В основной серии повторяем углы съёмки.
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {wait} from '../.agent-tasks/browser.mjs'
import {tour} from './open-world-route.mjs'

const stage=process.argv[2], selected=process.argv.slice(3)
assert.ok(['before','after'].includes(stage))
const root=resolve('tmp/open-world/halls'),out=resolve(root,stage)
await mkdir(out,{recursive:true})
const baseline=stage==='after'?JSON.parse(await readFile(resolve(root,'before/route.json'),'utf8')):null
const log=selected.length?JSON.parse(await readFile(resolve(out,'route.json'),'utf8').catch(()=>'{}')):{}
const port=stage==='before'?18959:18945
const hall='astohan-stormberg-palace-0',inn='astohan-stormberg-tavern-3'
const errors=[]
await tour(out,[],async({page,move,turn,zoom,read})=>{
  async function route(name,time,fn){
    if(selected.length&&!selected.includes(name))return
    await page.navigate('http://127.0.0.1:'+port+'/?time='+time+'&weather=clear')
    await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:80000})
    await wait(1750)
    try{await fn()}catch(error){
      console.error(name,String(error),await read())
      errors.push(String(error))
      await page.screenshot(resolve(out,'failed-'+name+'.png'),{fullPage:false})
    }
  }
  async function shot(name,inside){
    await wait(1000)
    const s=await read()
    s.hint=await page.evaluate(()=>document.querySelector('#hint').hidden?'':document.querySelector('#hint').textContent)
    log[name]=s
    await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
    await writeFile(resolve(out,'route.json'),JSON.stringify(log,null,2))
    console.log(name,s.x,s.z,s.inside,s.hint)
    assert.equal(s.weather,'clear')
    if(inside!=null)assert.equal(s.inside,inside)
    if(baseline?.[name]){
      const old=baseline[name]
      assert.equal(s.light,old.light)
      assert.ok(Math.hypot(s.x-old.x,s.z-old.z)<.4,name+' — другая позиция')
    }
  }
  async function look(name,inside,dx,dy,wheel=0){
    if(wheel)await zoom(wheel)
    await turn(dx,dy)
    await shot(name,inside)
    await turn(-dx,-dy)
    if(wheel)await zoom(-wheel)
  }
  async function enterInn(outside=false){
    await move('z',219)
    await move('x',1114)
    await move('z',212)
    await move('x',1115)
    if(outside)await look('inn-front','',341,6,-230)
    await move('x',1121.35)
    assert.equal((await read()).inside,inn)
  }
  async function key(code,key,windowsVirtualKeyCode){
    for(const type of ['keyDown','keyUp'])await page.command('Input.dispatchKeyEvent',{type,code,key,windowsVirtualKeyCode})
  }
  async function interact(label,name,speaker=false){
    await wait(350)
    for(let i=0;i<10;i++){
      const target=await page.evaluate(()=>document.querySelector('#hint').textContent)
      if(target.includes(label))break
      await key('Tab','Tab',9)
      await wait(140)
    }
    await page.waitFor(label=>!document.querySelector('#hint').hidden&&document.querySelector('#hint').textContent.includes(label),
      {args:[label],label,timeoutMs:2200})
    await key('KeyE','e',69)
    if(speaker){
      await page.waitFor(()=>document.body.dataset.speaking==='astohan-stormberg-tavern-3-resident-0'
        && !!document.querySelector('.cinematic-face[data-portrait="ready"]'),{timeoutMs:20000})
    }else{
      await page.waitFor(label=>!document.querySelector('#read').hidden&&document.querySelector('#who').textContent.includes(label),
        {args:[label],label,timeoutMs:3500})
    }
    await shot(name)
    await key('Escape','Escape',27)
    await page.waitFor(()=>!document.body.dataset.speaking&&document.querySelector('#read').hidden)
  }
  async function level(expected){
    const s=await read()
    assert.equal(+s.floor,expected)
    assert.ok(Math.abs(+s.height-4*expected)<.05,JSON.stringify(s))
  }
  if(stage==='after')await route('hero-hall','day',async()=>{
    await move('z',196.3)
    await look('hall-crest',hall,0,-18,-785)
    await move('z',198.7)
    await look('hall-gallery',hall,0,-18,-600)
    await move('z',196.4)
    await move('x',1101.3)
    await look('hall-aisle',hall,121,-18,-450)
  })
  if(stage==='after')await route('hero-inn','night',async()=>{
    await enterInn()
    await move('x',1123.3)
    await look('inn-counter',inn,307,47,-740)
    await look('inn-hearth',inn,514,65,-740)
    await move('x',1125.46)
    await move('z',214.15)
    await move('x',1127.69)
    await move('z',215.06)
    await look('stove-side',inn,234,98,-935)
    await look('kitchen-wide',inn,303,85,-940)
    await move('z',213.84)
    await look('kitchen-table',inn,462,105,-760)
  })
  await route('hall','day',async()=>{
    await move('z',208)
    await look('hall-front','',0,-16)
    await move('z',197.4)
    await look('hall',hall,0,9,-370)
    await look('hall-wide',hall,0,63)
    await look('hall-left',hall,-135,45,-530)
    await look('hall-right',hall,135,45,-530)
    if(stage==='after'){
      await move('z',193.55)
      await move('x',1106.68)
      await look('council',hall,-136,12,-455)
      await interact('Кафедра совета','lectern')
      await move('x',1104)
    }
    await move('z',208)
    assert.equal((await read()).inside,'')
  })
  await route('inn','night',async()=>{
    await enterInn(true)
    await move('x',1122.3)
    await look('inn',inn,341,71,-515)
    await look('inn-left',inn,230,62,-575)
    await look('inn-right',inn,454,62,-575)
    await move('x',1126)
    await move('z',211.4)
    await look('bar',inn,341,51,-565)
    if(stage==='after'){
      await interact('Матильда','host',true)
      await interact('Книга долгов','book')
      await move('z',212.56)
      await move('x',1128.05)
      await look('behind-bar',inn,-32,41,-780)
      await move('x',1125.5)
      await move('z',212)
      await move('x',1115)
      assert.equal((await read()).inside,'')
    }
  })
  if(stage==='after')await route('kitchen','night',async()=>{
    await enterInn()
    await move('x',1125.46)
    await move('z',214.15)
    await look('kitchen-door',inn,342,36,-850)
    await move('x',1127.69)
    await look('kitchen',inn,347,74,-680)
    await interact('Плита Матильды','stove')
    await move('z',216.58)
    await look('pantry',inn,435,67,-900)
    await interact('Северные яблоки','apples')
    await move('z',214.15)
    await move('x',1125.45)
    await move('z',212)
    await move('x',1115)
    assert.equal((await read()).inside,'')
  })
  if(stage==='after')await route('rooms','night',async()=>{
    await enterInn()
    await move('z',207.43)
    await level(0)
    await look('stairs',inn,341,-17,-850)
    await move('x',1124.7)
    const middle=await read()
    assert.ok(+middle.height>1.5&&+middle.height<2.2,JSON.stringify(middle))
    await look('steps',null,341,-14,-850)
    await move('x',1128.55)
    await level(1)
    await look('landing',null,681,53,-785)
    for(const [z,name,label] of [[211,'pilot','Промеры лоцмана'],[214.75,'carters','Постель возчика']]){
      await move('z',z)
      await move('x',1125.93)
      await level(1)
      await look(name,null,-341,65,-560)
      if(name==='carters'){
        await move('x',1124.2)
        await move('z',215.24)
        await move('x',1122.1)
      }else await move('x',1123.8)
      await look(name+'-window',null,-338,85,-745)
      await interact(label,name+'-read')
      if(name==='carters'){
        await move('x',1124.2)
        await move('z',214.75)
      }
      await move('x',1128.55)
      await level(1)
    }
    await move('z',207.43)
    await move('x',1121.35)
    await level(0)
    await move('z',212)
    await move('x',1115)
    assert.equal((await read()).inside,'')
  })
})
assert.deepEqual(errors,[])
if(!selected.length)assert.equal(new Set(Object.values(log).map(s=>s.build)).size,1)
