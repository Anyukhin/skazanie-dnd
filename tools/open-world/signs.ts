import { toWorld } from './world-space'
import { fordId } from './willow-ground'
import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Scene } from 'three'
import { shopOpen } from './resident-schedule'
import { buildings, type Building } from './buildings'

// Рисунки на медальонах написаны линией в поле 64 × 64, без шрифтовых символов.
const emblems: [RegExp, string][] = [
  [/суд|таможн/i, 'M32 9V53M19 54H45M9 21L32 16 55 21M14 21L5 39Q14 49 23 39ZM50 21L41 39Q50 49 59 39Z'],
  [/цирюль/i, 'M22 43L49 8M42 43L15 8M23 48A8 8 0 1 1 7 48A8 8 0 1 1 23 48M57 48A8 8 0 1 1 41 48A8 8 0 1 1 57 48'],
  [/рыб/i, 'M6 32Q21 10 45 29L57 19V45L45 35Q21 54 6 32ZM19 28V30M26 21L32 15 38 24'],
  [/снасти/i, 'M32 16V41C32 58 11 56 11 41V35L18 41M38 11A6 6 0 1 1 26 11A6 6 0 1 1 38 11M32 28Q45 13 54 28Q45 43 32 28'],
  [/алхим/i, 'M22 9H42M26 10V27L10 50Q8 55 16 55H48Q56 55 54 50L38 27V10M20 38Q30 34 44 38M31 45H32'],
  [/хлеб/i, 'M32 56V17L25 13 32 5 39 13 32 17M32 31Q16 30 16 18Q29 19 32 31Q48 30 48 18Q35 19 32 31M32 47Q16 46 16 34Q29 35 32 47Q48 46 48 34Q35 35 32 47'],
  [/свеч/i, 'M15 54H49M23 54V28H41V54M32 22Q20 19 33 5Q45 19 32 22ZM32 28V22M11 18L16 21M53 18L48 21'],
  [/куз|мастер/i, 'M7 23H56L50 34H41Q33 40 47 50H17Q30 41 23 33Q12 33 7 23ZM36 8V16M22 10L26 16M50 10L46 16'],
  [/тюрьм/i, 'M13 26H51V54H13ZM21 26V18A11 11 0 0 1 43 18V26M32 37V44'],
  [/башн|ратуш/i, 'M15 55V29L10 23V10H20V18H27V10H37V18H44V10H54V23L49 29V55ZM25 54V43Q32 31 39 43V54M16 29H48'],
  [/сукон|красил/i, 'M12 16Q12 8 22 8H51V47Q43 57 35 48H12ZM12 17H41V48M20 23V41M28 23V41'],
  [/кожев/i, 'M23 8Q32 18 41 8L53 17Q39 31 53 46L41 55Q32 46 23 55L11 46Q25 31 11 17Z'],
  [/солян/i, 'M8 46H56L46 27 38 32 28 16ZM28 16L29 37 38 32M46 15V21M43 18H49'],
  [/чайк/i, 'M5 24Q17 18 30 32Q41 13 58 15M20 43Q29 39 37 47Q45 36 55 38'],
  [/привал|тракт|припас/i, 'M14 16H44V49Q44 55 38 55H20Q14 55 14 49ZM44 23H51Q62 24 54 39L44 43M24 26V45M34 26V45M16 15Q22 4 31 12Q40 6 45 15'],
  [/кораб|парус/i, 'M6 40H58L46 53H18ZM31 38V7L10 34H31M37 15L53 34H37Z'],
]
const anchor = 'M32 19V55M39 12A7 7 0 1 1 25 12A7 7 0 1 1 39 12M18 26H46M8 35Q11 50 32 55Q53 50 56 35M8 35L17 39M56 35L47 39'

function lettering(name: string) {
  const quote = name.indexOf('«')
  if (quote > 0) return [name.slice(0, quote).trim(), name.slice(quote)]
  if (name.length <= 13) return [name]
  const breaks = [...name.matchAll(/ /g)].map(match => match.index!)
  const i = breaks.sort((a,b) => Math.abs(2*a-name.length)-Math.abs(2*b-name.length))[0]
  return i ? [name.slice(0,i), name.slice(i+1)] : [name]
}

