// После двух прогонов city-model-audit.mjs создать автономную витрину.
// Команда из корня: node tools/open-world/city-model-preview.mjs
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {build} from 'vite'

const output=resolve('tmp/open-world/model-audit')
const manifest=async stage=>JSON.parse(await readFile(resolve(output,stage,'registry.json'),'utf8')).rows
const before=new Map((await manifest('before')).map(r=>[r.id,r]))
const rows=await manifest('after')
const titles={
  detail_flower_bed:'Каменная клумба',sk_fireplace:'Камин',sk_brazier:'Жаровня',
  sk_hearth_fire:'Очаг',sk_table_round:'Обеденный стол',sk_table_small:'Малый столик',
  detail_writing_desk:'Письменный стол',stool:'Табурет',book_5:'Книга',
  extra_scroll_pile:'Свитки',extra_coin_pouch:'Кошель',sk_basket:'Корзина',
  sk_jug:'Кувшин',sk_bread_loaf:'Хлеб',sk_bowl_stew:'Похлёбка',sk_broom:'Метла',
  kenney_town_banner_green:'Морское знамя',kenney_town_banner_red:'Алое знамя',
}
const models=[]
const textures={}
for(const [key,title] of Object.entries(titles)){
  const item=rows.find(r=>r.category==='props'&&r.key===key)
  const old=before.get(item.id)
  assert.notEqual(old.source,item.source)
  const count=rows.filter(r=>r.source===item.source).reduce((n,r)=>n+r.count,0)
  const versions=[]
  for(const entry of [old,item]){
    const name=entry.source
    assert(/^\/(assets|tools\/open-world)\/[a-zA-Z0-9._/-]+\.glb$/.test(name)&&!name.includes('..'))
    const glb=await readFile(resolve(name.startsWith('/assets/')?'public':'.',name.slice(1)))
    const json=JSON.parse(glb.toString('utf8',20,20+glb.readUInt32LE(12)))
    for(const material of json.materials){
      const texture=material.name?.match(/^skz:(kit-[a-z-]+)$/u)?.[1]
      if(texture&&!textures[texture])textures[texture]=(await readFile(resolve('public/assets/styles/stylized/materials',texture,'color.jpg'))).toString('base64')
    }
    versions.push({data:glb.toString('base64'),triangles:entry.triangles})
  }
  models.push({key,title,count,size:item.size,versions})
}
// Собирается только модуль просмотра в памяти, общий клиент и dist не затрагиваются.
const bundle=await build({configFile:false,envDir:false,publicDir:false,logLevel:'error',
 build:{write:false,lib:{entry:resolve('tools/open-world/city-model-viewer.mjs'),name:'Preview',formats:['iife']}}})
const js=bundle[0].output.find(o=>o.type==='chunk').code
const license=await readFile('node_modules/three/LICENSE','utf8')
const doc=`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Штормберг · Мастерские</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#332c26;background:#f6f1e7;font:16px system-ui}
main{width:min(1360px,96vw);margin:auto}header,nav,footer{display:flex;align-items:center;justify-content:space-between;gap:12px}
header{padding:32px 0 22px;border-bottom:1px solid #c8bda7}h1{font:normal clamp(26px,3vw,48px) Georgia;margin:5px 0}small{color:#785435;letter-spacing:.13em;font-weight:600}
button,select{cursor:pointer;background:#fffcf4;color:inherit;border:1px solid #b6a48a;border-radius:6px;padding:.65em;font:inherit}button:hover,select:hover{border-color:#563b23}
section{position:relative}canvas{display:block;width:100%;height:clamp(340px,56vh,720px);touch-action:none;cursor:grab}
canvas:active{cursor:grabbing}.labels{pointer-events:none;position:absolute;inset:0;display:grid;grid-template-columns:1fr 1fr}
.labels div{display:flex;justify-content:space-between;align-items:center;flex-direction:column;padding:22px 0;color:#73634d;font-variant-numeric:tabular-nums}
.labels div+div{border-left:1px solid #c8bda7}b{color:#403527;font:normal 26px Georgia}footer{border-top:1px solid #c8bda7;padding:18px 0;flex-wrap:wrap}
p{margin:0;color:#73634d;font-size:.95rem}#counter{font-weight:500}#status{color:#92431b}
@media(max-width:720px){header{flex-wrap:wrap;padding-top:20px}nav{width:100%}select{flex:1;min-width:0}footer{font-size:.9em}.labels div{font-size:.8em}b{font-size:21px}}
</style>
<main><header><div><small>ШТОРМБЕРГ · МАСТЕРСКИЕ</small><h1 id="title">Предметы города</h1><p id="counter"></p></div>
<nav><button id="prev" aria-label="Предыдущий предмет">←</button><select aria-label="Предмет"></select><button id="next" aria-label="Следующий предмет">→</button></nav></header>
<section><canvas></canvas><div class="labels"><div><b>До</b><span></span></div><div><b>После</b><span></span></div></div></section>
<footer><p>Потяните мышью, чтобы повернуть обе модели. Колесо меняет масштаб.</p>
<nav><button id="turn">Вращать</button><button id="reset">Исходный ракурс</button></nav></footer>
<p id="status" role="status">Загружаем модели…</p></main>
<script>window.catalog=${JSON.stringify({models,textures})}</script>
<script>${js.replaceAll('</script','<\\/script')}</script><!--${license}--></html>`
await writeFile(resolve(output,'compare.html'),doc)
console.log(models.length,models.reduce((n,r)=>n+r.count,0),doc.length)
