import {
  DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, RedFormat,
  RepeatWrapping, RGFormat, Vector2, Vector3, type Mesh,
} from 'three'
import type { Building } from './buildings'
import {nightLight} from './daylight'
import { furnish } from './interiors-layout'

function texture(data: Uint8Array, size: number, tile = false) {
  const map = new DataTexture(data, size, size, tile ? RGFormat : RedFormat)
  map.magFilter = LinearFilter
  map.minFilter = LinearMipmapLinearFilter
  map.generateMipmaps = true
  if (tile) map.wrapS = map.wrapT = RepeatWrapping
  map.needsUpdate = true
  return map
}

// Одна бесшовная текстура на весь набор. В красном канале волокна дерева,
// в зелёном — зерно штукатурки и сланца. Мип-уровни убирают рябь с высоты.
function surfaceNoise() {
  const size = 256
  const pixels = new Uint8Array(size * size * 2)
  let seed = 12707
  function noise() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296 - .5
  }
  for (let y = 0; y < size; y++) {
    const row = noise()
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 2
      const u = x * Math.PI / 128, v = y * Math.PI / 128
      const fiber = Math.sin(v * 37 + 1.8 * Math.sin(u + 3 * v) + .75 * Math.cos(3 * u - 5 * v))
      pixels[i] = 128 + 42 * fiber + 64 * row + 68 * noise()
      pixels[i+1] = 128 + 138 * noise() + 30 * Math.sin(2*u + Math.sin(5*v)) + 21 * Math.cos(5*u - 3*v)
    }
  }
  return texture(pixels, size, true)
}

// Маска в локальных координатах комнаты. Каждая вещь затрагивает только
// пиксели своего основания с небольшой полутенью, без обхода мебели в кадре.
function floorShadow(b: Building) {
  const size = 96
  const pixels = new Uint8Array(size * size)
  const sx = b.width / size, sz = b.depth / size
  for (const p of furnish(b).props) {
    if (p.y > .05 || p.h < .1) continue
    const a = p.turn * Math.PI / 2, c = Math.cos(a), s = Math.sin(a)
    const w = p.w * .43, d = p.d * .43
    const spread = .22 + Math.min(.25, p.h * .17)
    const dx = Math.abs(c)*w + Math.abs(s)*d + spread
    const dz = Math.abs(s)*w + Math.abs(c)*d + spread
    const minX = Math.max(0, Math.floor((p.x-dx) / sx + size/2))
    const minZ = Math.max(0, Math.floor((p.z-dz) / sz + size/2))
    const maxX = Math.min(size, Math.ceil((p.x+dx) / sx + size/2))
    const maxZ = Math.min(size, Math.ceil((p.z+dz) / sz + size/2))
    const strength = Math.min(148, 72 + p.h*55)
    for (let j = minZ; j < maxZ; j++) {
      const z = (j+.5-size/2)*sz - p.z
      for (let i = minX; i < maxX; i++) {
        const x = (i+.5-size/2)*sx - p.x
        const u = Math.max(0, Math.abs(x*c-z*s)-w)
        const v = Math.max(0, Math.abs(x*s+z*c)-d)
        const t = Math.min(1, Math.sqrt(u*u+v*v) / spread)
        const occlusion = strength * (1 - t*t*(3-2*t))
        const k = j*size + i
        pixels[k] = Math.max(pixels[k], occlusion)
      }
    }
  }
  return texture(pixels, size)
}

const localSpace = 'varying vec3 housePoint, houseNormal;\n'
// Шов тоньше пикселя ослабляем по площади покрытия, в том числе
// при взгляде вдоль доски. Для двери и потолка используется один профиль.
const joint = `
  float boardJoint(float board) {
    float width = max(.0001, fwidth(board));
    float d = abs(fract(board+.5)-.5);
    return (1.-smoothstep(.012-width*.5,.012+width*.5,d)) * min(1.,.024/width);
  }
`

