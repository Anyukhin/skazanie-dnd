import {
  AnimationClip,
  AnimationMixer,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  QuaternionKeyframeTrack,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three'

export type GhostMaidInput = { id: string; color?: string }
export type GhostMaidRig = {
  motion: Group
  parts: Map<string, Object3D>
  rest: Map<Object3D, { position: Vector3; rotation: { x: number; y: number; z: number } }>
}

function register(rig: GhostMaidRig, key: string, object: Object3D): Object3D {
  object.name = `rig-${key}`
  rig.parts.set(key, object)
  rig.rest.set(object, { position: object.position.clone(), rotation: { x: object.rotation.x, y: object.rotation.y, z: object.rotation.z } })
  return object
}

function part(rig: GhostMaidRig, key: string, position: [number, number, number]): Group {
  const object = new Group()
  object.position.set(...position)
  register(rig, key, object)
  rig.motion.add(object)
  return object
}

function material(color: string, opacity: number, emissive: string, roughness = .45): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color, emissive, emissiveIntensity: .42, roughness, metalness: .02,
    transparent: opacity < 1, opacity, depthWrite: opacity > .7, side: DoubleSide,
  })
}

function mesh(parent: Object3D, geometry: BufferGeometry, surface: MeshStandardMaterial, name: string, position: [number, number, number] = [0, 0, 0]) {
  const object = new Mesh(geometry, surface)
  object.name = name
  object.position.set(...position)
  object.castShadow = true
  object.receiveShadow = true
  parent.add(object)
  return object
}

function lathe(parent: Object3D, name: string, points: Array<[number, number]>, surface: MeshStandardMaterial, segments = 48) {
  return mesh(parent, new LatheGeometry(points.map(([radius, y]) => new Vector2(radius, y)), segments), surface, name)
}

function curve(parent: Object3D, name: string, points: Array<[number, number, number]>, radius: number, surface: MeshStandardMaterial) {
  const path = new CatmullRomCurve3(points.map(([x, y, z]) => new Vector3(x, y, z)))
  return mesh(parent, new TubeGeometry(path, Math.max(8, points.length * 4), radius, 8, false), surface, name)
}

function base(root: Group, accent: MeshStandardMaterial) {
  mesh(root, new CylinderGeometry(.29, .34, .05, 32), material('#465e63', .95, '#203e43', .58), 'miniature-base', [0, .025, 0])
  mesh(root, new CylinderGeometry(.205, .205, .008, 32), accent, 'miniature-base-inlay', [0, .055, 0])
  const rim = mesh(root, new TorusGeometry(.28, .012, 10, 48), material('#b49b73', .95, '#3b3228', .5), 'miniature-base-rim', [0, .058, 0])
  rim.rotation.x = -Math.PI / 2
}

