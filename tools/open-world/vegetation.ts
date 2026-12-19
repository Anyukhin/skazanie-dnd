import { shieldsHero } from './street-camera'
import { toWorld } from './world-space'
import { worldPlant, forestCell, extraGrass, patchBounds, distanceSquared, slopeAt } from './vegetation-space'
import { fordTrees } from './willow-yards'
import { fordClearing, fordGrassClearing } from './willow-ground'
import { farmClearing } from './mittlayd-fields'
import { millGardens } from './mittlayd-streets'
import { grassDetail, grassRanges, grassStep, blades, card } from './grass-detail'
import { distantMeadow } from './distant-meadow'
import { citadelBlocked } from './citadel'
import { streets } from './interiors-streets'
import { buildings, inside, blocked as nearWall } from './buildings'
import { stormbergPaving } from './terrain-paving'
import { Color, Vector3, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three'
import {treeDetail} from './tree-detail'
import { places } from './world'
import { heightAt, waterAt, roadDistance, bridgeAt, plantingHeight } from './terrain'
import { loadPlants, type Plant, type Species } from './vegetation-models'

const cellSize = 32
const capital = places.find(p => p.id === 'astohan-stormberg')!

// Отсев после выбора породы сохраняет последовательность посадок в остальном мире.
function inFortifications(x:number,z:number,margin:number) {
  if (citadelBlocked(x,z,margin)) return true
  if (x<970 || x>1050 || z<82 || z>202) return false
  if (x<1035 && z<142) return true
  return stormbergPaving(x-capital.x,z-capital.z)>-margin || !!inside(x,z) || nearWall(x,z,margin)
}
function garden(x: number, z: number, margin: number) {
  const dx = x - capital.x, dz = z - capital.z
  if (Math.max(Math.abs(dx), Math.abs(dz)) > capital.radius + 6) return true
  return stormbergPaving(dx,dz) < -margin && !inside(x,z) && !nearWall(x,z,margin)
}

function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

function ash(x: number, z: number) {
  return x < 640 && z > 622 + .53 * x + 35 * Math.sin(x * .014)
}
function wooded(x: number, z: number) {
  // Извилистая опушка Дикого леса и южные рощи у лагеря.
  const fringe = .09 * Math.sin(x / 23) + .08 * Math.cos(z / 17) + .044 * Math.sin((x + z) / 7)
  return ((x - 700) / 273) ** 2 + ((z - 495) / 193) ** 2 < 1 + fringe ||
    ((x - 1230) / 132) ** 2 + ((z - 1000) / 103) ** 2 < 1 + fringe ||
    ((x - 1515) / 85) ** 2 + ((z - 970) / 80) ** 2 < 1 + fringe
}
function clearing(x: number, z: number, margin: number) {
  return places.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < (p.radius + margin) ** 2)
}
function plant(rand: () => number, species: Species, x: number, z: number,
               height: number, width: number, tint: number, burial = .046): Plant {
  return { species, x, z, y: heightAt(x, z) - height * burial, height, width,
    angle: rand() * Math.PI * 2, color: new Color(tint).multiplyScalar(.69 + rand() * .58), rank: rand() }
}

