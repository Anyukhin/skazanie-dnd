import {
  BufferGeometry, CatmullRomCurve3, Color, Float32BufferAttribute, Mesh, MeshStandardMaterial, Vector3, type Object3D,
} from 'three'
import type { HeroAppearanceV1 } from './types'

type Point = [number, number, number]
type Section = [x: number, y: number, z: number, width: number, depth: number]
const sides = [-1, 1]
const brass = new Color('#dfae5b')
const ivory = new Color('#f4ddba')

/**
 * Гребни, пряди и рога в локальных миллиметрах кости Head. Одно поле вершин
 * на группу деталей, в том числе для золотых колец и теней у корней волос.
 */
class Relief {
  positions: number[] = []
  colors: number[] = []
  indices: number[] = []

  sweep(tone: Color, path: Section[], ridges = 0) {
    const curve = new CatmullRomCurve3(path.map(([x, y, z]) => new Vector3(x, y, z)))
    const steps = (path.length - 1) * 4
    const count = ridges ? 20 : 10
    const start = this.positions.length / 3
    // Параллельный перенос поперечного сечения не даёт пряди перекрутиться на изгибе.
    const across = Math.abs(curve.getTangent(0).x) > .85 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
    const tangent = new Vector3(), normal = new Vector3(), point = new Vector3()
    for (let k = 0; k <= steps; k++) {
      const t = k / steps
      curve.getTangent(t, tangent)
      curve.getPoint(t, point)
      normal.crossVectors(tangent, across).normalize()
      across.crossVectors(normal, tangent).normalize()
      const i = Math.min(Math.floor(k / 4), path.length - 2)
      const lerp = (j: number) => path[i][j] + (path[i+1][j] - path[i][j]) * (k / 4 - i)
      for (let j = 0; j < count; j++) {
        const a = 2 * Math.PI * j / count
        const ridge = ridges ? Math.cos(5*a + t*1.6) * ridges : 0
        const u = lerp(3) * Math.cos(a) * (1 + ridge), v = lerp(4) * Math.sin(a) * (1 + ridge)
        this.positions.push(point.x + across.x*u + normal.x*v, point.y + across.y*u + normal.y*v, point.z + across.z*u + normal.z*v)
        const light = (.64 + .36 * Math.sin(t*Math.PI)) * (1 + ridge * 4.7)
        this.colors.push(tone.r*light, tone.g*light, tone.b*light)
        const p = start + k * count + j, next = j + 1 === count ? p - count + 1 : p + 1
        if (k) this.indices.push(p - count, next - count, p, p, next - count, next)
        if (j > 0 && j < count - 1) {
          if (!k) this.indices.push(start, next, p)
          if (k === steps) this.indices.push(start + k * count, p, next)
        }
      }
    }
  }

  mount(parent: Object3D, name: string) {
    if (!this.positions.length) return
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3))
    geometry.setIndex(this.indices)
    geometry.computeVertexNormals()
    const detail = new Mesh(geometry, new MeshStandardMaterial({ vertexColors: true, roughness: .71 }))
    detail.scale.setScalar(.001)
    detail.name = name
    detail.userData.board3dPickable = false
    detail.castShadow = true
    detail.receiveShadow = true
    parent.add(detail)
  }
}

function braid(relief: Relief, color: Color, from: Point, to: Point, radius: number) {
  const pos = (t: number): Point => [
    from[0] + (to[0]-from[0])*t, from[1] + (to[1]-from[1])*t, from[2] + (to[2]-from[2])*t,
  ]
  for (let j = 0; j < 3; j++) {
    const sections: Section[] = []
    for (let i = 0; i <= 16; i++) {
      const [x,y,z] = pos(i/16)
      const a = i * Math.PI / 4 + j * 2 * Math.PI / 3
      const r = radius * (.72 - i*.016)
      sections.push([x + r * Math.cos(a), y, z + r * .67 * Math.sin(a*2), r, r])
    }
    relief.sweep(color.clone().multiplyScalar(.82 + j*.12), sections)
  }
  relief.sweep(brass, [[...pos(.87),radius,radius], [...pos(.97),radius,radius]])
  relief.sweep(color, [[...to,radius*.76,radius*.76], [...pos(1.11),radius*.91,radius*.91], [...pos(1.22),1,1]], .06)
}

