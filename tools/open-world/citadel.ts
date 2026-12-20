import { toWorld } from './world-space'
import { InstancedMesh, Matrix4, Mesh, type Group, type Scene, type Vector3 } from 'three'
import { worldLoader } from './world-loader'
import { yardObstacles } from './citadel-yard'

type Point = [number, number]
type Footprint = {x:number, z:number, width:number, depth:number, yaw:number}
export const citadelObstacles: Footprint[] = []
const towers: Point[] = []
const walls: Footprint[] = []
const gates = [
  {x:1004,z:138,yaw:0},
  {x:1024,z:215,yaw:-Math.PI/2},
  {x:1104,z:292,yaw:0},
]
const keep = {x:1004,z:108}
// Ставка занимает южные 16×16 м донжона. У неподвижных стен и
// экспортируемых препятствий один контур, допуск у двери проверяется отдельно.
citadelObstacles.push({x:1004,z:100.3,width:34,depth:10.6,yaw:0})
for (const sign of [-1,1]) {
  citadelObstacles.push({x:1004+sign*12.2,z:113.3,width:9.6,depth:15.4,yaw:0})
  citadelObstacles.push({x:1004+sign*4.8,z:120.7,width:5.2,depth:.6,yaw:0})
}
for (const {x,z,yaw} of gates) {
  // Две опоры оставляют открытым восьмиметровый проезд.
  for (const sign of [-1,1]) citadelObstacles.push({
    x:x+sign*7*Math.cos(yaw),z:z-sign*7*Math.sin(yaw),yaw,width:6,depth:7,
  })
}

function curtain(points: Point[]) {
  for (let i=1;i<points.length;i++) {
    const [x,z]=points[i-1], [endX,endZ]=points[i]
    const dx=endX-x, dz=endZ-z, length=Math.hypot(dx,dz)
    const yaw=Math.atan2(-dz,dx), count=Math.round(length/10)
    citadelObstacles.push({x:x+dx/2,z:z+dz/2,width:length,depth:2,yaw})
    for (let j=0;j<count;j++) {
      const t=(j+.5)/count
      walls.push({x:x+dx*t,z:z+dz*t,width:length/count,depth:2,yaw})
    }
  }
  towers.push(...points.slice(1,-1))
}

// Северная кромка над обрывом. Внизу стена огибает старый тракт до озера.
// Со стороны залива оставляем причалы открытыми для разгрузки кораблей.
curtain([[994.5,138],[976,138],[976,88],[1004,88],[1026,94],[1032,116],[1032,138],[1013.5,138]])
curtain([[976,138],[978,178],[1000,188],[1009,195],[1024,205.5]])
curtain([[1024,224.5],[1024,252],[1044,282],[1072,292],[1094.5,292]])
curtain([[1113.5,292],[1144,292],[1175,266],[1183,238]])
curtain([[1032,138],[1068,141],[1106,143],[1145,151],[1167,171]])
towers.push([1183,238],[1167,171])
for (const [x,z] of towers) citadelObstacles.push({x,z,width:7.6,depth:7.6,yaw:0})

citadelObstacles.push(...yardObstacles)

const sections = citadelObstacles.map(p=>({...p,c:Math.cos(p.yaw),s:Math.sin(p.yaw)}))
export function citadelBlocked(x:number,z:number,radius:number) {
  if (x<970-radius || x>1188+radius || z<83-radius || z>297+radius) return false
  return sections.some(p=>{
    const dx=x-p.x,dz=z-p.z
    return Math.abs(dx*p.c-dz*p.s)<p.width/2+radius &&
      Math.abs(dx*p.s+dz*p.c)<p.depth/2+radius
  })
}

// В походном режиме дверь открывается внутрь. Физический просвет
// меняется синхронно со створками, планировщик видит неподвижные простенки.
let swing = 0
let chamber: ReturnType<typeof keepParts> | undefined

function keepParts(model:Group) {
  function part(name:string) {
    const node = model.getObjectByName(name)
    if (!node) throw new Error('В модели крепости не найдена часть ' + name)
    return node
  }
  const ceiling = part('HallCeiling')
  ceiling.traverse(node=>{if(node instanceof Mesh) node.castShadow=false})
  return {
    ceiling, baseY:model.position.y,
    shell:part('keep'),left:part('DoorLeft'),right:part('DoorRight'),
    floor:part('HallFloor'),front:part('HallFront'),back:part('HallBack'),
    west:part('HallWest'),east:part('HallEast'),
  }
}

