// Сценарии визуальной проверки и замеров проходят один и тот же маршрут через браузер.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'

export async function tour(out,selected,run) {
const errors = []
const viewport = {width:1600,height:900}
await withBrowser({gpu:true,pageCount:1,windowSize:viewport,timeoutMs:90000}, async ({pages:[page]}) => {
  const cmd = (name, args) => page.command(name,args)
  await cmd('Emulation.setDeviceMetricsOverride',{...viewport,deviceScaleFactor:1,mobile:false})
  await cmd('Network.enable')
  page.on('Runtime.exceptionThrown',e=>errors.push(e.exceptionDetails.exception?.description ?? e.exceptionDetails.text))
  page.on('Runtime.consoleAPICalled',e=>{
    const text = e.args.map(a=>a.value??a.description).join(' ')
    if(e.type==='error'||/GL_INVALID|shader error|WebGLProgram.*error/iu.test(text)) errors.push(text.slice(0,300))
    else if(/WebGLProgram/iu.test(text)) console.warn(text.slice(0,160))
  })
  page.on('Network.responseReceived',e=>{if(e.response.status>=400) errors.push([e.response.status,e.response.url])})
  const mouse = (type,x,y,extra={}) => cmd('Input.dispatchMouseEvent',{type,x,y,...extra})
  const turn = async (x,y) => {
    await mouse('mousePressed',750,350,{button:'left',buttons:1,clickCount:1})
    await mouse('mouseMoved',750+x,350+y,{button:'left',buttons:1})
    await mouse('mouseReleased',750+x,350+y,{button:'left',buttons:0,clickCount:1})
  }
  const zoom = deltaY => mouse('mouseWheel',710,480,{deltaX:0,deltaY})
  const toggle = async () => {
    for (const type of ['keyDown','keyUp']) await cmd('Input.dispatchKeyEvent',{type,code:'KeyG',key:'g'})
    await wait(1900)
  }
  const read = () => page.evaluate(() => ({
    ...document.querySelector('#world').dataset,
    high:document.querySelector('#high').getAttribute('aria-pressed')==='true',
    build:document.querySelector('script[src]').src,
  }))
  const move = async (axis,target) => page.evaluate(async (axis,target) => {
    const field = document.querySelector('#world')
    const at = () => Number(field.dataset[axis])
    const dir = Math.sign(target-at())
    const code = axis==='x' ? (dir>0?'KeyD':'KeyA') : (dir>0?'KeyS':'KeyW')
    const press = (key,type) => window.dispatchEvent(new KeyboardEvent(type,{code:key}))
    const started = performance.now()
    press(code,'keydown')
    press('ShiftLeft','keydown')
    try {
      while ((target-at())*dir>.075) {
        if (Math.abs(target-at())<3) press('ShiftLeft','keyup')
        if (performance.now()-started>31000) throw Error('Нет прохода '+field.dataset.x+', '+field.dataset.z+' к '+axis+'='+target)
        await new Promise(resolve=>requestAnimationFrame(resolve))
      }
    } finally { press('ShiftLeft','keyup');press(code,'keyup') }
  },axis,target)
  async function leg(name,fn) {
    if (selected.length && !selected.includes(name)) return
    await page.navigate('http://127.0.0.1:18945/')
    await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:60000})
    await wait(1200)
    try { await fn() } catch (e) {
      errors.push(String(e))
      console.error(name,String(e))
      await page.screenshot(resolve(out,'failed-'+name+'.png'),{fullPage:false})
    }
  }
  await run({page,move,leg,turn,zoom,toggle,read})
  assert.deepEqual(errors,[])
})
}
