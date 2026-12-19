import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'

registerHooks({resolve(s,c,next){
  if (s.endsWith('.json')) return {...next(s,c),importAttributes:{type:'json'}}
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s+='.ts'
  return next(s,c)
}})
const { buildings }=await import('./buildings.ts')
const { furnish }=await import('./interiors-layout.ts')
const rooms=buildings.filter(b=>b.placeId==='astohan-willow-ford' ||
  (b.placeId==='astohan-mittlayd' && b.kind!=='tavern' && b.model!=='Mill'))
const rx=p=>(p.turn%2?p.d:p.w)/2
const rz=p=>(p.turn%2?p.w:p.d)/2
const distance=(p,x,z)=>Math.hypot(Math.max(0,Math.abs(p.x-x)-rx(p)),Math.max(0,Math.abs(p.z-z)-rz(p)))

for(const b of rooms) {
  const {props,cast}=furnish(b)
  const people=cast.filter(p=>!p.outside)
  test(b.name+' — предметы внутри, без пересечений и на опоре',()=>{
    for(const [i,p] of props.entries()) {
      assert(Math.abs(p.x)+rx(p)<=b.width/2-.48 && Math.abs(p.z)+rz(p)<=b.depth/2-.48,p.key)
      if(p.info) assert(p.info.text.length>0,p.key)
      for(const q of props.slice(i+1)) {
        if(p.y+p.h<=q.y || q.y+q.h<=p.y) continue
        assert(Math.abs(p.x-q.x)>=rx(p)+rx(q) || Math.abs(p.z-q.z)>=rz(p)+rz(q),p.key+' / '+q.key)
      }
      if(p.y) assert(props.some(q=>q.y+q.h===p.y &&
        Math.abs(p.x-q.x)+rx(p)<=rx(q) && Math.abs(p.z-q.z)+rz(p)<=rz(q)),p.key)
      if(!p.y) for(const n of people) assert(distance(p,n.x,n.z)>=.32,n.info.name+' / '+p.key)
    }
  })

  test(b.name+' — от двери к каждой ближайшей подсказке и обратно',()=>{
    const targets=[...props.filter(p=>p.info),...people]
    const remaining=new Set(targets)
    const floor=props.filter(p=>!p.y)
    const start=b.depth/2-.7
    const queue=[[0,0]], seen=new Set(['0,0'])
    const free=(x,z)=>floor.every(p=>distance(p,x,z)>=.31) && people.every(p=>Math.hypot(p.x-x,p.z-z)>=.63)
    for(let z=b.depth/2;z>=start;z-=.05) assert(free(0,z))
    for(const [i,j] of queue) {
      const x=i/10,z=start+j/10
      let nearest,range=1.98
      for(const t of targets) {
        const d=Math.hypot(t.x-x,t.z-z)
        if(d<range) {nearest=t; range=d}
      }
      remaining.delete(nearest)
      for(const [u,v] of [[i-1,j],[i+1,j],[i,j-1],[i,j+1]]) {
        const key=u+','+v
        if(seen.has(key)) continue
        seen.add(key)
        if(Math.abs(u/10)>b.width/2-.7 || Math.abs(start+v/10)>start || !free(u/10,start+v/10)) continue
        queue.push([u,v])
      }
    }
    assert.deepEqual([...remaining].map(p=>p.info.name),[])
    for(const p of people){
      const counter=floor.find(t=>t.key==='sk_table_royal' && Math.abs(t.x-p.x)<.2 && t.z>p.z && t.z-p.z<1.2)
      if(counter) assert(queue.some(([i,j])=>Math.abs(i/10-p.x)<.2 && Math.abs(start+j/10-counter.z-rz(counter)-.46)<.12))
    }
  })
}

// После переноса старый герой может попасть в любую точку комнаты,
// включая место за столом, которое не проверяют пути к подсказкам.
for (const b of rooms.filter(b=>b.placeId==='astohan-mittlayd')) {
  test(b.name+' — из каждого свободного участка пола есть путь к двери',()=>{
    const props=furnish(b).props.filter(p=>!p.y)
    const scale=40
    const width=b.width*scale+1
    for (const margin of [.29,.31]) {
      const open=new Set()
      for (let i=0;i<width;i++) for(let j=0;j<=b.depth*scale;j++) {
        const x=i/scale-b.width/2, z=j/scale-b.depth/2
        if(Math.abs(x)>b.width/2-.77 || Math.abs(z)>b.depth/2-.77) continue
        if(props.every(p=>distance(p,x,z)>=margin)) open.add(i+j*width)
      }
      const door=b.width*scale/2+(b.depth-1)*scale*width
      assert(open.delete(door),'Порог перекрыт')
      const queue=[door]
      for(const cell of queue) {
        for(const next of [cell-1,cell+1,cell-width,cell+width]) {
          if(open.delete(next)) queue.push(next)
        }
      }
      assert.equal(open.size,0,'Отрезанный участок пола, отступ '+margin+' м')
    }
  })
}