function paintedSign(b: Building, closed=false) {
  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 240
  const c = canvas.getContext('2d')!
  const lacquer = b.kind === 'tavern' ? '#652925' : b.kind === 'shop' ? '#174841' : '#20384b'
  const gold = c.createLinearGradient(0,0,0,240)
  gold.addColorStop(0,'#ffd989')
  gold.addColorStop(.52,'#d59b49')
  gold.addColorStop(1,'#945224')
  const board = new Path2D('M34 4H734L764 34V206L734 236H34L4 206V34Z')
  c.clip(board)
  const wood = c.createLinearGradient(0,0,0,240)
  wood.addColorStop(0,'#915331')
  wood.addColorStop(.35,'#512919')
  wood.addColorStop(1,'#2d1612')
  c.fillStyle = wood
  c.fill(board)
  c.lineWidth = 2
  for (let i=0; i<100; i++) {
    c.strokeStyle = i%3 ? '#1e0f0b52' : '#e696542f'
    c.beginPath()
    for (let x=0; x<=780; x+=6) {
      c.lineTo(x, i*2.5+3*Math.sin(x*.021+i*.26)+1.4*Math.cos(x*.042+i))
    }
    c.stroke()
  }
  c.strokeStyle = '#21100d'
  c.lineWidth = 15
  c.stroke(board)
  c.lineWidth = 5
  c.strokeStyle = gold
  c.stroke(new Path2D('M44 19H724L749 44V196L724 221H44L19 196V44Z'))
  c.fillStyle = lacquer
  c.beginPath()
  c.arc(116,120,83,0,Math.PI*2)
  c.fill()
  c.stroke()
  c.save()
  c.translate(52,56)
  c.scale(2,2)
  c.lineWidth = 4
  c.lineJoin = c.lineCap = 'round'
  c.strokeStyle = '#ffdb8d'
  c.stroke(new Path2D(emblems.find(([pattern]) => pattern.test(b.name))?.[1] ?? anchor))
  c.restore()
  c.fillStyle = gold
  for (const y of [42,198]) {
    c.beginPath()
    c.arc(43,y,7,0,Math.PI*2)
    c.arc(725,y,7,0,Math.PI*2)
    c.fill()
  }
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.shadowColor = '#140904'
  c.shadowOffsetY = 4
  c.shadowBlur = 3
  const lines = closed?[b.name,'Закрыто до 08:00']:lettering(b.name)
  lines.forEach((line,i) => {
    const single = lines.length === 1
    const subtitle = !single && !i && b.name.includes('«')
    c.fillStyle = subtitle ? '#f5c074' : '#fff1be'
    c.font = 'bold ' + (single ? 92 : subtitle ? 61 : 78) + 'px Georgia, serif'
    c.fillText(line,469,single ? 122 : 81+i*84,499)
  })
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  map.anisotropy = 4
  return map
}

export function createSigns(scene: Scene) {
  // Плоскость лежит на краю козырька. Нижняя кромка выше дверной перемычки,
  // боковые края помещаются между знамёнами ратуши и суда.
  const plate = new PlaneGeometry(3.12,.975)
  const signs = buildings.filter(b => ['astohan-stormberg','astohan-mittlayd',fordId].includes(b.placeId) && b.kind !== 'house').map(b => {
    const mesh = new Mesh(plate, new MeshBasicMaterial({
      map: paintedSign(b), alphaTest: .5, toneMapped: false,
    }))
    const offset = b.depth/2 + .805
    const [wx,wz]=toWorld(b.x,b.z)
    mesh.position.set(wx+offset*Math.sin(b.yaw), b.y+3.38, wz+offset*Math.cos(b.yaw))
    mesh.rotation.y = b.yaw
    mesh.name = 'Sign_' + b.id
    mesh.visible = false
    scene.add(mesh)
    const shut=b.placeId==='astohan-stormberg'&&(b.kind==='shop'||b.kind==='forge')?paintedSign(b,true):undefined
    return {mesh,b,shut,open:mesh.material.map}
  })
  return function update(x: number, z: number, overview: boolean, eye?: {x:number;y:number;z:number},minute=720) {
    const [wx,wz]=toWorld(x,z)
    for (const {mesh,b,shut,open} of signs) {
      if(shut)mesh.material.map=shopOpen(b,minute)?open:shut
      const p = mesh.position
      mesh.visible = !overview && (p.x-wx)**2+(p.z-wz)**2 < 64**2 &&
        (!eye || (p.x-eye.x)**2+(p.y-eye.y)**2+(p.z-eye.z)**2 > 2.4**2)
    }
  }
}
