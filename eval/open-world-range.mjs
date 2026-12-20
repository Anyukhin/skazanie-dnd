// node eval/open-world-range.mjs before|after
// Один пиксель мыши на кадр и шаг ветра 1/60 с. Серию повторяем со сглаживанием и без.
// Сравниваем остаточную разницу яркости после локального совмещения соседних кадров.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {wait} from '../.agent-tasks/browser.mjs'
import {tour} from './open-world-route.mjs'

const stage=process.argv[2]
assert.ok(['before','after'].includes(stage))
const out=resolve('tmp/open-world/range',stage)
await mkdir(out,{recursive:true})
const report={}
await tour(out,[],async({page,read,turn,toggle,zoom})=>{
  // Независимо от задержек CDP задаём одно и то же время только шейдеру ветра.
  // Вне микроповоротов и на обзорных кадрах работает обычное время приложения.
  await page.command('Page.addScriptToEvaluateOnNewDocument',{source:`
    (()=>{
      const proto=WebGL2RenderingContext.prototype, locations=new WeakSet()
      const lookup=proto.getUniformLocation,send=proto.uniform1f
      window.windProbe={time:null,writes:0}
      proto.getUniformLocation=function(program,key){
        const location=lookup.call(this,program,key)
        if(location&&key==='uWindTime')locations.add(location)
        return location
      }
      proto.uniform1f=function(location,value){
        if(window.windProbe.time!==null&&locations.has(location)){
          window.windProbe.writes++
          value=window.windProbe.time
        }
        return send.call(this,location,value)
      }
    })()
  `})
  await page.navigate('http://127.0.0.1:18945/?view=meadow&time=day')
  await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:60000})
  await wait(2300)
  const defaultRange=720
  const start=await read()
  assert.equal(start.light,'day')
  assert.deepEqual([+start.x,+start.z],[1104,334])
  report.start=start
  const save=()=>writeFile(resolve(out,'measurements.json'),JSON.stringify(report,null,2))
  async function shot(name){
    await wait(1100)
    const s=await read()
    assert.equal(s.build,start.build)
    assert.deepEqual([s.x,s.z],[start.x,start.z])
    await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
    console.log(name,s.build)
  }
  async function configure(range,aa){
    for(const type of ['keyDown','keyUp'])await page.command('Input.dispatchKeyEvent',{type,code:'KeyP',key:'p',windowsVirtualKeyCode:80})
    await page.waitForSelector('#graphics-dialog[open] select[name=vegetationRange]')
    const settings=()=>page.evaluate(()=>{
      const field=document.querySelector('select[name=vegetationRange]')
      return {range:+field.value,aa:document.querySelector('input[name=vegetationAA]').checked,
        options:[...field.options].map(o=>+o.value)}
    })
    const s=await settings()
    assert.deepEqual(s.options,[80,160,320,720,1400,2600])
    if(range===undefined){
      assert.equal(s.range,defaultRange)
      assert.equal(s.aa,true)
      await shot('settings')
    }else{
      if(s.range!==range)await page.evaluate(range=>{
        const field=document.querySelector('select[name=vegetationRange]')
        field.value=String(range)
        field.dispatchEvent(new Event('change',{bubbles:true}))
      },range)
      if(s.aa!==aa)await page.click('input[name=vegetationAA]')
      await wait(120)
      const now=await settings()
      assert.equal(now.range,range)
      assert.equal(now.aa,aa)
    }
    await page.click('#graphics-close')
    await page.waitFor(()=>!document.querySelector('#graphics-dialog').open)
    await wait(600)
  }
  async function motion(name){
    const clip={x:850,y:380,width:480,height:240,scale:1}
    const frames=[]
    const drag=(type,x)=>page.command('Input.dispatchMouseEvent',{type,x,y:350,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1})
    await drag('mousePressed',750)
    for(let i=0;i<11;i++){
      await page.evaluate(i=>{
        window.windProbe.time=20+i/60
        window.windProbe.writes=0
      },i)
      if(i)await drag('mouseMoved',750+i)
      const writes=await page.evaluate(async()=>{
        for(let j=0;j<4;j++)await new Promise(resolve=>requestAnimationFrame(resolve))
        return window.windProbe.writes
      })
      assert.ok(writes>0,'Не найдено время шейдера ветра')
      const {data}=await page.command('Page.captureScreenshot',{format:'png',clip,fromSurface:true,captureBeyondViewport:false})
      frames.push(data)
      await writeFile(resolve(out,name+'-'+i+'.png'),Buffer.from(data,'base64'))
    }
    await drag('mouseMoved',750)
    await drag('mouseReleased',750)
    await page.evaluate(()=>{window.windProbe.time=null})
    const end=await read()
    assert.deepEqual([end.x,end.z],[start.x,start.z])
    const result=await page.evaluate(async(frames,clip)=>{
      const {width:w,height:h}=clip,canvas=new OffscreenCanvas(w,h)
      const ctx=canvas.getContext('2d',{willReadFrequently:true})
      let previous
      const pairs=[]
      for(const src of frames){
        const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(src),c=>c.charCodeAt(0))],{type:'image/png'}))
        ctx.drawImage(bitmap,0,0)
        bitmap.close()
        const pixels=ctx.getImageData(0,0,w,h).data
        const luma=new Uint8Array(w*h)
        for(let i=0;i<luma.length;i++)luma[i]=Math.round(pixels[4*i]*.2126+pixels[4*i+1]*.7152+pixels[4*i+2]*.0722)
        if(previous){
          let total=0,large=0,n=0
          // Сетка 32×32. В каждом блоке подбираем целочисленный сдвиг для компенсации поворота камеры.
          for(let y=8;y+32<h-5;y+=32)for(let x=14;x+32<w-12;x+=32){
            let minimum=Infinity,offset=0
            for(let dy=-3;dy<=3;dy++)for(let dx=-11;dx<=11;dx++){
              let error=0
              for(let j=0;j<32;j+=3)for(let k=0;k<32;k+=3){
                const i=(y+j)*w+x+k
                error+=Math.abs(previous[i]-luma[i+dy*w+dx])
              }
              if(error<minimum){minimum=error;offset=dy*w+dx}
            }
            for(let j=0;j<32;j++)for(let k=0;k<32;k++){
              const i=(y+j)*w+x+k,d=Math.abs(previous[i]-luma[i+offset])
              total+=d;large+=Number(d>20);n++
            }
          }
          pairs.push({mae:total/n,over20:100*large/n})
        }
        previous=luma
      }
      return {mae:pairs.reduce((s,p)=>s+p.mae,0)/pairs.length,over20:pairs.reduce((s,p)=>s+p.over20,0)/pairs.length,pairs}
    },frames,clip)
    report[name]={clip,windStart:20,windStep:1/60,...result}
    await save()
    console.log(name,result.mae,result.over20)
  }
  await shot('meadow')
  await save()
  if(stage==='after')await configure()
  await motion('default')
  if(stage==='after'){
    await configure(defaultRange,false)
    await shot('no-aa')
    await motion('off')
    await configure(defaultRange,true)
    await motion('on')
  }
  await toggle()
  await turn(226,-65)
  await zoom(230)
  await shot('high')
  if(stage==='after'){
    for(const range of [80,160,320,720,1400,2600]){
      await configure(range,true)
      await shot('high-'+range)
    }
    await configure(defaultRange,true)
  }
  await save()
})
