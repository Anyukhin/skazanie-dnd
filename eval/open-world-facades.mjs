// Снимки открытого мира в двух сборках из одной точки при дневном свете.
// node eval/open-world-facades.mjs [before|after]
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait } from '../.agent-tasks/browser.mjs'
import { tour } from './open-world-route.mjs'

const root = resolve('tmp/open-world/seven/facades')
const urls = {
  before: 'http://127.0.0.1:18957/?time=day',
  after: 'http://127.0.0.1:18945/?weather=clear&time=day',
}
const stages = process.argv[2] ? [process.argv[2]] : ['before','after']
for (const stage of stages) {
  assert.ok(Object.hasOwn(urls,stage))
  const out = resolve(root,stage)
  await mkdir(out,{recursive:true})
  const baseline = stage === 'after' ? JSON.parse(await readFile(resolve(root,'before/route.json'),'utf8')) : null
  const frames = {}
  await tour(out,[],async ({page,move,turn,toggle,zoom,read}) => {
    const assets = []
    page.on('Network.responseReceived',({response})=>{
      if (response.url.includes('building-details') && response.status===200) assets.push(response.url)
    })
    await page.navigate(urls[stage])
    await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:60000})
    await wait(1250)
    const shot = async name => {
      await wait(1350)
      const s = await read()
      assert.equal(s.high,name.endsWith('-G'))
      assert.equal(s.inside,'')
      assert.equal(s.mode,'walk')
      if (baseline) {
        const previous = baseline[name]
        assert.ok(Math.hypot(previous.x-s.x,previous.z-s.z)<.4,name)
        assert.equal(s.weather,'clear')
        assert.equal(s.minute,previous.minute)
      }
      frames[name]=s
      await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
      await writeFile(resolve(out,'route.json'),JSON.stringify(frames,null,2))
      console.log(stage,name,s.x,s.z,s.minute,s.weather)
    }
    await move('z',219)
    await move('x',1110)
    await zoom(-355)
    await turn(258,-17)
    await shot('01-tavern')
    await turn(-258,17)
    await zoom(355)
    await move('x',1104)
    await move('z',246.8)
    await turn(498,-17)
    await shot('02-residence')
    await turn(-498,17)
    await move('x',1113)
    await turn(-15,-17)
    await shot('03-alchemy')
    await turn(15,17)
    await move('z',243)
    await toggle()
    await zoom(-1340)
    await turn(-181,32)
    await shot('04-crafts-G')
    assert.equal(assets.length>0,stage==='after','Загрузка комплекта пристроек')
  })
}
