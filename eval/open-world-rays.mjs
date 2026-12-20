// node eval/open-world-rays.mjs before|after|green-before|green-after|evening-after|final [city trees harbor morning day]
// На обеих версиях камера смотрит в сторону заката, автоэкспозицию вручную не меняем.
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {wait} from '../.agent-tasks/browser.mjs'
import {tour} from './open-world-route.mjs'

const stage=process.argv[2], selected=process.argv.slice(3)
assert.ok(['before','after','green-before','green-after','evening-after','final'].includes(stage))
const plants=stage.startsWith('green-'), final=stage==='final'
const root=resolve('tmp/open-world',plants?'vegetation':'rays'),out=final?resolve('tmp/open-world/life/final/after'):resolve(root,stage.replace('green-',''))
await mkdir(out,{recursive:true})
const url='http://127.0.0.1:'+(stage==='before'?18957:18945)+'/?time=evening'
const load=async path=>JSON.parse(await readFile(resolve(path,'route.json'),'utf8'))
const baseline=final?await load(resolve(out,'../before')):stage.endsWith('after')?await load(resolve(root,stage==='evening-after'?'after':'before')):null
const shots=selected.length?await load(out).catch(()=>({})):{}
const failures=[]
await tour(out,[],async({page,move,turn,zoom,read})=>{
  async function route(name,fn,time='evening') {
    if(selected.length&&!selected.includes(name))return
    await page.navigate(url.replace('evening',time))
    await page.waitFor(time=>{
      const s=document.querySelector('#world')?.dataset
      return s?.mode==='walk'&&s.light===time
    },{args:[time],timeoutMs:60000})
    await wait(2400)
    try {await fn()}catch(error){
      failures.push(name+' '+String(error))
      console.error(failures.at(-1))
      await page.screenshot(resolve(out,'failed-'+name+'.png'),{fullPage:false})
    }
  }
  async function sunset(name,dx=-233){
    await turn(dx,-18)
    await wait(1100)
    const s=await read()
    assert.equal(s.light,'evening')
    assert.ok(!s.high&&!s.inside)
    shots[name]={...s,dx}
    await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
    await writeFile(resolve(out,'route.json'),JSON.stringify(shots,null,2))
    console.log(name,s.x,s.z,s.build)
    await turn(-dx,18)
    if(baseline?.[name]){
      const old=baseline[name]
      assert.ok(Math.hypot(s.x-old.x,s.z-old.z)<.55,name+' — другая точка')
      assert.equal(dx,old.dx)
    }
  }
  if(plants||final){
    for(const time of ['morning','day'])await route(time,async()=>{
      async function view(name,dx,dy){
        await turn(dx,dy)
        await wait(900)
        const key=time+'-'+name,s=await read()
        shots[key]={...s,dx,dy}
        await page.screenshot(resolve(out,key+'.png'),{fullPage:false})
        await writeFile(resolve(out,'route.json'),JSON.stringify(shots,null,2))
        console.log(key,s.x,s.z,s.build)
        assert.equal(s.light,time)
        await turn(-dx,-dy)
        if(baseline?.[key]){
          const old=baseline[key]
          assert.ok(Math.hypot(s.x-old.x,s.z-old.z)<.35,key)
        }
      }
      await move('z',301)
      await move('x',1104)
      await zoom(-840)
      if(!final||time==='day')await view('grass',486,123)
      if(final&&time==='day')return
      if(!final)await view('verge',365,21)
      await move('z',316)
      await move('x',1104)
      await zoom(420)
      if(!final)await view('edge',218,-18)
      await move('z',330)
      if(!final)await view('wood',-241,-18)
      await view('glade',218,-18)
      if(final)return
      await zoom(-680)
      await view('flowers',-153,89)
    },time)
    if(!final)return
  }
  await route('city',async()=>{
    if(!final)await sunset('square')
    await move('z',219)
    await move('x',1149)
    await move('z',216)
    await sunset('market',-255)
  })
  await route('trees',async()=>{
    await move('z',316)
    await move('x',1104)
    await zoom(-420)
    for(const z of final?[330]:[318,320,322,324,326,328,330,332,334,336,338]){
      await move('z',z)
      await sunset('forest-'+z,-241)
    }
  })
  await route('harbor',async()=>{
    await move('z',219)
    await move('x',1162)
    await move('z',216)
    await move('x',1216)
    await move('z',198)
    if(!final)await sunset('pier')
    await move('x',1202)
    await move('z',186)
    await move('x',1257)
    await sunset('harbor',-249)
    if(final)return
    await move('x',1260)
    await sunset('ships',-174)
  })
})
assert.deepEqual(failures,[])
assert.equal(new Set(Object.values(shots).map(s=>s.build)).size,1)