export function sculptHair(head: Object3D, look: HeroAppearanceV1, color: Color) {
  if (look.hair === 'bald') return
  const hair = new Relief()
  const shadow = color.clone().multiplyScalar(.54)
  if (look.hair === 'crest') {
    for (let i = 0; i < 10; i++) {
      const a = i*.275 - .88
      const lock = (d: number, r: number): Section => [0, 114 + d*Math.cos(a), 5 - d*Math.sin(a), r, r*1.4]
      const tip = lock(164-i*3, 1)
      tip[2] -= 40
      hair.sweep(i%2 ? color : shadow, [lock(81,19), lock(119,17), tip], .08)
    }
  } else {
    const short = look.hair === 'short'
    // Свод закрывает кожу в проборах. Линия лба выше висков и затылка.
    hair.sweep(shadow, [[0,38,-46,36,26],[0,75,-32,69,55],[0,113,-18,80,81],
      [0,150,0,85,96],[0,178,5,73,85],[0,206,6,43,51],[0,215,5,4,4]])
    for (let i = -6; i <= 6; i++) {
      const x = i * 10, edge = Math.abs(i)/6
      const lift = short ? 0 : 14 + i%3*3
      const side = look.hair === 'swept' ? 1 : Math.sign(i)
      const fringe = short ? 0 : 14
      hair.sweep(color.clone().multiplyScalar(.86 + .09 * (i%3)), [
        [x*.89,142-edge*15,75-edge*edge*24,3,2],
        [x*.84-side*fringe,165-edge*17,91-edge*edge*25,12,6],
        [x + side*fringe,193+lift-edge*21,74-edge*edge*26,15,10],
        [x*1.17 + side*8,210+lift-edge*edge*41,10,14,12],
        [x*1.09 + side*4,177+lift-edge*23,-65+edge*23,14,10],
        [x*.95,93,-91+edge*edge*31,12,9],
        [x*.67,45+i%3*4,-65+edge*edge*12,1,1],
      ], .07)
    }
    for (const s of sides) {
      hair.sweep(color, [[s*50,181,38,10,13],[s*73,138,33,13,22],[s*71,76,24,2,2]], .07)
      for (let j=0; j<3; j++) {
        hair.sweep(color, [[s*54,134+j*7,60,2,2],[s*72,138+j*14,41,12,13],
          [s*75,133+j*15,-8,12,13],[s*60,101+j*14,-58,11,15],[s*20,55+j*6,-88,1,1]], .08)
      }
      if (look.hair === 'long' || look.hair === 'braid') {
        for (let i=0; i<5; i++) {
          const x = s*(14+i*14), z = -96+i*10
          hair.sweep(i%2 ? color : shadow, [[x*.8,182,z*.53,21,22],[x,127,z,23,21],
            [x*1.09,53,z-7,25,22],[x*1.23,-34,z-28,28,21],[x*1.55,-119+i*10,z-50,2,2]], .065)
        }
        if (look.hair === 'braid') {
          hair.sweep(color, [[s*42,194,44,3,3],[s*67,157,60,14,17],[s*80,98,43,16,20],[s*81,38,78,18,16]], .07)
          braid(hair, color, [s*81,46,74], [s*111,-120,167], 18)
        } else {
          hair.sweep(color, [[s*36,187,57,4,4],[s*58,166,61,17,14],[s*80,89,43,19,18],[s*86,24,74,19,16],[s*105,-75,144,2,2]], .08)
        }
      }
    }
  }
  hair.mount(head, 'hero-hair')
}

