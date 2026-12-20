import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'

registerHooks({resolve(s,c,n){
  if (s.startsWith('.') && !s.endsWith('.ts') && !s.endsWith('.js')) s += '.ts'
  return n(s,c)
}})
const { waterAt } = await import('./terrain.ts')

const { lineClear, distance } = await import('./navigation.ts')
const { blocked, buildings } = await import('./buildings.ts')
const { streets } = await import('./interiors-streets.ts')
const { landscape } = await import('./vegetation.ts')

const geometry = new URL('../../rust/crates/sk-rules/src/geometry/', import.meta.url)
const map = JSON.parse(readFileSync(new URL('stormberg.json', geometry)))
const heights = readFileSync(new URL('asstohan-height.bin', geometry))
if(heights.length!==801*513*2)throw Error('Размер карты высот изменился')
function rows(data) {
  const index = Map.groupBy(data,w=>w.z)
  return (x,z,r=0)=>{
    for(let i=Math.ceil((z-r-.25)*2);i<=(z+r+.25)*2;i++){
      if(index.get(i/2)?.some(w=>x>=w.minX-.25-r && x<=w.maxX+.25+r)) return true
    }
    return false
  }
}
const water = rows(map.water), bridge = rows(map.bridge)
const pier = (x,z)=>map.piers.some(p=>Math.abs(p.x-x)<=p.width/2 && Math.abs(p.z-z)<=p.depth/2)
const deck = (x,z)=>bridge(x,z)||pier(x,z)
function height(x,z) {
  const u=x/2,v=z/2,k=Math.floor(v)*801+Math.floor(u)
  const a=u%1,b=v%1, h=i=>heights.readInt16LE(2*(k+i))/100
  return a+b<=1 ? (1-a-b)*h(0)+a*h(1)+b*h(801) : (a+b-1)*h(802)+(1-a)*h(801)+(1-b)*h(1)
}

// Пространственный индекс содержит и серверный снимок, и актуальные
// уличные предметы клиента. Так видны препятствия до пересборки снимка.
const grid=new Map()
function add(shape,kind) {
  const {x,z,width,depth,radius,yaw=0}=shape
  const reach=(radius || Math.hypot(width,depth)/2)+2
  const item={...shape,c:Math.cos(yaw),s:Math.sin(yaw),kind}
  for(let i=Math.floor((x-reach)/8);i<=Math.floor((x+reach)/8);i++)
    for(let j=Math.floor((z-reach)/8);j<=Math.floor((z+reach)/8);j++){
      const key=i+256*j
      if(!grid.has(key))grid.set(key,[])
      grid.get(key).push(item)
    }
}
for(const o of map.obstacles)add(o,'предмет')
for(const b of map.buildings)add(b,'дом')
for(const b of map.fortifications)add(b,'стена')
const forest=landscape()
const lots=streets()
for(const [i,b] of buildings.entries()){
  const c=Math.cos(b.yaw),s=Math.sin(b.yaw)
  for(const p of lots[i]){
    const [width,depth]=p.turn%2?[p.d,p.w]:[p.w,p.d]
    add({x:b.x+p.x*c+p.z*s,z:b.z-p.x*s+p.z*c,width,depth,yaw:b.yaw},p.key)
  }
}
const point=([x,z])=>x.toFixed(2)+','+z.toFixed(2)
const rim=Array.from({length:16},(_,i)=>[Math.cos(i*Math.PI/8)*1.2,Math.sin(i*Math.PI/8)*1.2])
function obstacle(x,z,cart) {
  const radius=cart?1.2:.31
  if(x<3||x>1597||z<3||z>1021)return 'граница'
  if(water(x,z,cart?1.2:0)&&!pier(x,z))return 'вода Rust'
  if(waterAt(x,z)||cart&&rim.some(([a,b])=>waterAt(x+a,z+b)))return 'вода 3D'
  for(const o of grid.get(Math.floor(x/8)+256*Math.floor(z/8))??[]){
    const dx=x-o.x,dz=z-o.z,r=cart?1.2:.29
    if(o.radius){
      if(dx*dx+dz*dz<(o.radius+r)**2)return 'ствол/камень '+point([o.x,o.z])
      continue
    }
    const u=Math.abs(dx*o.c-dz*o.s),v=dx*o.s+dz*o.c,w=o.width/2,d=o.depth/2
    if(o.kind==='дом'){
      if(u>w+.28+radius||Math.abs(v)>d+.28+radius)continue
      if(u<w-.46-radius&&v>-d+.46+radius&&(v<d-.46-radius||u<1-radius))continue
    }else if(o.kind==='стена'){
      if(u>=w+radius||Math.abs(v)>=d+radius)continue
    }else if(Math.max(0,u-w)**2+Math.max(0,Math.abs(v)-d)**2>=r*r)continue
    return o.kind+' '+point([o.x,o.z])
  }
  if(blocked(x,z,radius)||forest.blocked(x,z))return 'преграда 3D'
}

// Шаг и допуск уклона из stormberg.rs, дополнительно проверяем traversable
// внутри штатного lineClear. Непроходимый обход нельзя засчитывать.
function issue(a,b,cart) {
  const n=Math.max(1,Math.ceil(distance(a,b)/.08))
  let prev=a
  for(let i=1;i<=n;i++){
    const x=a[0]+(b[0]-a[0])*i/n,z=a[1]+(b[1]-a[1])*i/n
    const reason=obstacle(x,z,cart)
    if(reason)return point([x,z])+' '+reason
    if(Math.abs(height(...prev)-height(x,z))>1.12*distance(prev,[x,z])+.01&&!(deck(...prev)&&deck(x,z)))
      return point([x,z])+' уклон Rust'
    prev=[x,z]
  }
  if(!lineClear(a,b,(x,z)=>!!obstacle(x,z,cart)))return point(b)+' преграда или уклон 3D'
}

export { map, obstacle, issue, deck, point }
