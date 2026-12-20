// Прогулка по уже запущенному образцу. Аргумент before или after задаёт каталог.
// Снимаем один маршрут в тех же координатах и с одинаковым поворотом камеры.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait } from '../.agent-tasks/browser.mjs'
import { tour } from './open-world-route.mjs'

const stage = process.argv[2]
assert.ok(['before','after'].includes(stage))
const root = resolve('tmp/open-world/storm-polish')
const out = resolve(root,stage)
await mkdir(out,{recursive:true})
const baseline = stage === 'after' ? JSON.parse(await readFile(resolve(root,'before/route.json'),'utf8')) : null
const selected = process.argv.slice(3)
const shots = selected.length ? JSON.parse(await readFile(resolve(out,'route.json'),'utf8').catch(()=>'{}')) : {}
await tour(out,selected,async ({page,move,leg,turn,zoom,toggle,read}) => {
  const shot = async (name,inside='',high=false) => {
    await wait(950)
    const s = await read()
    await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
    shots[name] = s
    await writeFile(resolve(out,'route.json'),JSON.stringify(shots,null,2))
    console.log(name,s.x,s.z,s.area)
    assert.equal(s.inside,inside)
    assert.equal(s.high,high)
    if (baseline) {
      const was = baseline[name]
      assert.ok(Math.hypot(was.x-s.x,was.z-s.z)<.4,name+' — изменилось место камеры')
    }
  }
  await leg('harbor',async()=>{
    await shot('01-square')
    await toggle();await shot('02-city-G','',true);await toggle()
    await move('z',219);await move('x',1149)
    await turn(-67,108);await shot('03-market');await turn(67,-108)
    await toggle();await zoom(-1120);await shot('04-market-G','',true);await toggle()
    await move('x',1162);await move('z',216);await move('x',1206)
    await turn(341,117);await shot('05-pier');await turn(-341,-117)
    await move('x',1215)
    await turn(648,177);await shot('06-boats')
  })
  await leg('hall',async()=>{
    await move('z',207.5);await shot('07-hall-door')
    await move('z',197);await turn(0,62)
    await shot('08-hall','astohan-stormberg-palace-0')
  })
  await leg('shop',async()=>{
    await move('z',246.2);await move('x',1113);await move('z',243)
    await zoom(-730);await turn(0,-17);await shot('09-shop-sign');await turn(0,115)
    await move('z',237.55);await turn(148,-38)
    await shot('10-alchemy','astohan-stormberg-shop-38')
    await turn(-148,38);await move('x',1115.4);await turn(13,0)
    await shot('11-alchemist','astohan-stormberg-shop-38')
  })
  await leg('tavern',async()=>{
    await move('z',219);await move('x',1114);await move('z',212);await move('x',1122.3)
    await turn(341,78)
    await shot('12-tavern','astohan-stormberg-tavern-3')
  })
})
