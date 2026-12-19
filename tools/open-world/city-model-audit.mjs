// Запуск из корня: node tools/open-world/city-model-audit.mjs [--before]
// Изолированный Vite без сборки и подключения к партии. Реестр и листы — в tmp.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { withBrowser } from '../../.agent-tasks/browser.mjs'
import { blenderReplacements } from '../../vite.replacements.mjs'

const before=process.argv.includes('--before')
const output=resolve('tmp/open-world/model-audit',before?'before':'after')
await mkdir(output,{recursive:true})
// Перечни берём из тех же функций, что использует игра. Дополнительные
// экспорты существуют только в этой проверке.
const probes={
  'interiors.ts':'model', 'harbor.ts':'gear,placedCargo,placedSpans', 'citadel.ts':'walls,towers,gates',
  'vegetation.ts':'meadow,patchSize,columns', 'vegetation-models.ts':'models,variant,simplified',
  'city-torches.ts':'placements',
}
const server=await createServer({
  configFile:false,envDir:false,cacheDir:resolve('tmp/open-world/model-audit/vite'),
  define:{...blenderReplacements('game').config().define,__STORM_COMPARE__:'false'},
  optimizeDeps:{noDiscovery:true,include:[]},server:{host:'127.0.0.1',port:19963,watch:null},
  plugins:[{name:'stormberg-model-audit',enforce:'pre',
    transform(code,id){
      if(!id.includes('/tools/open-world/'))return
      if(before&&id.endsWith('/city-workshop.ts'))return 'export const workshop={}'
      const names=probes[id.split('/').pop()]
      if(id.endsWith('/harbor.ts')){
        code='const placedCargo=[], placedSpans={deck:0,support:0}\n'+code
          .replace('const item=tools.get(key)', 'placedCargo.push(key);const item=tools.get(key)')
          .replace('const deck=boards.scene.clone()', 'placedSpans.deck++;const deck=boards.scene.clone()')
          .replace('const support=pier.clone()', 'placedSpans.support++;const support=pier.clone()')
      }
      if(names)return code+'\nexport { '+names+' }'
    },
    configureServer(s){
      s.middlewares.use('/model-audit',(_,res)=>{
        res.setHeader('content-type','text/html')
        res.end('<!doctype html><html lang="ru"><title>Штормберг</title><body></body></html>')
      })
    },
  }],
})
try {
  await server.listen()
  await withBrowser({gpu:true,pageCount:1,timeoutMs:120000},async({pages:[page]})=>{
    await page.navigate(server.resolvedUrls.local[0]+'model-audit')
    const catalog=await page.evaluate(async ()=>{
      const audit=await import('/tools/open-world/city-model-catalog.mjs')
      window.audit=await audit.collect()
      return window.audit.index()
    })
    const {rows,people}=catalog
    assert(rows.length && people.length)
    const sheets=[]
    for(const category of new Set(rows.map(r=>r.category))){
      const group=rows.filter(r=>r.category===category)
      for(let i=0;i<group.length;i+=24){
        const entries=group.slice(i,i+24)
        const filename=category+'-'+(i/24+1)+'.png'
        const result=await page.evaluate(ids=>window.audit.sheet(ids),entries.map(r=>r.id))
        await writeFile(resolve(output,filename),Buffer.from(result.png.split(',')[1],'base64'))
        await writeFile(resolve(output,'small-'+filename),Buffer.from(result.small.split(',')[1],'base64'))
        sheets.push(filename)
        for(const [j,row] of entries.entries())Object.assign(row,result.stats[j],{sheet:filename,cell:j+1})
        console.log(filename,entries.length)
      }
    }
    await writeFile(resolve(output,'registry.json'),JSON.stringify(catalog,null,2))
    const counts=Object.groupBy(rows,r=>r.category)
    const titles={architecture:'Архитектура',residents:'Костюмы',props:'Обстановка',nature:'Растительность и камни',harbor:'Порт'}
    const lines=['# Штормберг · реестр моделей','',
      before?'Исходный набор без замен мастерских.':'Обновлённый набор мастерских.',
      'Это **'+rows.length+' позиций**, включая отдельные уровни детализации и повторы между портом и городом. Количество файлов GLB будет меньше.',
      'Для каждого вида показан один образец. Варианты размера и поворота считаются размещениями.',
      'Одежда жителей сгруппирована по ключу шаблона клиента. Полный состав указан в registry.json.',
      'Растительность ограничена прямоугольником x=970…1270, z=82…297. Учтены посадки до прореживания и смены детализации.',
      'Процедурный рельеф, вода, эффекты, анимационные позы и герои игроков в реестр не входят.','',
      ...Object.entries(counts).map(([k,v])=>'- '+titles[k]+' — '+v.length),
      '- Жителей — '+people.length+', в том числе в вечерних сменах — '+people.filter(p=>p.evening).length,'',...sheets.map(s=>'!['+s+']('+s+')'),'',
      '| Вид | Размещений | Треугольников | Источник | Лист |',
      '| --- | ---: | ---: | --- | --- |',
      ...rows.map(r=>'| '+[r.key,r.count||'—',r.triangles,r.source,r.sheet+' №'+r.cell].join(' | ')+' |')]
    await writeFile(resolve(output,'index.md'),lines.join('\n')+'\n')
    assert.deepEqual(rows.filter(r=>!r.triangles||!r.pixels).map(r=>r.key),[])
    console.log(output,rows.length,'моделей,',people.length,'жителей')
  })
} finally { await server.close() }
