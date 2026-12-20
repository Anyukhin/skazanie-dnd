// node eval/open-world-mittlayd.mjs before|after [mittlayd inn-mitt mill river doors]
// Контрольный снимок получает те же стартовые камеры через временный плагин Vite.
// В маршруте doors герой входит с площади с клавиатуры без смены стартовой точки.
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {wait} from '../.agent-tasks/browser.mjs'
import {tour} from './open-world-route.mjs'

const [stage,...selected]=process.argv.slice(2)
assert.ok(['before','after'].includes(stage))
const before=stage==='before'
const base=before?'http://127.0.0.1:18963/app/control.html':'http://127.0.0.1:18964/'
const root=resolve('tmp/open-world/mitt'),out=resolve(root,stage)
await mkdir(out,{recursive:true})
const baseline=before?null:JSON.parse(await readFile(resolve(root,'before/route.json'),'utf8'))
const report=resolve(out,'route.json')
const log=selected.length?JSON.parse(await readFile(report,'utf8').catch(()=>'{}')):{}
const inn='astohan-mittlayd-tavern-0',mill='astohan-mittlayd-shop-1'
const views={
  mittlayd:[1064,755,''],
  'inn-mitt':[1064,739,inn],
  mill:[1042.732,744.379,mill],
  river:[1045.4,672.7,''],
  ...before?{}:{'market-mitt':[1069.24,750,'']},
}
for(const name of selected)assert.ok(name==='doors'||Object.hasOwn(views,name),name)
await tour(out,[],async({page,move,turn,read})=>{
  async function start(view){
    await page.navigate(base+'?time=day&weather=clear&view='+view)
    await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:80000})
    await wait(1800)
    const s=await read(),[x,z,inside]=views[view]
    assert.ok(Math.hypot(s.x-x,s.z-z)<.02,view+' — неверный старт '+s.x+', '+s.z)
    assert.equal(s.inside,inside)
  }
  async function shot(name,inside,compare=true){
    await wait(850)
    const s=await read()
    s.hint=await page.evaluate(()=>document.querySelector('#hint').hidden?'':document.querySelector('#hint').textContent)
    log[name]=s
    await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
    await writeFile(report,JSON.stringify(log,null,2))
    console.log(name,s.x,s.z,s.inside,s.light,s.hint)
    assert.equal(s.weather,'clear')
    assert.equal(s.light,'day')
    assert.equal(s.inside,inside)
    if(compare&&baseline){
      const old=baseline[name]
      assert.ok(old,'Отсутствует исходный кадр '+name)
      assert.equal(s.light,old.light)
      assert.ok(Math.hypot(s.x-old.x,s.z-old.z)<.35,name+' — другая позиция')
    }
  }
  async function key(code,key,windowsVirtualKeyCode){
    for(const type of ['keyDown','keyUp'])await page.command('Input.dispatchKeyEvent',{type,code,key,windowsVirtualKeyCode})
  }
  async function inspect(label,name,inside){
    await wait(350)
    for(let i=0;i<10;i++){
      if(await page.evaluate(text=>!document.querySelector('#hint').hidden&&document.querySelector('#hint').textContent.includes(text),label))break
      await key('Tab','Tab',9)
      await wait(170)
    }
    await key('KeyE','e',69)
    if(inside===mill){
      await page.waitFor(()=>!document.querySelector('#toast').hidden&&document.querySelector('#toast').textContent.includes('Зерно пошло'))
      await shot(name,inside,false)
      return
    }
    await page.waitFor(text=>!document.querySelector('#read').hidden&&document.querySelector('#who').textContent.includes(text),
      {args:[label],label,timeoutMs:3500})
    await shot(name,inside,false)
    await key('Escape','Escape',27)
    await page.waitFor(()=>document.querySelector('#read').hidden)
  }
  for(const name of [...Object.keys(views),'doors']){
    if(selected.length&&!selected.includes(name))continue
    try{
      if(name!=='doors'){
        await start(name)
        await shot(name,views[name][2],name!=='market-mitt')
        if(!before&&name==='mill'){
          await inspect('Жернов','mill-e',mill)
          for(const text of ['Продолжить','Остановить','Мука готова']){
            if(text!=='Мука готова')await key('KeyE','e',69)
            await page.waitFor(word=>document.querySelector('#hint').textContent.includes(word),{args:[text],label:text,timeoutMs:22000})
          }
          await shot('mill-done',mill,false)
        }
        if(!before&&name==='river'){
          assert.match(log.river.hint,/Переправиться/)
          for(const [bank,x,z] of [['north',1017.25,602.5],['south',1046.7,670.3]]){
            await key('KeyE','e',69)
            await page.waitFor(()=>document.querySelector('#world').dataset.ferry==='sailing',{timeoutMs:90000})
            await key('KeyE','e',69)
            await shot('river-sailing-'+bank,'',false)
            await page.waitFor(()=>document.querySelector('#world').dataset.ferry==='',{timeoutMs:90000})
            await shot('river-'+bank,'',false)
            const landed=log['river-'+bank]
            assert.ok(Math.hypot(landed.x-x,landed.z-z)<.02)
            assert.match(landed.hint,/Переправиться/)
          }
        }
        continue
      }
      await start('mittlayd')
      await move('z',746)
      await shot('inn-front','')
      await move('z',739.15)
      await shot('inn-entry',inn)
      if(!before){
        await move('x',1067)
        // Проверяем камеру и со стороны тыльной панели доски.
        await inspect('Записки у двери','inn-back',inn)
        await turn(683,0)
        await inspect('Записки у двери','inn-e',inn)
        await turn(-683,0)
        await move('x',1064)
      }
      await move('z',755)
      await shot('inn-exit','')
      await move('x',1051.15)
      await move('z',747.27)
      await turn(-224,0)
      await shot('mill-front','')
      await move('z',744.61)
      await shot('mill-entry',mill)
      await move('z',747.27)
      await shot('mill-exit','')
    }catch(error){
      console.error(name,await read())
      await page.screenshot(resolve(out,'failed-'+name+'.png'),{fullPage:false})
      throw error
    }
  }
})
