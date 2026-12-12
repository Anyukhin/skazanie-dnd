import { Box3, Group } from 'three'
import { addAstohanJoint, registerAstohanRig } from './astohan-figure-rig'
import { sculpture, weatherSurface } from './astohan-creature-sculpt'

/** Отсчёт высоты от земли, направление взгляда +Z. */
export function animal(slug: string, hip: number, light: string, metallic = .05) {
  const root = new Group()
  root.name = 'astohan-beast:' + slug
  root.userData.astohanBeastSlug = slug
  const body = addAstohanJoint(root, 'torso')
  const finish = (wear = .62) => {
    body.position.y = hip
    for (const piece of body.children) piece.position.y -= hip
    root.position.y = -new Box3().setFromObject(root, true).min.y
    animateAnimal(root, wear)
    return root
  }
  return { body, finish, ...sculpture(light, .71 - metallic * .4, metallic) }
}

export type Animal = ReturnType<typeof animal>

/** Точки опоры в системе туловища. Для падения измеряем нижнюю грань после поворота. */
export function animateAnimal(root: Group, wear: number) {
  registerAstohanRig(root, () => {
    weatherSurface(root, wear)
    const body = root.getObjectByName('rig-torso') as Group
    const base = body.position.clone(), floor = -root.position.y
    const joints: { node: Group; name: string; side: number; n: number; position: Group['position']; angle: Group['rotation'] }[] = []
    root.traverse(node => {
      if (!(node instanceof Group) || node === body || !node.name.startsWith('rig-')) return
      const name = node.name.slice(4), n = Number(name.split('-').at(-1)) || 0
      joints.push({ node, name, side: name.includes('right') ? -1 : 1, n, position: node.position.clone(), angle: node.rotation.clone() })
    })
    const bounds = new Box3(), ground = new Map<string, number>()
    function restOnFloor(key: string) {
      let delta = ground.get(key)
      if (delta === undefined) {
        body.updateWorldMatrix(true, true)
        const m = root.matrixWorld.elements
        delta = floor - (bounds.setFromObject(body, true).min.y - m[13]) / m[5]
        if (key) ground.set(key, delta)
      }
      body.position.y += delta
    }
    return (pose, progress) => {
      const t = Math.min(1, Math.max(0, progress)), ease = t*t*(3 - 2*t)
      const idle = pose === 'idle', walk = pose === 'walk'
      const phase = t * Math.PI * 2, pulse = Math.sin(t * Math.PI)
      const wave = idle || walk ? Math.sin(phase) : 0
      const hit = pose === 'hit' ? pulse : 0, cast = pose === 'cast' ? pulse : 0
      const attack = pose === 'attack' || pose === 'ranged-attack'
      const strike = attack ? pulse * Math.sin((t - .23)*4.8) : 0
      const bite = attack ? pulse * (1 - .9*Math.max(0, Math.min(1, (t-.48)*9))) : 0
      const fallen = pose === 'death' || pose === 'unconscious' ? ease : 0
      const low = pose === 'prone' ? ease : pose === 'surrendered' ? .5*ease : pose === 'spawn' ? .65*(1-ease) : 0
      const flee = pose === 'fled' ? ease : 0
      body.position.copy(base)
      body.position.z += .134*strike - .071*hit
      body.rotation.set(.113*strike - .126*hit + .092*low - .047*cast, .025*wave - .08*strike + .14*hit, 1.53*fallen + .18*hit + .12*flee)
      for (const { node, name, side, n, position, angle } of joints) {
        node.position.copy(position)
        node.rotation.copy(angle)
        const sway = idle || walk ? Math.sin(phase - n*.85) : 0
        if (name.startsWith('leg-')) {
          const row = name.includes('rear') ? -1 : 1
          const stride = walk ? Math.sin(phase + n*2.52) * side * row : 0
          const height = base.y + position.y
          if (name.endsWith('front') || name.endsWith('rear')) node.rotation.x += stride*.21
          else node.rotation.y += stride*.14
          node.rotation.x += (side*row*.29-.64)*fallen
          node.position.z += stride*height*.11
          node.position.y += height*(walk ? .13*Math.max(0, Math.cos(phase+n*2.52)*side*row) : 0)
          node.rotation.z += side*(low*1.04 + fallen*.32)
          if (name.endsWith('left-front')) node.rotation.x -= strike*.53
        } else if (name === 'head') {
          node.rotation.x += .048*wave + .156*hit - .27*bite - .12*cast + .28*low + .22*fallen
          node.rotation.y += .105*wave + .071*strike
        } else if (name === 'jaw') {
          node.rotation.x += .03*wave + .58*bite + .33*cast + .26*fallen
        } else if (name.startsWith('wing-')) {
          node.rotation.z += side*(.094*wave + .35*strike + .24*cast - .18*hit - .44*fallen)
        } else if (name.startsWith('tail')) {
          node.rotation.y += .154*sway + .42*strike - .27*hit + .37*fallen
        } else if (name === 'sting') {
          node.rotation.x += .072*wave + .64*strike - .22*hit + .88*fallen
        } else if (name.startsWith('pincer-')) {
          node.rotation.y += side*(.075*wave - .36*strike + .34*hit)
          node.rotation.x -= .22*bite
        } else if (name.startsWith('finger-')) {
          node.rotation.y += side*(.069*wave + .28*bite - .32*strike)
        } else if (name.startsWith('segment-')) {
          node.rotation.y += .067*sway + .048*strike
        } else if (name.startsWith('trunk-')) {
          node.rotation.x += .16*sway - .47*strike - .21*cast + .19*hit
          node.rotation.z += .115*sway
        } else {
          node.rotation.x += side*(.135*sway - .36*strike + .25*hit)
        }
      }
      if (!idle) restOnFloor(t === 1 ? pose : '')
    }
  })
}