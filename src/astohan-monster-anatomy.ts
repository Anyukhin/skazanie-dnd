import { Group, TorusGeometry, Mesh, MeshStandardMaterial } from 'three'
import { addAstohanJoint as pivot } from './astohan-figure-rig'
import { creature, dusk, gold, hand, ivory, leather, sides, steel, type Point } from './astohan-creature-sculpt'

export { pivot, dusk, gold, hand, ivory, leather, sides, steel, type Point }
export type Anatomy = ReturnType<typeof anatomy>

export function mount(parent: Group, at: Point, scale = 1) {
  const part = new Group()
  part.position.set(...at)
  part.scale.setScalar(scale)
  parent.add(part)
  return part
}

/** Общие элементы скульптуры. Масштаб конечностей задаётся от плечевого и тазобедренного суставов. */
export function anatomy(name: string, light: string) {
  const kit = creature(name, light)
  const { root, oval, loft, limb, rock } = kit
  const brass = new MeshStandardMaterial({ color: '#eab95b', metalness: .48, roughness: .33 })
  function ring(parent: Group, at: Point, r: number, gauge = .012) {
    const part = new Mesh(new TorusGeometry(r, gauge, 6, 18), brass)
    part.position.set(...at)
    parent.add(part)
    return part
  }

  function tuft(parent: Group, from: Point, to: Point, width: number, base: string, tip: string, curl = .04) {
    const [x,y,z] = from
    loft(parent, [[x,y,z,width,width*.74,base],
      [(x+to[0])/2,(y+to[1])/2,(z+to[2])/2+curl,width*.74,width*.42,base],
      [...to,.002,.003,tip]], 8, .18)
  }

  function girdle(body: Group, w: number, d: number, trim: string, cloth: string, length: number) {
    loft(body, [[0,-.077,0,w,d,dusk],[0,-.055,0,w+.006,d+.01,trim],
      [0,-.038,0,w,d,leather],[0,.044,0,w*.96,d,leather],[0,.057,0,w*.96,d,trim]],16)
    for (let n=0;n<12;n++) {
      const t = n*Math.PI/6, x = Math.sin(t), z = Math.cos(t)
      const strip = mount(body,[w*.88*x,-.048,d*.87*z])
      strip.rotation.y = t
      loft(strip, [[0,0,0,w*.29,.029,dusk],[0,-.084,.055,w*.31,.037,cloth],
        [0,-length*(n%2?.62:.87),.086,w*.245,.025,cloth],
        [0,-length*(n%2?.69:1),.093,w*.11,.018,trim]], 8, .1)
      oval(body, [x*w,.005,z*d], [.013,.014,.013], trim)
    }
    rock(body,[0,0,d],[.081,.075,.038],trim)
    rock(body,[0,.005,d+.035],[.041,.039,.018],cloth)
  }

  function pawLeg(s: number, at: Point, width: number, coat: string, ankle: string, foot: string) {
    const leg = pivot(root,hand(s)+'Leg',at)
    const h = at[1]
    const shin = mount(leg,[0,0,0])
    shin.scale.set(width,h,width)
    loft(shin, [[0,.066,0,.13,.14,coat],[s*.036,-.10,.046,.16,.17,coat],
      [s*.094,-.32,.136,.112,.12,coat],[s*.1,-.41,.113,.099,.098,ankle],
      [s*.106,-.56,-.014,.089,.092,coat],[s*.138,-.68,-.102,.071,.072,ankle],
      [s*.163,-.897,.022,.063,.071,foot]],12,0,[1,0,0],[0,-1,0])
    oval(shin,[s*.161,-.892,.071],[.109,.099,.138],foot)
    for(let i=-1;i<=1;i++) {
      const x = s*.163+i*.072
      oval(shin,[x,-.933,.165-Math.abs(i)*.026],[.056,.067,.088],foot)
      tuft(shin,[x,-.924,.215-Math.abs(i)*.026],[x+i*.021,-.984,.31-Math.abs(i)*.026],.032,dusk,ivory,.012)
    }
    return shin
  }

  function arm(body: Group, s: number, at: Point, scale: number, skin: string, armlet: string, fingers: string, closed = false) {
    const arm = pivot(body,hand(s)+'Arm',at)
    arm.scale.setScalar(scale)
    oval(arm,[s*.023,-.042,0],[.142,.166,.146],skin)
    loft(arm, [[0,0,0,.097,.097,skin],[s*.09,-.186,-.014,.119,.132,skin],
      [s*.128,-.33,-.046,.083,.087,skin]],12)
    const fore = pivot(arm,hand(s)+'Forearm',[s*.128,-.32,-.044])
    loft(fore, [[0,.043,-.032,.073,.081,skin],[s*.015,-.052,.038,.115,.118,skin],
      [s*.011,-.132,.115,.104,.113,armlet],[0,-.22,.182,.085,.088,armlet],
      [0,-.242,.201,.088,.09,armlet===skin?skin:gold],[0,-.29,.243,.071,.067,fingers]],12)
    const fist = mount(fore,[0,-.306,.254])
    oval(fist,[0,0,0],[.096,.097,.098],fingers)
    for(let i=-1;i<=1;i++) {
      if(closed) {
        oval(fist,[s*.02,i*.051,.072],[.078,.034,.045],fingers)
      } else {
        const x = i*.063
        loft(fist, [[x*.77,-.017,.041,.039,.047,fingers],[x,-.092,.076,.034,.034,fingers],
          [x*1.12,-.146+.022*Math.abs(i),.113,.025,.024,dusk],
          [x,-.172+.026*Math.abs(i),.165,.002,.002,ivory]],8)
      }
    }
    limb(fist,[-s*.061,.031,.011],[-s*.112,-.023,.095],.043,.031,fingers)
    return { arm,fore,fist }
  }

  return { ...kit, tuft, ring, girdle, pawLeg, arm }
}