export function buildGhostMaidModel(input: GhostMaidInput): { root: Group; rig: GhostMaidRig } {
  const root = new Group()
  root.name = 'procedural-ghost-maid-' + input.id
  const motion = new Group()
  motion.name = 'actor-motion'
  root.add(motion)
  const rig: GhostMaidRig = { motion, parts: new Map(), rest: new Map() }
  const dress = material('#265562', .85, '#278797', .57)
  const linen = material('#b4cfc8', .94, '#578182', .58)
  const face = material('#93b2b3', .91, '#65bbbc', .52)
  const dark = material('#254c57', .92, '#2e8994', .42)
  const eye = material('#163a4a', .95, '#69e2e6', .2)
  const accent = material(input.color || '#75d8e1', .95, '#2e8994', .5)
  base(root, accent)

  const torso = part(rig, 'torso', [0, .7, 0])
  const head = part(rig, 'head', [0, 1.28, 0])
  const leftArm = part(rig, 'leftArm', [-.2, .92, 0])
  const rightArm = part(rig, 'rightArm', [.2, .92, 0])
  const skirt = dress.clone()
  skirt.vertexColors = true
  const hem = (a:number,v:number,offset=0): [number,number,number,number] => {
    const r=.175+.159*v+.017*Math.sin(10*a)*v+offset
    return [r*Math.sin(a),.2-.737*v+.04*Math.sin(7*a)*v**4,-r*Math.cos(a),1-v**4]
  }
  mesh(torso,clothSheet(64,12,(u,v)=>hem(u*Math.PI*2,v)),skirt,'ghost-maid-skirt')
  lathe(torso, 'ghost-maid-bodice', [[.13, .15], [.17, .2], [.19, .28], [.18, .39], [.14, .48]], dress, 32)
  mesh(torso,clothSheet(32,12,(u,v)=>hem((u-.5)*1.71,v*.73+.008*Math.cos(u*69)*v,.012)),linen,'ghost-maid-apron')
  mesh(torso,clothSheet(32,3,(u,v)=>hem((u-.5)*1.71,.66+v*.025,.016)),dark,'ghost-maid-apron-braid')
  mesh(torso, new TorusGeometry(.186, .018, 8, 24), dark, 'ghost-maid-waist-tie', [0, .18, 0]).rotation.x = Math.PI/2

  // Лицо держит анатомический порядок: надбровья, глаза, переносица, нос,
  // губы и подбородок. Все детали остаются частью головы и не отрываются.
  mesh(head, new SphereGeometry(.17, 24, 16), face, 'ghost-maid-face', [0, 0, 0])
  mesh(head, new SphereGeometry(.045, 12, 8), linen, 'ghost-maid-eye-white-left', [-.058, .015, -.152])
  mesh(head, new SphereGeometry(.045, 12, 8), linen, 'ghost-maid-eye-white-right', [.058, .015, -.152])
  mesh(head, new SphereGeometry(.018, 12, 8), eye, 'ghost-maid-eye-left', [-.058, .015, -.188])
  mesh(head, new SphereGeometry(.018, 12, 8), eye, 'ghost-maid-eye-right', [.058, .015, -.188])
  curve(head, 'ghost-maid-brow-left', [[-.105, .07, -.145], [-.06, .085, -.17], [-.02, .07, -.155]], .012, dark)
  curve(head, 'ghost-maid-brow-right', [[.02, .07, -.155], [.06, .085, -.17], [.105, .07, -.145]], .012, dark)
  mesh(head, new SphereGeometry(.025, 12, 8), face, 'ghost-maid-nose', [0, -.005, -.18])
  curve(head, 'ghost-maid-nose-bridge', [[0, .045, -.16], [0, .01, -.19], [0, -.025, -.18]], .013, face)
  curve(head, 'ghost-maid-lips', [[-.045, -.065, -.16], [0, -.078, -.178], [.045, -.065, -.16]], .009, dark)
  mesh(head, new SphereGeometry(.046, 12, 8), face, 'ghost-maid-chin', [0, -.115, -.13],)

  // Мягкий чепец, без острия. Вуаль обрамляет лицо и переходит в плечи.
  lathe(head, 'ghost-maid-cap', [[.03, .1], [.1, .105], [.17, .13], [.2, .17], [.18, .22], [.12, .25], [0, .262]], linen, 32)
  mesh(head, new TorusGeometry(.18, .016, 8, 24), dark, 'ghost-maid-cap-rim', [0, .123, 0]).rotation.x = Math.PI/2
  curve(head, 'ghost-maid-veil-left', [[-.16, .1, -.02], [-.2, -.03, -.12], [-.14, -.16, -.08]], .012, linen)
  curve(head, 'ghost-maid-veil-right', [[.16, .1, -.02], [.2, -.03, -.12], [.14, -.16, -.08]], .012, linen)

  // Руки держат невидимую чашу перед передником.
  const sleeve = (arm: Group, side: number) => {
    mesh(arm,new SphereGeometry(.088,12,8),dress,'ghost-maid-shoulder',[0,.119,0])
    curve(arm,'ghost-maid-sleeve-'+side,[[0,.121,0],[side*.044,-.054,-.082],[0,-.071,-.201],[-side*.089,-.025,-.278]],.057,dress)
    curve(arm,'ghost-maid-cuff-'+side,[[-side*.052,-.04,-.247],[-side*.089,-.025,-.278]],.066,linen)
    mesh(arm,new SphereGeometry(.049,16,10),face,'ghost-maid-hand-'+side,[-side*.125,-.019,-.308])
  }
  sleeve(leftArm, -1); sleeve(rightArm, 1)
  const mist=material('#74c7c8',.52,'#67f4dc')
  mist.vertexColors=true
  for (let index = 0; index < 6; index += 1) {
    mesh(torso,clothSheet(4,10,(u,v)=>{
      const a = Math.PI*2*index/6 + v*.86+(u-.5)*.24*(1-v)
      const [x,y,z]=hem(a,.63+.44*v,.008+.035*v)
      return [x,y,z,Math.sin(v*Math.PI)]
    }),mist,'ghost-maid-dissolve-'+index)
  }
  return { root, rig }
}

function boneByName(root: Object3D, ...names: string[]): Object3D | null {
  for (const name of names) {
    const found = root.getObjectByName(name)
    if (found) return found
  }
  return null
}