export function landscape(registerTree?: (x:number,z:number,r:number)=>void) {
  const rand = random(171214)
  const cells = Array.from({ length: 50 * 32 }, (): Plant[] => [])
  const obstacles = new Map<number, {x: number, z: number, r: number}[]>()
  const landmarks: Plant[] = []
  function register(p: Plant, radius: number) {
    if (!radius) return
    registerTree?.(p.x,p.z,radius)
    const r = radius + .34
    for (let u = Math.floor((p.x-r)/4); u <= Math.floor((p.x+r)/4); u++) {
      for (let v = Math.floor((p.z-r)/4); v <= Math.floor((p.z+r)/4); v++) {
        const key = u + v * 512
        if (!obstacles.has(key)) obstacles.set(key, [])
        obstacles.get(key)!.push({x: p.x, z: p.z, r})
      }
    }
  }
  function landmark(id: string, dx: number, dz: number, species: Species, h: number, tint: number) {
    const site = places.find(p => p.id === 'astohan-' + id)!
    const tree = plant(rand, species, site.x + dx, site.z + dz, h, 1.28, tint)
    landmarks.push(tree)
    register(tree, h * .042)
  }
  landmark('eldrin-heart', 5, 0, 'elder', 43, 0xffec96)
  landmark('lomar-tower', 5, 3, 'twisted', 21, 0xe9dbcf)
  landmark('cursed-woods', -5, 3, 'snag', 28, 0xb69b9c)

  for (const [x, z, h] of [[1180, 406, 14], [1269, 451, 12]]) {
    const tree = plant(rand, 'oak', x, z, h, 1.53, 0xffeaaa)
    landmarks.push(tree)
    register(tree, h * .04)
  }

  // Случайное смещение внутри квадрата оставляет проход даже в густом лесу.
  for (let v = 0; v < 1024; v += 4) {
    for (let u = 0; u < 1600; u += 4) {
      const x = u + .55 + rand() * 2.9, z = v + .55 + rand() * 2.9
      const d = roadDistance(x, z)
      if (d < 3.65 || clearing(x, z, 2)) continue
      const h = plantingHeight(x, z)
      if (h <= 0) continue
      const burnt = ash(x, z), deep = wooded(x, z)
      const crop = x > 375 && x < 1370 && z > 649 && z < 890 && d > 5 && d < 52
      const thicket = Math.sin(x/17 + Math.cos(z/11)) + Math.cos(z/18) + Math.cos((x+z)/36)
      const roll = rand()
      let p: Plant, radius = 0
      if (roll < (h > 32 ? .128 : burnt ? .053 : crop ? .001 : .014)) {
        const tall = rand() < .32
        const size = (.38 + rand() ** 2 * (h > 32 ? 3.6 : 1.45)) * (tall ? 1.5 : 1)
        p = plant(rand, tall ? 'crag' : 'stone', x, z, size, tall ? 1 : .53, burnt ? 0x908595 : 0xe9d9c0, .22)
        radius = size * (tall ? .39 : .81)
      } else if (burnt) {
        if (roll > .088 + .016 * thicket) continue
        p = plant(rand, rand() < .5 ? 'snag' : 'twisted', x, z, 6 + rand() * 8, .91, 0xd4c0bf)
        radius = p.height * .033
      } else {
        if (h > 43 || crop || h < .42) continue
        const grove = thicket > 1.23 || (d < 16 && thicket > .65)
        const density = deep ? .54 + thicket * .056 : grove ? .268 : .036
        if (roll < density) {
          const pine = h > 25 || (z < 320 && rand() < .44)
          const species = pine ? 'pine' : rand() < .48 ? 'oak' : 'crown'
          const shade = pine ? 0xcaddf1 : [0xffccb3, 0xdfe9d2, 0xffeba3, 0xbbdfce, 0xfff7b7][Math.floor(rand()*5)]
          const young = rand() < (deep ? .12 : .27)
          p = plant(rand, species, x, z, young ? 3.2 + rand()*3.5 : (deep ? 9 : 6.3) + rand() * 8,
            (pine ? .84 : 1.17) + rand() * .42, shade)
          p.color.multiplyScalar(1.23)
          radius = p.height * .032
        } else if (roll < density + (deep ? .14 : grove || d < 11 ? .145 : .072)) {
          p = plant(rand, 'bush', x, z, .57 + rand() * 1.14, 1.14, 0xeee7b5, .12)
        } else continue
      }
      if (d < 3.2 + radius || waterAt(x, z) || waterAt(x + radius, z) || waterAt(x - radius, z) ||
          waterAt(x, z + radius) || waterAt(x, z - radius)) continue
      if (inFortifications(x,z,Math.max(1.65,radius)) || fordClearing(x,z,Math.max(1.9,radius))) continue
      register(p, radius)
      const key = Math.floor(x / cellSize) + Math.floor(z / cellSize) * 50
      cells[key].push(p)
    }
  }
  // Отдельное зерно сохраняет прежний лес при изменении кварталов.
  // Парные посадки у площади и на подходах к рынкам. Между кронами
  // оставлены просветы, чтобы с главной улицы читались вывески и входы.
  const avenues = [
    [-14,13],[12,13],[-13,-9],[11,-17],[-28,-5],[28,-6],[-28,8],[28,8],
    [-15,21],[16,21],[-10,-25],[11,-25],[-28,23],[28,22],[-47,22],[47,22],
    [-11,34],[16,35],
  ]
  const avenueRand = random(148)
  for (const [dx,dz] of avenues) {
    const x = capital.x + dx, z = capital.z + dz
    if (!garden(x,z,1.45) || waterAt(x,z) || roadDistance(x,z) < 4.5) continue
    const tree = plant(avenueRand, avenueRand() < .5 ? 'oak' : 'crown',
      x,z,5.6 + avenueRand()*1.25,.84,0xebf4b4)
    tree.rank *= .7
    register(tree, tree.height * .032)
    cells[Math.floor(x/cellSize) + Math.floor(z/cellSize)*50].push(tree)
  }
  const townRand = random(7425)
  for (let u = -capital.radius; u < capital.radius; u += 7) {
    for (let v = -capital.radius; v < capital.radius; v += 7) {
      const dx = u + townRand()*5, dz = v + townRand()*5
      const x = capital.x + dx, z = capital.z + dz
      if (Math.hypot(dx,dz) > capital.radius - 3 || waterAt(x,z) || roadDistance(x,z) < 5) continue
      const tree = townRand() < .32
      if (!garden(x,z,tree ? 3.2 : 1.15)) continue
      const p = tree
        ? plant(townRand, townRand() < .5 ? 'oak' : 'crown', x,z,4.6+townRand()*2.9,.94,0xdef2af)
        : plant(townRand, 'bush', x,z,.56+townRand()*.46,1.05,0xdaf0ad,.1)
      if (avenues.some(([a,b]) => (dx-a)**2 + (dz-b)**2 < 2.4**2)) continue
      if (!tree && !garden(x,z,1.65)) continue
      if (tree) register(p, p.height * .032)
      cells[Math.floor(x/cellSize) + Math.floor(z/cellSize)*50].push(p)
    }
  }

  stormbergGroves(cells, register)
  // У каждого дерева на площади есть твёрдая грядка в streets().
  // Второй коллайдер ствола заблокировал бы выход из старой позиции.
  const town = places.find(p => p.id === 'astohan-mittlayd')!
  const millRand = random(48142)
  for (const [dx,dz,species,h] of millGardens) {
    const x = town.x+dx, z = town.z+dz
    const bed = cells[Math.floor(x/cellSize) + Math.floor(z/cellSize)*50]
    const tree = plant(millRand,species,x,z,h,.93,0xeaf0b4)
    tree.rank = 0
    bed.push(tree)
    for (let i=0; i<3; i++) {
      const a = i*Math.PI*2/3+dx
      bed.push(plant(millRand,i===1?'shrub':'bush',x+.49*Math.sin(a),z+.49*Math.cos(a),
        .73+millRand()*.37,.91,i===1?0xffdeba:0xd9e9a7,.04))
    }
  }

  const fordRand = random(614905)
  for (const [x,z,height,species] of fordTrees) {
    const bed = cells[Math.floor(x/cellSize) + Math.floor(z/cellSize)*50]
    const tree = plant(fordRand,species,x,z,height,.92,0xcddfb9)
    tree.rank = 0
    bed.push(tree)
    for (let i=0;i<4;i++) {
      const a=i*Math.PI/2+.5
      bed.push(plant(fordRand,i%2?'bush':'shrub',x+.51*Math.cos(a),z+.51*Math.sin(a),.84,.85,0xf1edb4,.03))
    }
  }

  // Низкие заросли по краю террасы не создают новых препятствий.
  for(const [x,z,r] of [[592,980,5],[591,992,4],[595,1006,5],[605,1014,5],
    [617,1016,4],[607,969,7],[622,971,4],[625,981,3],[595,971,4]]) {
    for(let i=0;i<12;i++) {
      const u=x+r*(fordRand()*2-1),v=z+r*(fordRand()*2-1)
      if(heightAt(u,v)<1 || inside(u,v) || nearWall(u,v,1.3))continue
      const cell=cells[Math.floor(u/cellSize)+Math.floor(v/cellSize)*50]
      cell.push(plant(fordRand,i%3?'bush':'shrub',u,v,.7+fordRand()*.92,1.08,0xe3eda7,.13))
    }
  }

  function blocked(x: number, z: number) {
    const nearby = obstacles.get(Math.floor(x/4) + Math.floor(z/4) * 512)
    return nearby?.some(p => (x-p.x)**2 + (z-p.z)**2 < p.r**2) ?? false
  }
  return { cells, landmarks, blocked }
}

