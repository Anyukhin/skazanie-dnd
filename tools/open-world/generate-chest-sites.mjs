import {registerHooks} from 'node:module'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'

registerHooks({resolve(s,c,n){if(s.startsWith('.')&&!s.endsWith('.ts')&&!s.endsWith('.js'))s+='.ts';return n(s,c)}})
const path=new URL('../../data/world-chests-2014.json',import.meta.url)
const scene=new URL('./chest-sites.ts',import.meta.url)
const source=readFileSync(path,'utf8').replace(/^\uFEFF/,'')
const shared=JSON.parse(source).chests.filter(p=>!p.locked)
const write=process.argv.includes('--write')
// Клиенту нужны только доступные для осмотра места, без содержимого.
const sites='// Из data/world-chests-2014.json через node tools/open-world/generate-chest-sites.mjs --write.\nexport const chestSites = [\n'+
  shared.map(({items,...site})=>'  '+JSON.stringify(site)+',').join('\n')+'\n]\n'
if(write)writeFileSync(scene,sites)
else assert.equal(readFileSync(scene,'utf8').replaceAll('\r\n','\n'),sites)
const {buildings}=await import('./buildings.ts')
const {furnish}=await import('./interiors-layout.ts')
const {innRoom,furnishInnFloor}=await import('./inn-floor.ts')
const locked=[]
for(const b of [...buildings,innRoom]){
  const {props}=b===innRoom?furnishInnFloor():furnish(b)
  const c=Math.cos(b.yaw),s=Math.sin(b.yaw)
  for(const [i,p] of props.filter(p=>p.key==='chest_wood').entries()){
    locked.push({id:'world-chest-'+b.id+'-'+i,name:p.info?.name??'Запертый сундук',zone:b.placeId,building:b.id,
      x:+(b.x+p.x*c+p.z*s).toFixed(6),z:+(b.z-p.x*s+p.z*c).toFixed(6),floor:b===innRoom?1:0,locked:true,items:[]})
  }
}
const chests=[...shared,...locked]
assert.equal(new Set(chests.map(p=>p.id)).size,chests.length)
if(write)writeFileSync(path,'{\n  "chests": [\n'+chests.map(p=>'    '+JSON.stringify(p)).join(',\n')+'\n  ]\n}\n')
else assert.deepEqual(JSON.parse(source).chests,chests)