export function finishDoor(door: Mesh) {
  if (!(door.material instanceof MeshStandardMaterial)) return
  const material = door.material.clone()
  material.customProgramCacheKey = () => 'city-door-v1'
  material.onBeforeCompile = shader => {
    shader.vertexShader = localSpace + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nhousePoint = position; houseNormal = normal;')
    shader.fragmentShader = localSpace + joint + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float seam = boardJoint(housePoint.x * 4.);
      if (abs(housePoint.z)<.074 && abs(houseNormal.z)>.99) diffuseColor.rgb *= 1.-.45*seam;
    `)
  }
  door.material = material
}

const finish = `
  #include <color_fragment>
  vec3 p = housePoint;
  vec3 n = abs(houseNormal);
  vec2 edge = halfRoom - abs(p.xz);
  bool floorBoard = p.y < .06 && n.y > .9;
  bool lower = p.y < 3.99;
  vec2 uv = n.y > .55 ? p.xz : vec2(n.x > n.z ? p.z : p.x, p.y);
  vec2 grain = texture2D(houseGrain, uv * vec2(.37,.84) + houseSeed).rg - .5;
  vec3 paint = diffuseColor.rgb;
  float wood = smoothstep(.02,.09,paint.r - paint.b) * (1. - smoothstep(.22,.45,paint.r));
  float finish = mix(grain.g * .26, grain.r * .36, wood);
  diffuseColor.rgb *= (1. + finish) * houseTint;
  float lightLeak = 0.;
  float ceilingJoint = boardJoint(p.z * 2.);
  if (abs(p.y-3.8455)<.0002 && n.y>.99) diffuseColor.rgb *= 1.-.3*ceilingJoint;
  if (floorBoard) {
    float shadow = texture2D(roomShadow, .5 + .5 * p.xz / halfRoom).r;
    // У половиц в наборе три ряда на метр. Фаска теряет контраст вдали,
    // а ткань ковров над досками остаётся без продольного рисунка.
    if (p.y < .004) {
      float plank = (p.z + halfRoom.y) * 3.;
      float edgeDist = abs(fract(plank) - .5);
      float seam = smoothstep(.44,.5,edgeDist) * (1.-smoothstep(.015,.19,fwidth(plank)));
      diffuseColor.rgb *= (.93 + .48*grain.r) * (1.-.26*seam);
    }
    float door = smoothstep(.8,1.3,abs(p.x));
    float side = smoothstep(.26,1.07,edge.x);
    float back = smoothstep(.26,1.07,edge.y);
    if (p.z > 0.) back = mix(1., back, door);
    diffuseColor.rgb *= (1. - shadow) * (.54 + .46 * side) * (.54 + .46 * back);
  } else {
    float clearance = n.x > n.z ? edge.x : edge.y;
    float corner = n.x > n.z ? edge.y : edge.x;
    if (lower) {
      // Углы со стороны комнаты, тень цоколя и карниза снаружи.
      float insideWall = smoothstep(.22,.34,clearance);
      float rim = mix(.7,1.,smoothstep(.26,1.04,corner));
      diffuseColor.rgb *= mix(1.,rim,insideWall);
      diffuseColor.rgb *= .64 + .36*smoothstep(-.12,.72,p.y);
      diffuseColor.rgb *= 1. - .24*smoothstep(3.12,3.8,p.y);
    }
    // Наружные стёкла лежат в отдельном слое за переплётом. Узкая полоса
    // глубины отсекает ставни, штукатурку, вывески и светлые камни.
    float level = lower ? p.y - 2.1 : p.y - 5.72;
    float paneDepth = lower ? .251 : .275;
    if (abs(level)<.815 && abs(clearance+paneDepth)<.011 && max(n.x,n.z)>.9999 && n.y<.01) {
      float amber = smoothstep(.19,.42,paint.r) * smoothstep(.06,.22,paint.g) * smoothstep(.035,.12,paint.r-paint.b);
      float sky = smoothstep(.04,.20,paint.b-paint.r);
      float glass = max(amber,sky);
      float reflection = smoothstep(-.5,.76,level);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.38,.57,.67), glass*reflection*.32);
      lightLeak = glass * (.11 + .16 * (1.-reflection));
    }
  }
`

// У всех частей дома один материал и один вариант программы. Дальние
// силуэты оставляем с исходным материалом, без выборок масок и фактуры.
export function cityMaterials() {
  const grain = surfaceNoise()
  return (b: Building, parts: Mesh[]) => {
    const source = parts[0].material
    if (!(source instanceof MeshStandardMaterial)) return
    const material = source.clone()
    const shadow = floorShadow(b)
    const phase = Math.sin(b.x*1.41 + b.z*3.86)
    const balance = Math.cos(b.x*2.15 - b.z*.73)
    const tint = new Vector3(1 + .105*phase, 1 + .065*balance, 1 - .09*phase + .04*balance)
    const half = new Vector2(b.width/2,b.depth/2)
    material.customProgramCacheKey = () => 'city-surfaces-v2'
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, {
        nightAmount:nightLight,houseGrain:{value:grain}, roomShadow:{value:shadow}, halfRoom:{value:half},
        houseTint:{value:tint}, houseSeed:{value:phase},
      })
      shader.vertexShader = localSpace + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nhousePoint = position; houseNormal = normal;')
      shader.fragmentShader = localSpace + joint + `
        uniform sampler2D houseGrain, roomShadow;
        uniform vec2 halfRoom;
        uniform vec3 houseTint;
        uniform float houseSeed, nightAmount;
      ` + shader.fragmentShader.replace('#include <color_fragment>', finish)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += lightLeak * (diffuseColor.rgb + nightAmount * vec3(5.2,2.1,.48) * (.79+.21*houseSeed));')
    }
    for (const part of parts) part.material = material
  }
}