// Отдельный проход после старых посадок сохраняет их координаты и коллизии.
// Центры и полуоси рощ заданы в метрах от ратушной площади.
function stormbergGroves(cells: Plant[][], register: (tree: Plant, radius: number) => void) {
  const rand = random(329412)
  // Сохраняем зазоры у прилавков, изгородей и скамей дворов.
  const yards = streets().flatMap((props,i) => {
    const b = buildings[i]
    if (b.placeId !== capital.id) return []
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw)
    return props.map(p => ({
      x: b.x + p.x*c + p.z*s, z: b.z - p.x*s + p.z*c, r: Math.hypot(p.w,p.d)/2,
    }))
  })
  function sow(dx: number, dz: number, tree: boolean, avenue = false) {
    const x = capital.x + dx, z = capital.z + dz
    const town = Math.hypot(dx,dz) < capital.radius
    // Свободный вид на молы и проход от рыбного ряда к сходням.
    if ((dx > 74 && dz < 7) || (dx > 0 && dz >= 0 && dz < 5)) return
    if (!garden(x,z,tree && !avenue ? 2.45 : 1.65) || roadDistance(x,z) < 4.5 ||
        waterAt(x,z) || bridgeAt(x,z) || heightAt(x,z) < .85) return
    if (yards.some(p => (p.x-x)**2 + (p.z-z)**2 < (p.r + (tree ? 1.15 : .65))**2)) return
    const i = Math.floor(x/cellSize), j = Math.floor(z/cellSize)
    for (let u=i-1; u<=i+1; u++) for (let v=j-1; v<=j+1; v++) {
      for (const p of cells[u+50*v]) {
        const gap = p.species === 'bush' || p.species === 'shrub' ? 1.2 :
          tree ? (town ? 4.5 : 3.65) : 1.45
        if ((x-p.x)**2 + (z-p.z)**2 < gap**2) return
      }
    }
    const pine = tree && !avenue && rand() < (town ? .17 : .52)
    const shade = pine ? 0xc3e4da : [0xffe6a1,0xc0e2b2,0xecf5ac,0xffcf99][Math.floor(rand()*4)]
    const p = tree
      ? plant(rand, pine ? 'pine' : rand() < .5 ? 'oak' : 'crown', x,z,
          town ? 4.4 + rand()*2.6 : 5 + rand()*7.8, town ? .92 : 1.17, shade)
      : plant(rand, rand() < .36 ? 'shrub' : 'bush', x,z,.55 + rand()*.73,1.15,shade,.12)
    if (inFortifications(x,z,tree ? 2.45 : 1.65)) return
    if (tree) register(p,p.height*.032)
    cells[i+50*j].push(p)
  }

  for (const side of [-1,1]) {
    for (const z of [-45,-39,-29,-23,-9,13,19,34,46]) sow(side*28,z,true,true)
    for (const z of [-29,-23]) sow(side*45,z,true,true)
    for (const x of [6,12]) {
      sow(side*x,-45,true,true)
      sow(side*x,-37.5,true,true)
      sow(side*x,48,true,true)
    }
    for (const x of [11,17,23]) sow(side*x,-29.5,true,true)
    for (let x=7; x<=63; x+=8) {
      sow(side*x,24,true,true)
      sow(side*x,58,true,true)
    }
  }
  const groves = [
    [79,29,17,21], [107,47,30,17], [67,64,23,26], [120,79,26,22], [83,102,29,18],
    [40,89,29,18], [-48,80,30,18], [-86,51,21,32], [-102,15,21,17],
    [-87,-40,24,29], [-55,-66,23,18], [-13,-76,32,14], [59,-30,15,19],
  ]
  for (const [cx,cz,rx,rz] of groves) {
    for (let k=0; k<rx*rz*.32; k++) {
      const a=rand()*Math.PI*2, r=rand()**.63
      sow(cx+rx*r*Math.cos(a),cz+rz*r*Math.sin(a),rand()<.58)
    }
  }
  // Небольшие группы во дворах и на обочинах поперечных улиц.
  for (let k=0; k<1550; k++) sow(rand()*144-72,rand()*128-60,rand()<.42)
}