function ghostOverlayMaterial(color: string, opacity: number, emissive = '#7bb9be') {
  return new MeshStandardMaterial({
    color, emissive, emissiveIntensity: .18, roughness: .62,
    transparent: opacity < 1, opacity, depthWrite: opacity >= .9,
    side: DoubleSide,
  })
}

/** Полотнище с моделированными складками. Альфа вершин растворяет край подола. */
function clothSheet(columns: number, rows: number, point: (u: number, v: number) => [number, number, number, number]) {
  const xyz: number[] = [], rgba: number[] = [], indices: number[] = []
  for (let row = 0; row <= rows; row++) for (let col = 0; col <= columns; col++) {
    const [x, y, z, alpha] = point(col / columns, row / rows)
    xyz.push(x, y, z); rgba.push(1, 1, 1, alpha)
    if (row < rows && col < columns) {
      const a = row * (columns + 1) + col, b = a + columns + 1
      indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(xyz, 3))
  geo.setAttribute('color', new Float32BufferAttribute(rgba, 4))
  geo.setIndex(indices); geo.computeVertexNormals()
  return geo
}

/** Одежда строится в исходной позе Quaternius и привязывается к живому скелету. */
export function addGhostMaidGlbOverlays(root: Group): void {
  const head = boneByName(root, 'Head'), torso = boneByName(root, 'spine_02'), hips = boneByName(root, 'pelvis')
  if (!head || !torso || !hips) return
  // У каждого экземпляра свой parse GLB. Меняем каждый локальный материал
  // один раз и сохраняем рисунок исходной фактуры, в том числе брови и губы.
  const recolored = new Set<MeshStandardMaterial>()
  root.traverse(node => {
    const piece = node as Mesh
    if (!piece.isMesh) return
    if (piece.name === 'Feet' || piece.name === 'Legs') piece.visible = false
    piece.castShadow = false
    for (const surface of Array.isArray(piece.material) ? piece.material : [piece.material]) {
      if (!(surface instanceof MeshStandardMaterial) || recolored.has(surface)) continue
      recolored.add(surface)
      surface.transparent = true; surface.opacity = surface.name.includes('Peasant') ? .78 : .96
      surface.depthWrite = true; surface.emissive.set(surface.name.includes('Eyes') ? '#97fff6' : '#459fa7')
      surface.emissiveIntensity = surface.name.includes('Superhero') ? .31 : surface.name.includes('Eyes') ? 1.65 : .11
      surface.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
          #include <color_fragment>
          float tone = pow(clamp(dot(diffuseColor.rgb, vec3(.2126, .7152, .0722)), 0.0, 1.0), .74);
          diffuseColor.rgb = mix(vec3(.022,.049,.063), vec3(.63,.80,.79), tone);
        `)
      }
    }
  })
  const linen = ghostOverlayMaterial('#accfc8', .94, '#4dbaba')
  const gown = ghostOverlayMaterial('#225665', .86, '#278797')
  linen.vertexColors = true; gown.vertexColors = true
  const bodice = ghostOverlayMaterial('#225665',.94,'#267986')
  bodice.vertexColors = true
  const trim = ghostOverlayMaterial('#286574', .95, '#367e8e')
  const mist = ghostOverlayMaterial('#6ecbcd', .59, '#4ef9ed')
  mist.vertexColors = true
  mist.emissiveIntensity = .74
  mist.forceSinglePass = true
  function sew(bone: Object3D, name: string, geometry: BufferGeometry, fabric: MeshStandardMaterial) {
    const patch = new Mesh(geometry, fabric)
    patch.name = name; patch.receiveShadow = true
    root.add(patch); bone.attach(patch)
  }
  // Перед чепца проходит над бровями. Сзади ткань закрывает собранные волосы.
  const cap = clothSheet(48, 12, (u,v) => {
    const a = u * Math.PI * 2, front = Math.cos(a)
    const r = Math.cos(v * Math.PI / 2) * (1 + .06 * Math.sin(v * Math.PI))
    const gather = 1 + .084 * Math.cos(14 * a) * (1 - v)
    const brim = 1.655 + .060 * front
    return [.134 * Math.sin(a) * r * gather, brim + (1.84 - brim) * Math.sin(v * Math.PI / 2),
      -.027 + .152 * front * r * gather - .053*v, 1]
  })
  sew(head, 'ghost-maid-glb-cap', cap, linen)
  const brimPoints = Array.from({ length: 33 }, (_,i) => {
    const a = i * Math.PI / 16
    return new Vector3(.135 * Math.sin(a), 1.655 + .060 * Math.cos(a), -.027 + .153 * Math.cos(a))
  })
  sew(head, 'ghost-maid-glb-cap-seam', new TubeGeometry(new CatmullRomCurve3(brimPoints), 48, .0045, 6, false), trim)
  const edging = clothSheet(64, 3, (u,v) => {
    const a = u * Math.PI * 2, front = Math.cos(a)
    const ripple = .012 * (1 - v) * Math.sin(20 * a)
    return [(.137 + ripple) * Math.sin(a), 1.66 + .060 * front - v * (.025 + .008 * Math.sin(20*a)),
      -.027 + (.155 + ripple) * front, .96]
  })
  sew(head, 'ghost-maid-coif-edge', edging, linen)
  sew(torso,'ghost-maid-bodice',clothSheet(36,12,(u,v)=>{
    const a=2*Math.PI*u, r=.124+.041*Math.sin(Math.PI*v)
    return [r*Math.sin(a),1.457-v*.389,-.004+(r-.012)*Math.cos(a),1]
  }),bodice)
  sew(torso,'ghost-maid-ruff',clothSheet(64,5,(u,v)=>{
    const a=2*Math.PI*u, r=.077+.114*v+.005*Math.cos(a*15)
    return [r*Math.sin(a),1.503-v*(.087+.007*Math.sin(a*15)),r*Math.cos(a)-.018,1]
  }),linen)
  for (const side of [-1, 1]) {
    sew(head, 'ghost-maid-coif-tie', clothSheet(4, 8, (u,v) =>
      [side * (.118 - .055*v*v + (u-.5)*.019), 1.669 - .142*v,
        .004 + .078*v + .008*Math.sin(v*Math.PI), 1]), linen)
    const upper=root.getObjectByName(side<0?'upperarm_r':'upperarm_l')
    const forearm=root.getObjectByName(side<0?'lowerarm_r':'lowerarm_l')
    if (upper && forearm) {
      sew(upper,'ghost-maid-sleeve',clothSheet(36,9,(u,v)=>{
        const a=u*Math.PI*2, r=.063+.029*Math.sin(v*Math.PI)+.005*Math.sin(a*9)
        return [side*(.138+.169*v),1.426+r*Math.cos(a),-.051+r*Math.sin(a),.97]
      }),bodice)
      sew(forearm,'ghost-maid-wristband',clothSheet(24,5,(u,v)=>{
        const a=u*Math.PI*2, r=.066-.009*v
        return [side*(.481+.138*v),1.421+r*Math.cos(a),-.051+r*Math.sin(a),1]
      }),bodice)
      for (const [bone,start] of [[upper,.273],[forearm,.545]] as const) {
        sew(bone,'ghost-maid-lace-cuff',clothSheet(40,5,(u,v)=>{
          const a=Math.PI*2*u,r=.074+.007*Math.cos(a*10)+.01*v
          return [side*(start+.064*v+.005*v*Math.sin(a*10)),1.424+r*Math.sin(a),-.051+r*Math.cos(a),.99]
        }),linen)
      }
    }
    sew(torso,'ghost-maid-bib-tape',clothSheet(5,12,(u,v)=>{
      const a=v*Math.PI
      return [side*(.074+.042*v+.024*(u-.5)),1.302+.164*Math.sin(a*.64),.149-.14*v*v,1]
    }),linen)
  }

  const skirtPoint = (a: number, v: number): [number, number, number] => {
    const fold = (.004 + .027 * v) * Math.cos(10 * a + .55 * v)
    const flare = Math.sin(v * Math.PI / 2) * .045 + .135 * v
    return [( .145 + flare + fold) * Math.sin(a), 1.08 - .94 * v + .071 * v**4 * Math.sin(7 * a),
      -.022 + (.126 + flare + fold) * Math.cos(a) - .077*v*v]
  }
  sew(hips, 'ghost-maid-glb-skirt', clothSheet(64, 14, (u,v) => [...skirtPoint(u * Math.PI * 2,v), 1 - .98 * v**4]), gown)
  // Полупрозрачные ленты выходят из тех же складок, что и подол.
  for(let i=0;i<8;i++){
    sew(hips,'ghost-maid-wisp',clothSheet(5,18,(u,v)=>{
      const a = i*Math.PI/4+.86*v+.22*Math.sin(v*6+i)
      const r = .232+v*.148+.056*Math.sin(i+v*5)
      const width=(u-.5)*(.105-.102*v)
      return [Math.sin(a)*r+width*Math.cos(a),.569-.497*v+.069*Math.sin(i+6*v)+width,
        Math.cos(a)*r-.08-width*Math.sin(a),Math.sin(v*Math.PI)*(.6+.4*Math.sin(u*Math.PI))]
    }),mist)
  }
  // Передник повторяет складки юбки с небольшим зазором и не проваливается в неё.
  sew(hips, 'ghost-maid-glb-apron', clothSheet(24, 11, (u,t) => {
    const a = (u - .5) * 1.78, v = t * (.742 - .055 * Math.abs(2*u-1)**3 + .008*Math.cos(88*u))
    const [x,y,z] = skirtPoint(a,v)
    return [x + .016 * Math.sin(a), y + .005, z + .021 * Math.cos(a), 1 - .18*t**5]
  }), linen)
  const braid = ghostOverlayMaterial('#215263', .96)
  braid.vertexColors = true
  for(const stripe of [.654,.691]) {
    sew(hips,'ghost-maid-apron-braid',clothSheet(52,3,(u,t)=>{
      const a=(u-.5)*1.78,v=stripe+.013*t-.055*Math.abs(2*u-1)**3 + .007*Math.sin(u*69)
      const [x,y,z]=skirtPoint(a,v)
      return [x+.023*Math.sin(a),y+.005,z+.033*Math.cos(a),1]
    }),braid)
  }
  sew(torso, 'ghost-maid-glb-apron-bib', clothSheet(12, 8, (u,v) => {
    const x = (u-.5) * (.18 + .011*v)
    return [x, 1.383 - .299*v, .16 + .025*Math.sin(Math.PI*v) - .021*v - .026 * (2*u-1)**2, 1]
  }), linen)
  const sash = clothSheet(40, 2, (u,v) => {
    const a = u * 2 * Math.PI
    return [.162 * Math.sin(a), 1.098 - v * .048, -.01 + .153 * Math.cos(a), 1]
  })
  sew(hips, 'ghost-maid-glb-waistband', sash, braid)
  for(const side of [-1,1]){
    sew(hips,'ghost-maid-bow',clothSheet(6,20,(u,v)=>{
      const a=v*Math.PI*2
      return [side*(.061-.059*Math.cos(a)),1.082+.032*Math.sin(a)+(u-.5)*.041,-.173-.028*Math.sin(a),1]
    }),linen)
    sew(hips,'ghost-maid-ribbon',clothSheet(5,12,(u,v)=>
      [side*(.038+.06*v+.044*(u-.5)),1.083-.297*v,-.18-.073*v+.014*Math.sin(v*7),1]),linen)
  }
}

/** В кухне служанка продолжает мыть невидимую чашу. Плечи и предплечья
 * следуют за движением корпуса из исходного клипа Quaternius. */
export function ghostMaidIdle(root: Group, clips: readonly AnimationClip[]) {
  const idle=clips.find(clip=>clip.name==='Idle_Loop')
  if(!idle) return clips
  const mixer=new AnimationMixer(root)
  const action=mixer.clipAction(idle).play()
  const times=Array.from({length:17},(_,i)=>idle.duration*i/16)
  const tracks=new Map<string,number[]>()
  function pointTo(bone:Object3D,child:Object3D,target:Vector3) {
    const from=bone.getWorldPosition(new Vector3())
    const delta=new Quaternion().setFromUnitVectors(child.getWorldPosition(new Vector3()).sub(from).normalize(),target.sub(from).normalize())
    const parent=bone.parent!.getWorldQuaternion(new Quaternion())
    const world=bone.getWorldQuaternion(new Quaternion())
    bone.quaternion.copy(parent.invert().multiply(delta).multiply(world))
    const name=bone.name+'.quaternion'
    const values=tracks.get(name)??[]
    values.push(...bone.quaternion.toArray())
    tracks.set(name,values)
  }
  try {
    for (const time of times) {
      action.time=time
      mixer.update(0)
      const a=2*Math.PI*time/idle.duration
      for(const s of [-1,1]){
        const side=s<0?'r':'l'
        const upper=root.getObjectByName('upperarm_'+side), fore=root.getObjectByName('lowerarm_'+side), wrist=root.getObjectByName('hand_'+side)
        if(!upper || !fore || !wrist) continue
        pointTo(upper,fore,new Vector3(s*.231,1.176,.062))
        pointTo(fore,wrist,new Vector3(s*.118+.043*Math.cos(a),1.171+.033*s*Math.sin(a),.309+.028*Math.sin(a)))
      }
    }
  } finally {
    action.stop()
    mixer.uncacheRoot(root)
    root.updateMatrixWorld(true)
  }
  const keep=idle.tracks.filter(track=>!tracks.has(track.name))
  const arms=Array.from(tracks,([name,values])=>new QuaternionKeyframeTrack(name,times,values))
  const wash=new AnimationClip(idle.name,idle.duration,[...keep,...arms])
  return clips.map(clip=>clip===idle?wash:clip)
}
