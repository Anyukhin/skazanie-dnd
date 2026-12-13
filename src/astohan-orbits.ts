import { BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshStandardMaterial, type Group } from 'three'
import type { Point } from './astohan-creature-sculpt'

// Профиль глазной щели и зрачка в долях полуширины глаза. У копытных зрачок
// вытянут вдоль горизонта, у крупных кошек он круглый даже при ярком свете.
type Orbit = [height: number, corner: number, upper: number, tilt: number, yaw: number,
  iris: number, pupilX: number, pupilY: number, lid: string]
const shapes = {
  cat:      [.48, .44, .75, .19, .32, .52, .23, .25, '#955728'],
  hound:    [.48, .55, .91, .21, .46, .52, .31, .33, '#50352b'],
  fox:      [.51, .47, .98, .28, .39, .50, .10, .41, '#643225'],
  bear:     [.61, .22, .74, .03, .61, .54, .38, .39, '#6d4532'],
  boar:     [.46, .42, .69, .13, .78, .43, .28, .23, '#845045'],
  ungulate: [.61, .21, .83,-.06, .82, .64, .54, .16, '#6e4a36'],
  bull:     [.54, .36, .86, .12, .55, .57, .44, .17, '#493132'],
  elephant: [.56, .26, .66,-.16, .63, .48, .34, .33, '#92573e'],
  rodent:   [.89, .04, .99, .08, .68, .84, .70, .69, '#593e3c'],
  owl:      [.9, .06, .84, .07, .13, .86, .59, .59, '#8b6341'],
  raptor:   [.70, .18, .67, .27, .47, .65, .35, .39, '#754639'],
  croc:     [.65, .13, .85, .06, .59, .71, .12, .52, '#59673e'],
  lizard:   [.68, .25, .93, .12, .55, .70, .32, .44, '#723f34'],
  snake:    [.82, .09, .94, .09, .62, .80, .11, .65, '#365755'],
  drake:    [.48, .55, .77, .31, .47, .51, .087,.39, '#3c3a49'],
  infernal: [.51, .42, .64, .36, .24, .58, .094,.34, '#67273a'],
  watcher:  [.89, .06, .99, .01, .12, .84, .35, .54, '#67466a'],
  ocellus:  [.92, .01, .99, .03, .31, .92, .77, .78, '#26304a'],
  human:    [.43, .47, .95, .06, .19, .45, .22, .22, '#915440'],
  fey:      [.54, .54, .92, .22, .23, .54, .22, .32, '#54324c'],
  drowned:  [.67, .19, .92,-.22, .18, .38, .10, .09, '#526573'],
  hungry:   [.56, .32, .66, .16, .31, .38, .14, .17, '#623441'],
  hollow:   [.66, .23, .69, .18, .27, .29, .05, .07, '#3a2932'],
  wraith:   [.37, .52, .72, .29, .19, .58, .03, .17, '#28313b'],
} satisfies Record<string, Orbit>
export type EyeShape = keyof typeof shapes

/** Радужка лежит на выпуклой роговице. Ободок, внутренний уголок и обе
 * складки века продолжают её сетку, поэтому на повороте ничего не отрывается.
 * Для резных фигур сохраняем материал головы и укладываем глаз в ту же сетку. */
export function sculptEye(parent: Group, at: Point, width: number, kind: EyeShape, pigment: string,
  skin?: MeshStandardMaterial) {
  const [height, taper, hood, slant, yaw, radius, px, py, lid] = shapes[kind]
  const sign = Math.sign(at[0])
  const iris = new Color(pigment), fold = new Color(lid)
  const black = new Color('#0c0b15'), socket = new Color('#211725')
  const film = new Color(kind === 'human' || kind === 'fey' ? '#e5c4a0' : kind === 'drowned' ? '#91b8cb' : '#362634')
  const points: number[] = [], colors: number[] = [], indices: number[] = []
  function point(x: number, y: number, z: number, color: Color, brightness = 1) {
    points.push(x,y,z)
    colors.push(color.r * brightness, color.g * brightness, color.b * brightness)
  }
  const steps = 20
  point(0,0,.76,black)
  for (let i=0; i<steps; i++) {
    const t = i*Math.PI*2/steps, u = Math.cos(t), v = Math.sin(t)
    const open = height*(1-taper*u*u)*(v>0 ? hood : 1)
    const irisX = Math.min(.95,radius), irisY = Math.min(open*.95,radius)
    const pupilY = Math.min(py,irisY*.82)
    const shade = (.89-v*.36) * (1+.19*Math.sin(i*8.15))
    const depth = (x: number,y: number) => .76-.29*x*x-.38*y*y
    function cornea(x: number,y: number,color: Color, intensity = 1) {
      point(x,y,depth(x,y),color,intensity)
    }
    cornea(px*u,pupilY*v,black)
    cornea((px+.045)*u,(pupilY+.025)*v,iris,shade*1.46)
    cornea(irisX*u,irisY*v,iris,shade*.82)
    cornea((irisX+.033)*u,(irisY+.011)*v,black)
    cornea(u,open*v,film,.78-.33*v)
    const inner = Math.max(0,-sign*u), rim = .12+.13*Math.abs(v)
    const z = depth(u,open*v)
    point(1.05*u,(open+.058)*v,z+.035,socket)
    point(1.14*u,(open+rim)*v,z+(kind==='hollow'?-.045:v>0?.114:.042),fold,.9-.24*v)
    point(1.29*u,(open+rim+.16)*v,z-.14,fold,.71+inner*.31)
    point(1.41*u,(open+rim+.28)*v,-.56,socket)
    const first = 1+i*9, next = 1+(i+1)%steps*9
    indices.push(0,first,next)
    for (let j=0; j<8; j++) indices.push(first+j,first+j+1,next+j, next+j,first+j+1,next+j+1)
  }
  // Небольшой блик смещён к верхнему веку и не закрывает зрачок.
  const gleam = new Color('#fff5d5'), center = points.length/3
  const glintX = -.19, glintY = Math.min(.22,height*hood*.52)
  for (let i=-1; i<8; i++) {
    const t = i*Math.PI/4, x = glintX+(i<0?0:Math.cos(t)*.099), y = glintY+(i<0?0:Math.sin(t)*.081)
    point(x,y,.779-.29*x*x-.38*y*y,gleam,i<0?1.85:.99)
    if(i>=0) indices.push(center,center+1+i,center+1+(i+1)%8)
  }
  const g = new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(points,3))
  g.setAttribute('color',new Float32BufferAttribute(colors,3))
  // Неподвижная UV-точка не даёт зерну кожи пересечь зрачок после склейки.
  g.setAttribute('uv',new Float32BufferAttribute(new Float32Array(points.length/3*2),2))
  g.setIndex(indices)
  g.computeVertexNormals()
  const material = new MeshStandardMaterial({ vertexColors:true,
    roughness:skin?.roughness ?? (kind==='hungry'||kind==='hollow'?.48:.31), metalness:skin?.metalness ?? 0,
    emissive:skin ? '#000000' : '#0a0b0f' })
  if(skin) material.side=skin.side
  const eye = new Mesh(g,material)
  eye.name = 'eye-glint'
  eye.userData.board3dPickable = false
  eye.position.set(...at)
  eye.rotation.set(0,sign*yaw,sign*slant,'YXZ')
  eye.scale.setScalar(width)
  parent.add(eye)
  return eye
}