// В клетке 16×16 м подлесок не зависит от дальности прорисовки. Мелкие
// пятна высокой травы вплетаются в низкую подстилку вдоль влажных ложбин.
const patchSize = 16, columns = 1600 / patchSize
// Скрываем растительность под лодками, телегами и прочим реквизитом.
let clearings: {x:number;z:number;w:number;d:number}[]|undefined
function propClearings(){
  return streets().flatMap((lot,i)=>{
    const b=buildings[i],c=Math.cos(b.yaw),s=Math.sin(b.yaw)
    return lot.map(p=>{
      const a=b.yaw+p.turn*Math.PI/2,u=Math.abs(Math.cos(a)),v=Math.abs(Math.sin(a))
      return {x:b.x+p.x*c+p.z*s,z:b.z-p.x*s+p.z*c,w:(u*p.w+v*p.d)/2,d:(v*p.w+u*p.d)/2}
    })
  })
}
function meadow(key: number) {
  const rand = random(8219 + key * 859)
  const plants: Plant[] = []
  const left = key % columns * patchSize, top = Math.floor(key / columns) * patchSize
  const town = Math.hypot(left + 8 - capital.x, top + 8 - capital.z) < capital.radius + 78
  const n = town ? 28 : 23
  // Треугольники рельефа имеют шаг 2 м. Одну сетку высот используем
  // для всей клетки вместо четырёх запросов к рельефу на каждую куртину.
  const relief = new Float32Array(81)
  const grid=Array.from({length:81},(_,i)=>toWorld(left+(i%9)*2,top+Math.floor(i/9)*2))
  for(let j=0;j<=8;j++) for(let i=0;i<=8;i++) relief[j*9+i]=heightAt(left+i*2,top+j*2)
  const nearby=(clearings??=propClearings()).filter(p=>Math.abs(p.x-left-8)<p.w+10&&Math.abs(p.z-top-8)<p.d+10)
  function clear(x: number, z: number, margin: number) {
    if (farmClearing(x,z,margin) || fordGrassClearing(x,z,margin)) return false
    if (x < 0 || x >= 1600 || z < 0 || z >= 1024 || roadDistance(x,z) < 2.85 + margin || bridgeAt(x,z)) return false
    const elevation = heightAt(x,z)
    if (elevation <= .04 || elevation > 40) return false
    if (inFortifications(x,z,margin)) return false
    for(const p of nearby)if(Math.abs(x-p.x)<p.w+margin&&Math.abs(z-p.z)<p.d+margin)return false
    const yard = town && Math.hypot(x-capital.x,z-capital.z) < capital.radius + 4
    return yard ? garden(x,z,margin) : !clearing(x,z,margin)
  }
  // Сдвигаем сетку целиком в пределах каждой клетки и разрываем ряды
  // независимым смещением точек. Края заворачиваются в ту же клетку.
  const shift = random(Math.imul(key + 1, 0x9e3779b1))
  const sx = shift(), sz = shift()
  const extra=extraGrass(left,top,n,random(73499+key*859))
  for (let k = 0; k < n*n+extra.length/2; k++) {
    const x = k>=n*n ? extra[2*(k-n*n)] : left + ((sx + k*.754877666 + rand()*.64/n) % 1) * patchSize
    const z = k>=n*n ? extra[2*(k-n*n)+1] : top + ((sz + k*.569840291 + rand()*.64/n) % 1) * patchSize
    if (!clear(x,z,1.02)) continue
    const elevation = heightAt(x,z)
    const burnt = ash(x,z), wet = elevation < 1.18
    const bank = wet && (waterAt(x+2,z) || waterAt(x-2,z) || waterAt(x,z+2) || waterAt(x,z-2))
    if (burnt || wet) {
      if (bank && rand() < .43) plants.push(plant(rand,'reeds',x,z,.56+rand()*.64,.7,0xc3ca84,.17))
      else if (rand()<.085) plants.push(plant(rand,'gravel',x,z,.048+rand()*.13,1.05,0xd1bb93,.17))
      continue
    }
    const road=roadDistance(x,z)
    const verge=road<8
    // У кромки оставляем низкую траву. Запаса хватает на вынос
    // верхушек при сильном ветре, даже если куртина повёрнута к тротуару.
    const trimmed=road<4.4 || (town && z<capital.z+capital.radius+2 &&
      stormbergPaving(x-capital.x,z-capital.z)>-1.54)
    const a=(x-left)*.5,b=(z-top)*.5,i=Math.floor(a),j=Math.floor(b)
    const at=i+j*9, upper=a-i+b-j>1
    const dx=(upper ? relief[at+10]-relief[at+9] : relief[at+1]-relief[at])*.5
    const dz=(upper ? relief[at+10]-relief[at+1] : relief[at+9]-relief[at])*.5
    if(dx*dx+dz*dz>.72)continue

    // Прохладные куртины в ложбинах и золотистые на сухих гребнях.
    // Амплитуда мелкого рисунка меняется независимо от цвета участка.
    const pocket=Math.sin(x*.71+Math.cos(z*.49))*.5+Math.cos(z*.93-x*.36)*.5
    const moisture=.51+.26*Math.sin(x*.175+Math.sin(z*.149))+.18*Math.cos(z*.28-x*.13)
    const lush=Math.min(1,Math.max(0,moisture+.19*pocket+.14*dz))
    const slope=dx*dx+dz*dz
    // На открытом склоне ветер ведёт высокие стебли одной волной.
    // Высота плавно снижается к колеям, воротам и каменным дворам.
    const edge=Math.hypot(x-capital.x,z-capital.z)-capital.radius
    const growth=Math.max(0,Math.min(1,(road-4.5)/5.5,(edge-3)/12,(elevation-1.6)/2,(.66-slope)/.36))
    const field=trimmed || (town && inFortifications(x,z,2)) ? 0 : growth*growth*(3-2*growth)
    const low=(.27+.21*lush+.055*pocket+.14*rand())*(trimmed ? .56 : verge ? .77 : 1)
    const tall=.94+.30*lush+.078*pocket+.12*rand()
    const height=low+(tall-low)*field
    const width=(1.11+rand()*.27)*(trimmed ? .78 : 1)
    // Два канала цвета несут производные высоты, третий — тон листвы.
    // Шейдер использует их и для объёмных стеблей, и для дальних плоскостей.
    const grass=plant(rand,'grass',x,z,height,width,0xffffff,.095)
    const [gx,gz]=upper
      ? slopeAt(grid[at+10],grid[at+9],grid[at+1],-2*dx,-2*dz)
      : slopeAt(grid[at],grid[at+1],grid[at+9],2*dx,2*dz)
    grass.color.setRGB(.5+gx*.5,.5+gz*.5,Math.min(1,Math.max(0,lush+.22*(rand()-.5))))
    plants.push(grass)
    if(rand()>(verge ? .104:.067)*(.64+lush)) continue
    const roll=rand()
    const shade=wooded(x,z)||lush>.63||slope>.12
    const species=roll<.055?'shrub':roll<(shade ? .51:.16)?'fern':roll<.61?'clover'
      : Math.sin(x*.24+z*.32)+.55*pocket>-.1?'flower':'blossom'
    const spread = species === 'shrub' || species === 'fern' ? 1.22 : .64
    const count = spread > 1 ? 1 : 2 + Math.floor(rand()*3)
    const h = species === 'shrub' ? .64 : species === 'clover' ? .19 : species === 'fern' ? .54+.19*field : species==='flower' ? .56+.38*field : .69+.44*field
    for (let k = 0; k < count; k++) {
      const u = x + (rand()-.5)*1.48, v = z + (rand()-.5)*1.06
      if (!clear(u,v,spread) || heightAt(u,v)<1.18) continue
      const tint=species==='fern'?0xd3efa9:species==='clover'?0x9aca67:species==='flower'?0xfff5df:0xf0ebff
      plants.push(plant(rand,species,u,v,h*(.8+rand()*.48),species==='clover'?2.05:1.04,tint,.085))
    }
  }
  return plants
}

