// node tools/open-world/check-road-network.mjs
// Базовая сеть без активных заказов. Для телеги проверяем просвет 2,4 м
// вдоль траектории оси. Упряжку и радиус проверяет caravan-routes.test.mjs.
import { map, obstacle, issue, point } from './road-clearance.mjs'
import assert from 'node:assert/strict'
const { roads, bridgeAt } = await import('./terrain.ts')
const { places } = await import('./world.ts')
const { detour, distance } = await import('./navigation.ts')
const { docks, bankAt } = await import('./ferry-trip.ts')
assert.deepEqual(map.places, places.map(({id,x,z,radius})=>({id,x,z,radius})))
assert.equal(roads.length,18)
assert.equal(new Set(roads.map(r=>[r.from,r.to].sort().join('/'))).size,18)

function check(path,cart,approach) {
  const occupied=(x,z)=>!!obstacle(x,z,cart)
  const start=obstacle(...path[0],cart)
  if(start)return 'СТОП '+point(path[0])+' '+start
  // Причалы не узлы дорог. Для произвольной точки main.ts строит
  // detour сразу до цели, без промежуточных узлов через каждые 3 м.
  if(approach){
    const [a,b]=path
    const direct=issue(a,b,cart)
    if(!direct)return 'прямо'
    const around=detour(a,b,occupied)
    if(!around)return 'СТОП '+direct
    let length=0,prev=a
    for(const next of around){
      const problem=issue(prev,next,cart)
      if(problem)return 'СТОП '+problem
      length+=distance(prev,next)
      prev=next
    }
    assert.deepEqual(prev,b)
    return 'обход '+direct+' ('+length.toFixed(1)+' м)'
  }
  const bypass=[]
  for(let i=1;i<path.length;i++){
    const a=path[i-1]
    const problem=issue(a,path[i],cart)
    if(!problem)continue
    let found=false
    // Как в main.ts, пробуем ближайшие 16 узлов, не пропуская конец.
    for(let j=i;j<Math.min(path.length,i+16);j++){
      if(occupied(...path[j]))continue
      const around=detour(a,path[j],occupied)
      if(!around||around.some((b,k)=>issue(k?around[k-1]:a,b,cart)))continue
      bypass.push(problem)
      found=true
      i=j
      break
    }
    if(!found)return 'СТОП '+problem
  }
  return bypass.length?'обход '+bypass.join(' / '):'прямо'
}
let stopped=0
function report(label,path,approach=false) {
  const hero=check(path,false,approach),cart=check(path,true,approach)
  if(hero.startsWith('СТОП')||cart.startsWith('СТОП'))stopped++
  const bridges=approach?'':' | узлов на мостах '+path.filter(p=>bridgeAt(...p)).length
  console.log(label+' | герой '+hero+' | телега '+cart+bridges)
}
for(const {from,to,points} of roads){
  report(from.slice(8)+' → '+to.slice(8),points)
  report(to.slice(8)+' → '+from.slice(8),points.toReversed())
}
for(const [bank,place] of [['south','mittlayd'],['north','mirror-lake']]){
  const {x,z}=places.find(p=>p.id==='astohan-'+place)
  const dock=[docks[bank].x,docks[bank].z]
  assert.equal(bankAt(...dock),bank)
  report(place+' → '+bank,[[x,z],dock],true)
  report(bank+' → '+place,[dock,[x,z]],true)
}
console.log('Направлений дорог 36, подходов к парому 4, остановок по направлениям '+stopped)
if(stopped)process.exitCode=1
