// Из корня: node eval/mittlayd-walk-profile.mjs before|after [day|night] [--programs].
// На 18964 нужен собранный образец --mittlayd. Камера, маршрут и масштаб одинаковы.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait } from '../.agent-tasks/browser.mjs'
import { tour } from './open-world-route.mjs'

const [version, filter] = process.argv.slice(2).filter(arg=>arg!=='--programs')
const trackPrograms=process.argv.includes('--programs')
assert.ok(['before','after'].includes(version))
const out=resolve('tmp/open-world/mitt/benchmark',version)
await mkdir(out,{recursive:true})
await tour(out,[],async ({page,read})=>{
  for (const phase of ['day','night']) {
    if (filter && phase!==filter) continue
    const rain=phase==='night'
    await page.navigate('http://127.0.0.1:18964/?view=mittlayd&time='+phase+'&weather='+(rain?'rain':'clear'))
    await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:100000})
    const start=await read()
    assert.equal(start.light,phase)
    assert.ok(Math.hypot(+start.x-1064,+start.z-755)<.3)
    const loading=await page.evaluate(()=>Math.round(performance.now()))
    await wait(2400)
    await page.screenshot(resolve(out,phase+'-start.png'),{fullPage:false})
    await wait(1100)
    const stats=await page.evaluate(async trackPrograms=>{
      const canvas=document.querySelector('#world'), gl=canvas.getContext('webgl2')
      const ext=gl.getExtension('WEBGL_debug_renderer_info')
      const gpu=gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL??gl.RENDERER)
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
      const press=(code,on)=>window.dispatchEvent(new KeyboardEvent(on?'keydown':'keyup',{code}))
      const deltas=[]
      let then=await frame(),t=then, turns=0, metres=0,z=Number(canvas.dataset.z)
      const key=()=>turns%2?'KeyS':'KeyW'
      // По одному вершинному шейдеру на программу Three.js. Остальные
      // варианты сохраняем в отчёте отдельно от материалов мебели.
      const programs=[], source=gl.shaderSource
      if(trackPrograms) gl.shaderSource=function(shader,code){
        if(code.includes('gl_Position')) programs.push({
          ms:Math.round(performance.now()-t), z:+canvas.dataset.z,
          name:code.match(/#define SHADER_NAME ([^\r\n]*)/)?.[1],
          furniture:['USE_INSTANCING','USE_NORMALMAP','USE_METALNESSMAP','USE_ROUGHNESSMAP','DOUBLE_SIDED']
            .every(flag=>code.includes('#define '+flag)),
        })
        return source.call(this,shader,code)
      }
      press(key(),true)
      try {
        while(then-t<30000){
          const now=await frame()
          deltas.push(+(now-then).toFixed(2))
          then=now
          const next=Number(canvas.dataset.z)
          metres+=Math.abs(next-z);z=next
          if(turns%2?z>=755:z<=746.5){
            press(key(),false);turns++;press(key(),true)
          }
        }
      }finally{
        press(key(),false)
        if(trackPrograms) delete gl.shaderSource
      }
      const sorted=deltas.slice().sort((a,b)=>a-b)
      return {...(trackPrograms?{programs}:{}),gpu,width:canvas.width,height:canvas.height,turns,metres:+metres.toFixed(2),
        fps:+(1000*deltas.length/(then-t)).toFixed(1),p95:sorted[Math.ceil(.95*sorted.length)-1],
        worst:sorted.at(-1),longFrames:deltas.filter(t=>t>50).length,deltas}
    },trackPrograms)
    await page.screenshot(resolve(out,phase+'-end.png'),{fullPage:false})
    const {deltas,...headline}=stats
    console.log(phase,loading,start.weather,headline)
    await writeFile(resolve(out,phase+'.json'),JSON.stringify({start,loading,...stats},null,2))
    if(trackPrograms) assert.deepEqual(stats.programs.filter(p=>p.furniture),[],'При ходьбе компилируется материал мебели')
    assert.ok(stats.turns>=3&&stats.metres>30,'Герой застрял во время прохода')
  }
})