export function citadelDoorBlocked(x:number,z:number,radius=.31) {
  if (Math.abs(x-1004)>2.4+radius || z<118-radius || z>121+radius) return false
  const dx=2.2-Math.abs(x-1004), dz=120.39-z
  const c=Math.cos(swing),s=Math.sin(swing)
  const along=Math.max(0,Math.abs(dx*c+dz*s-1.1)-1.1)
  const across=Math.max(0,Math.abs(dx*s-dz*c)-.12)
  return along*along+across*across<radius*radius
}

export function updateCitadel(x:number,z:number,dt:number,allowed:boolean,camera?:Vector3) {
  if (!chamber) return
  const near = Math.abs(x-1004)<3.8 && z>116.1 && z<125.8
  const inside = Math.abs(x-1004)<8 && z>=105 && z<121
  const cut = allowed && (inside || (near && z<121.55))
  swing = allowed ? swing+((near ? Math.PI/2 : 0)-swing)*(1-Math.exp(-11*dt)) : 0
  chamber.left.rotation.y = swing
  chamber.right.rotation.y = -swing
  chamber.shell.visible = !cut
  chamber.floor.visible = allowed && (cut || near || swing>.01)
  // Низкая камера видит деревянный потолок. В обзоре сверху зал открыт.
  chamber.ceiling.visible = chamber.floor.visible && !!camera && camera.y < chamber.baseY+6.03
  chamber.front.visible = cut && !!camera && camera.z<120.4
  chamber.back.visible = chamber.floor.visible && (!cut || !camera || camera.z>105.6)
  chamber.west.visible = chamber.floor.visible && (!cut || !camera || camera.x>996.6)
  chamber.east.visible = chamber.floor.visible && (!cut || !camera || camera.x<1011.4)
  chamber.left.visible = chamber.right.visible = !cut || chamber.front.visible
}

export async function placeCitadel(scene: Scene, heightAt:(x:number,z:number)=>number) {
  const loader=worldLoader()
  const transform=(x:number,z:number,yaw=0)=>{
    const [wx,wz]=toWorld(x,z)
    return new Matrix4().makeRotationY(yaw).setPosition(wx,heightAt(x,z),wz)
  }
  async function repeat(url:string, transforms:Matrix4[]) {
    const model=(await loader.loadAsync(url)).scene
    model.updateMatrixWorld(true)
    model.traverse(part=>{
      if (!(part instanceof Mesh)) return
      const mesh=new InstancedMesh(part.geometry,part.material,transforms.length)
      mesh.name='citadel/'+part.name
      mesh.receiveShadow=mesh.castShadow=true
      transforms.forEach((m,i)=>mesh.setMatrixAt(i,new Matrix4().multiplyMatrices(m,part.matrixWorld)))
      scene.add(mesh)
    })
  }
  const spans=walls.map(({x,z,yaw,width})=>{
    const dx=width*Math.cos(yaw)/2,dz=-width*Math.sin(yaw)/2
    const a=heightAt(x-dx,z-dz), b=heightAt(x+dx,z+dz)
    // Наклоняем пролёт сдвигом по высоте. Вертикали зубцов остаются отвесными.
    const m=transform(x,z,yaw)
    m.elements[0]*=width/10
    m.elements[2]*=width/10
    m.elements[1]=(b-a)/10
    m.elements[13]=(a+b)/2
    return m
  })
  await Promise.all([
    loader.loadAsync(new URL('./citadel/keep.glb',import.meta.url).href).then(({scene:model})=>{
      model.position.setFromMatrixPosition(transform(keep.x,keep.z))
      model.traverse(node=>{if(node instanceof Mesh) node.castShadow=node.receiveShadow=true})
      chamber=keepParts(model)
      updateCitadel(0,0,0,false)
      scene.add(model)
    }),
    repeat(new URL('./citadel/tower.glb',import.meta.url).href,towers.map(([x,z])=>transform(x,z))),
    repeat(new URL('./citadel/wall.glb',import.meta.url).href,spans),
    repeat(new URL('./citadel/gate.glb',import.meta.url).href,gates.map(g=>transform(g.x,g.z,g.yaw))),
  ])
}