export async function buildVegetation(scene: Scene, renderer: WebGLRenderer) {
  const models = await loadPlants(scene, renderer)
  const farGrass = distantMeadow(scene,models.grassMap)
  const atlas=landscape()
  const cells=atlas.cells.filter(c=>c.length).map(forestCell)
  const landmarks=atlas.landmarks.map(worldPlant)
  const blocked=atlas.blocked
  const boxes=Array.from({length:columns*1024/patchSize},(_,key)=>
    patchBounds(key%columns*patchSize,Math.floor(key/columns)*patchSize,patchSize))
  function worldMeadow(key:number) {
    const plants=meadow(key)
    for(const p of plants) {
      const [x,z]=toWorld(p.x,p.z)
      p.x=x;p.z=z
    }
    return plants
  }
  const grassView=grassDetail()
  const trees=treeDetail(), lastEye=new Vector3(Infinity,Infinity,Infinity)
  let patches = new Map<number, Plant[]>()
  const pending: number[] = []
  const forward=new Vector3(),previous=new Vector3()
  let lastBattle=false
  let aspect=0,lastVegetationRange=0,lastGrassRange=0,lastBladeRange=0
  let lastX = Infinity, lastZ = Infinity, lastOverview = false, lastRange = 0, lastDensity = 0, lastHorizon = 0
  function update(ax: number, az: number, time: number, overview = false, detailRange = 1, density = 1, horizon = 380 * detailRange, camera?:PerspectiveCamera, vegetationRange=720, vegetationAA=true, grassRange=720, bladeRange=24, battle=false) {
    const [x,z]=toWorld(ax,az)
    const eye=camera?.position??new Vector3(x,heightAt(ax,az)+1.6,z)
    if(camera)forward.set(0,0,-1).applyQuaternion(camera.quaternion)
    // Деревья и подлесок используют свою дальность. Обзор остальных
    // объектов и высота камеры не увеличивают число ближних клеток.
    const treeRange=vegetationRange+Math.min(248,Math.hypot(eye.x-x,eye.z-z))
    const cellLimit=Math.max(horizon,treeRange)
    const cover = Math.sqrt(density*.5)
    const quality = Math.min(1.32, Math.sqrt(detailRange))
    const crownQuality=Math.min(1.75,Math.sqrt(detailRange))
    // Только трава получает увеличенную дальность отдельных стеблей.
    const undergrowth=62*quality
    const {full,end,radius:grassRadius}=grassRanges(bladeRange,grassRange,quality)
    const radius=Math.max(undergrowth,grassRadius)
    models.animate(x,z,time,undergrowth,vegetationAA,grassRadius,full,end)
    farGrass(ax,az,time,overview,grassRadius,grassRange,density,vegetationAA)
    // Готовим по одной соседней клетке до появления в радиусе показа.
    // При быстром переносе всё необходимое для кадра строится сразу.
    if (!overview && pending.length) {
      const key = pending.pop()!
      patches.set(key,worldMeadow(key))
    }
    if (lastBattle===battle && lastBladeRange===bladeRange && lastGrassRange===grassRange && lastVegetationRange===vegetationRange && lastHorizon === horizon && lastRange === detailRange && lastDensity === density && lastOverview === overview &&
        (overview || (x-lastX)**2 + (z-lastZ)**2 < (battle?.4:grassStep)**2 && lastEye.distanceToSquared(eye)<(battle?.36:25) &&
          (!camera || (aspect===camera.aspect && previous.dot(forward)>.995)))) return
    lastBattle=battle
    previous.copy(forward)
    aspect=camera?.aspect??0
    trees.begin(camera)
    grassView.begin(camera,full,end)
    lastEye.copy(eye)
    lastX = x
    lastZ = z
    lastOverview = overview
    lastRange = detailRange
    lastDensity = density
    lastHorizon = horizon
    lastVegetationRange = vegetationRange
    lastGrassRange = grassRange
    lastBladeRange = bladeRange
    for (const p of landmarks) models.add(p)
    pending.length = 0
    const next = new Map<number, Plant[]>()
    if (!overview) {
      const limit=radius+3, preload=limit+10
      for (let key=0; key<boxes.length; key++) {
        const distance=distanceSquared(boxes[key],x,z)
        if (distance > preload**2) continue
        const cached = patches.get(key)
        if (distance > limit**2) {
          if (cached) next.set(key,cached)
          else pending.push(key)
          continue
        }
        const patch = cached ?? worldMeadow(key)
        next.set(key,patch)
        for (const p of patch) {
          const d2 = (x-p.x)**2 + (z-p.z)**2
          const reach=p.species==='grass'?grassRadius:undergrowth
          if (d2 >= reach**2) continue
          // Прореживаем дальний план по стабильному рангу, без мерцания на ходу.
          const grass = p.species === 'grass'
          const fraction = Math.min(1,cover*(grass ? 1.4 : 1.24)) * (1 - .91*d2/(reach*reach))
          if (p.rank > fraction) continue
          if (p.species === 'gravel') {
            if (d2 < 13**2) models.add(p)
            continue
          }
          if (grass) {
            const level=grassView.select(p.x,p.y,p.z,d2)
            if(level & blades) models.add(p)
            if(level & card) models.distant(p)
          } else if (d2 <= ((4+p.rank*5)*quality)**2) models.add(p)
          else models.distant(p)
        }
      }
    }
    // Сначала ближайшие к границе видимости клетки.
    const distance = (key:number) => distanceSquared(boxes[key],x,z)
    pending.sort((a,b)=>distance(b)-distance(a))
    patches = next
    for (const cell of cells) {
      if (!overview && distanceSquared(cell,x,z)>cellLimit**2) continue
      for (const p of cell.plants) {
        const d2 = overview ? Infinity : (x-p.x)**2 + (z-p.z)**2
        const rock=p.species==='stone'||p.species==='crag'
        if (!overview && d2 > (rock ? horizon : treeRange)**2) continue
        if (battle && !rock && d2<40**2 && shieldsHero(p,x,z,eye)) continue
        if (p.species === 'bush'||p.species === 'shrub') {
          if (d2 < (32*quality)**2) models.add(p)
          else if (!overview) models.distant(p)
        } else if (rock) {
          if (d2 < (95*p.height*quality)**2 || (overview && p.height > 2.2)) models.add(p)
        } else if (overview || !trees.add(p,eye,crownQuality)) models.distant(p)
      }
    }
    trees.flush(crownQuality,models.add,models.distant,models.mid)
    models.flush()
  }
  return { update, blocked, warmMaterials:models.warmMaterials }
}