export function sculptBeard(head: Object3D, look: HeroAppearanceV1, color: Color) {
  const beard = new Relief()
  for (const s of sides) {
    if (look.beard === 'moustache' || look.beard === 'braided' || look.beard === 'long') {
      beard.sweep(color, [[0,40,107,6,6],[s*17,38,110,10,9],[s*38,25,103,10,9],[s*59,19,104,6,6],[s*71,31,104,1,1]], .06)
    }
    if (look.beard === 'braided') braid(beard, color, [s*32,12,86], [s*43,-112,175], 23)
  }
  if (look.beard === 'long') {
    for (let i = -4; i <= 4; i++) {
      const x = i*13, edge = Math.abs(i)
      beard.sweep(color.clone().multiplyScalar(.91 + .1*(i%3)), [
        [x,11+edge*5,97-edge*9,10,9],[x*1.05,-22,134-edge*7,18,19],
        [x*.92,-71+edge*4,193-edge*7,15,17],[x*.71,-130+edge*7,219-edge*9,13,15],
        [x*.38,-191+edge*14,240-edge*11,1,1],
      ], .072)
    }
  }
  if (look.beard === 'braided') braid(beard, color, [0,-9,109], [0,-160,208], 26)
  beard.mount(head, 'hero-beard')
}

export type Ancestry = 'dwarf' | 'gnome' | 'halfling' | 'elf' | 'half-elf' | 'tiefling' | 'half-orc' | 'dragonborn' | 'human'

export function sculptFeatures(head: Object3D, ancestry: Ancestry, skin: Color, look: HeroAppearanceV1) {
  const features = new Relief()
  const shade = skin.clone().multiplyScalar(.55)
  const horn = new Color('#51353b')
  // Между отдельными сетками головы и ворота у открытой модели нет шеи.
  features.sweep(skin.clone().multiplyScalar(.81), [[0,-102,-18,54,45],[0,-31,-11,48,44],[0,37,0,52,55]])
  for (const s of sides) {
    if (ancestry === 'half-orc') {
      features.sweep(ivory, [[s*21,16,96,7,8],[s*24,27,112,6,6],[s*27,51,117,.5,.5]])
    }
    if (ancestry === 'tiefling') {
      features.sweep(horn, [[s*49,149,49,26,27],[s*74,197,18,28,26],[s*85,226,-45,22,22],
        [s*78,264,-85,15,14],[s*57,303,-64,8,7],[s*56,327,-23,1,1]], .055)
      features.sweep(brass, [[s*84,223,-39,24,23],[s*85,229,-49,23,23]])
    }
    if (ancestry === 'dragonborn') {
      features.sweep(horn, [[s*49,134,29,25,25],[s*91,189,-38,26,25],[s*104,190,-112,14,15],[s*129,229,-173,1,1]], .065)
      for (let i=0; i<3; i++) {
        features.sweep(i===0 ? shade : skin, [[s*48,86-i*28,26,28,24],[s*86,95-i*30,-32,23,20],[s*(123-i*9),103-i*39,-102,1,1]], .045)
      }
      features.sweep(shade, [[s*9,120,99,13,13],[s*53,129,86,20,22],[s*87,161,39,2,2]], .06)
      const snout = look.face === 'angular' ? 215 : look.face === 'round' ? 175 : 195
      features.sweep(shade, [[s*20,68,snout-28,13,10],[s*23,80,snout-16,13,10],[s*22,77,snout-6,9,7]])
      features.sweep(horn, [[s*22,81,snout-10,6,6],[s*22,81,snout-4,5,3]])
      for (let i=0; i<3; i++) {
        features.sweep(ivory, [[s*(40+i*3),43,160-i*17,6,6],[s*(39+i*3),16+i*6,164-i*17,1,1]])
        features.sweep(skin, [[s*32,125+i*22,71-i*3,15,12],[s*47,153+i*22,52-i*2,22,18],[s*55,186+i*22,13,2,2]], .04)
      }
    }
  }
  if (ancestry === 'dragonborn') {
    const width = { broad: 62, oval: 52, angular: 44, round: 57 }[look.face]
    const length = look.face === 'angular' ? 215 : look.face === 'round' ? 175 : 195
    features.sweep(shade, [[0,22,49,64,43],[0,15,123,width,34],[0,22,length-18,38,19],[0,29,length-6,24,11]])
    features.sweep(horn, [[0,34,88,width,9],[0,38,length-5,33,5]])
    features.sweep(skin, [[0,65,56,61,44],[0,59,114,width,33],[0,65,length-18,42,25],[0,59,length,31,20]])
    for (let i=0; i<4; i++) features.sweep(shade, [[0,93+i*27,85,19,16],[0,117+i*27,104-i*7,20,14],[0,158+i*29,67-i*14,1,1]])
  }
  features.mount(head, 'hero-features')
}
