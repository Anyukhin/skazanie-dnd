import { CatmullRomCurve3, Color, Vector3, type Group } from 'three'
import { creature, dusk, gold, hand, ivory, sides, type Point } from './astohan-creature-sculpt'
import { addAstohanJoint as pivot } from './astohan-figure-rig'

export { dusk, gold, hand, ivory, pivot, sides, type Point }
export const sun = '#ffd17a', brass = '#895331', night = '#18223f', pearl = '#dde9f6'
export const cyan = '#5dded6', teal = '#146574', cobalt = '#334674', rose = '#b33964'

/** Обводы и декоративные детали духов. У плоского пера киль направлен к зрителю. */
export function spirit(light: string, flying = true, metal = .09) {
  const shape = creature('spirit', light, .71 - metal * .62, metal)
  const { root, loft, limb, oval } = shape
  root.userData.floating = flying
  const body = pivot(root, 'torso')
  // На крутом повороте кольца лофта сгущаются, чтобы усы, щупальца и хвосты
  // не ломались по вершинам заданной ломаной.
  function curve(parent: Group, rings: Parameters<typeof loft>[1], sides = 10, keel = 0, wide: Point = [1,0,0]) {
    const path = new CatmullRomCurve3(rings.map(([x,y,z]) => new Vector3(x,y,z)))
    const smooth: typeof rings = []
    const color = new Color(), next = new Color()
    for (let i=0;i<rings.length-1;i++) {
      const a = rings[i], b = rings[i+1]
      smooth.push(a)
      for (const t of [1/3,2/3]) {
        const { x, y, z } = path.getPoint((i+t)/(rings.length-1))
        const pigment = color.set(a[5]).lerp(next.set(b[5]),t)
        smooth.push([x,y,z,a[3]+(b[3]-a[3])*t,a[4]+(b[4]-a[4])*t,'#'+pigment.getHexString()])
      }
    }
    smooth.push(rings[rings.length-1])
    return loft(parent,smooth,sides,keel,wide)
  }
  function plume(parent: Group, base: Point, arch: Point, end: Point, width: number,
    dark: string, mid: string, light: string, depth = .32, axis: Point = [-1, 0, 0]) {
    const near = arch.map((v, i) => v * .47 + end[i] * .53) as Point
    return loft(parent, [
      [...base, width * .26, width * depth * .58, dark],
      [...arch, width, width * depth, mid],
      [...near, width * .76, width * depth * .71, mid],
      [...end, .001, .001, light],
    ], 8, .26, axis)
  }
  function ring(parent: Group, at: Point, r: number, gauge: number, color: string, horizontal = false) {
    const circles: Parameters<typeof loft>[1] = []
    for (let i = 0; i <= 32; i++) {
      const t = i*Math.PI/16, a = Math.sin(t)*r, b = Math.cos(t)*r
      circles.push([at[0]+a, at[1]+(horizontal ? 0 : b), at[2]+(horizontal ? b : 0), gauge, gauge, color])
    }
    return loft(parent, circles, 7, 0, horizontal ? [0,1,0] : [0,0,1])
  }
  function gem(parent: Group, at: Point, r: number, color = 'eye') {
    const [x,y,z] = at
    loft(parent, [[x,y-r*1.6,z,.003,.003,brass],[x,y,z,r,r*.49,sun],[x,y+r*1.6,z,.003,.003,gold]], 6)
    oval(parent, [x,y,z+r*.39],[r*.6,r*.92,r*.31],color)
  }
  function wings(parent: Group, base: Point, length: number, dark: string, mid: string, light: string) {
    for (const s of sides) {
      const wing = pivot(parent,'wing-'+hand(s),[s*base[0],base[1],base[2]])
      wing.scale.setScalar(length)
      for (let layer = 0; layer < 3; layer++) {
        const k = 1 - layer*.215
        for (let i = 0; i < 10-layer; i++) {
          const t = i/9, x = s*(.33 + .73*t)*k
          const y = (.98*t*t+.36*t-.48)*k + layer*.094
          const z = (-.51 + .19*t)*k + layer*.035
          plume(wing, [0, .13, 0], [x*.61, y*.58+.18, z*.55], [x,y,z], (.123-.039*t)*k,
            dark, [mid,light,mid][layer], layer === 1 ? sun : light, .27, [-.78,s*.62,0])
        }
      }
      loft(wing, [[0,0,0,.08,.063,dark],[s*.31,.31,-.101,.113,.09,mid],
        [s*.61,.48,-.17,.067,.053,light],[s*.85,.68,-.23,.002,.001,sun]],10,.13,[0,1,0])
      limb(wing,[s*.04,.07,.065],[s*.31,.338,-.011],.02,.024,brass,sun)
      gem(wing,[s*.31,.31,-.001],.057)
    }
  }
  return { ...shape, body, curve, plume, ring, gem, wings }
}

export type Spirit = ReturnType<typeof spirit>
