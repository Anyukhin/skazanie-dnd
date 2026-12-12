import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, SkinnedMesh, Vector3 } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { sculpture, sides, type Point } from './astohan-creature-sculpt'

type Variant = 'sargat' | 'young-red-dragon' | 'red-dragon-wyrmling'

/** У фишки без GLB та же асимметрия рогов и цвет перепонок. Встроенный
 * скелет смотрит вдоль −Z, стороны рогов отражены относительно стойки GLB. */
export function shapeFallbackDragon(root: Group, variant: Variant) {
  const head = root.getObjectByName('rig-head'), neck = root.getObjectByName('rig-neck')
  if (!(head instanceof Group) || !(neck instanceof Group)) return
  const heir = variant==='sargat', small = variant==='red-dragon-wyrmling'
  if (small) head.scale.set(1.34,1.27,.93)
  for (const s of sides) {
    const wing = root.getObjectByName('dragon-wing-'+s)
    if (wing) wing.scale.set(small?.79:heir?1.53:1.19,small?.67:1,small?.75:1)
    const web = root.getObjectByName('dragon-wing-membrane-'+s)
    if (web instanceof Mesh) web.material.color.set(small?'#c96328':heir?'#ab2113':'#711425')
    const horn = head.getObjectByName(s<0?'dragon-horn-left':'dragon-horn-right')
    if (!(horn instanceof Mesh) || !(small || (heir && s>0))) continue
    horn.scale.set(1,small?.47:.63,small?.4:.52)
    horn.position.y = .14*(1-horn.scale.y)
    horn.position.z = .05*(1-horn.scale.z)
  }
  if (heir) {
    const {loft,limb}=sculpture()
    for (const s of sides) {
      limb(neck,[s*.18,.296,-.18],[s*.14,.192,-.294],.012,.011,'#22141a')
      limb(neck,[s*.14,.192,-.294],[0,.126,-.325],.011,.011,'#22141a')
    }
    const scale=loft(neck,[[0,-.045,-.331,.004,.004,'#d4ab69'],[0,.05,-.337,.068,.025,'#241730'],
      [0,.119,-.325,.022,.014,'#cb9654']],6)
    scale.name='sargat-vulkanis-scale'
  }
}

/** Обе сетки Cethiel имеют общую исходную стойку. Сохраняем веса суставов
 * и развёртку. Рога и пропорции головы меняются до проигрывания клипов. */
function shapeScales(skin: SkinnedMesh, variant: Variant) {
  const hatchling = variant === 'red-dragon-wyrmling'
  const { position, skinIndex } = skin.geometry.attributes
  const p = new Vector3()
  const inverse = skin.matrixWorld.clone().invert()
  for (let i=0;i<position.count;i++) {
    p.fromBufferAttribute(position,i).applyMatrix4(skin.matrixWorld)
    if (skin.skeleton.bones[skinIndex.getX(i)].name.startsWith('wing_')) {
      // Прежняя сложенная перепонка уходит в основание нового крыла.
      p.y = .344 + (p.y-.344)*.21
      p.z = .163 + (p.z-.163)*.23
      p.x *= .84
    }
    const head = Math.min(1,Math.max(0,(p.y-.45)*12))*Math.min(1,Math.max(0,(p.z-.23)*7))
    if (p.y>.635 && p.z>.27 && p.z<.42) {
      // Укорачиваем исходные острия внутри новых роговых чехлов.
      const k = Math.min(1,(p.y-.635)*14)
      p.y += (.642-p.y)*k
      p.z += (.39-p.z)*k
    }
    if (hatchling) {
      p.x *= 1 + .48*head
      p.y += (p.y-.558)*.29*head
      p.z -= Math.max(0,p.z-.452)*.34*head
    }
    p.applyMatrix4(inverse)
    position.setXYZ(i,p.x,p.y,p.z)
  }
  position.needsUpdate = true
  skin.geometry.computeVertexNormals()
  skin.geometry.computeBoundingSphere()
  skin.geometry.computeBoundingBox()
  skin.computeBoundingSphere()
  skin.computeBoundingBox()
  const material = skin.material
  if (material instanceof MeshStandardMaterial) {
    material.color.set(hatchling?'#ffbf6f':variant==='sargat'?'#ffbfab':'#ffd9ca').multiplyScalar(hatchling?2.54:variant==='sargat'?1.72:1.04)
    material.roughness = .68
  }
}

/** Ажурный край перепонки между пальцами крыла прогибается к запястью. */
function sail(root: Group, wrist: Point, tips: Point[], color: string) {
  const xyz: number[] = [], rgb: number[] = [], idx: number[] = []
  const a = new Vector3(...wrist), pigment = new Color(color)
  const steps = 8
  for (let i=1;i<tips.length;i++) {
    const b = new Vector3(...tips[i-1]), c = new Vector3(...tips[i])
    for(let j=0;j<=steps;j++) for(let k=0;k<=steps;k++) {
      const t=j/steps, u=k/steps, curve=Math.sin(Math.PI*u)
      const p = a.clone().lerp(b.clone().lerp(c,u), t*(1-.18*curve*t*t))
      p.z += .039*curve*Math.sin(Math.PI*t)
      const gain = .34 + .68*curve + .31*t + .08*Math.sin(u*19)
      const n = xyz.length/3
      xyz.push(p.x,p.y,p.z)
      rgb.push(pigment.r*gain,pigment.g*gain,pigment.b*gain)
      if(j && k) idx.push(n-steps-2,n-1,n,n-steps-2,n,n-steps-1)
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position',new Float32BufferAttribute(xyz,3))
  geo.setAttribute('color',new Float32BufferAttribute(rgb,3))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  const web = new Mesh(geo,new MeshStandardMaterial({vertexColors:true,side:DoubleSide,roughness:.7}))
  web.name = 'ember-wing-sail'
  root.add(web)
}

export function sculptRedDragon(root: Group, variant: Variant) {
  const skin = root.getObjectByName('dragon')
  if (!(skin instanceof SkinnedMesh) || !root.getObjectByName('jaw_upper')) return
  const heir = variant==='sargat', small = variant==='red-dragon-wyrmling'
  root.updateMatrixWorld(true)
  shapeScales(skin,variant)
  const { loft, oval, limb } = sculpture('#ff950b',.61,.12)
  const crimson = small?'#c73c13':heir?'#a3190d':'#652024'
  const edge = small?'#ef9134':heir?'#df5021':'#a03d34', shadow='#39101b'
  const bone = small?'#ffe8ab':heir?'#c99160':'#492935'

  // Один цветной меш на кость, кроме светящихся глаз и двусторонних перепонок.
  function bind(parts: Group, joint: string, name: string) {
    const bone = root.getObjectByName(joint)!
    parts.updateMatrixWorld(true)
    const meshes = parts.children.filter((piece): piece is Mesh<BufferGeometry,MeshStandardMaterial> =>
      piece instanceof Mesh && !piece.material.emissive.getHex() && piece.material.side !== DoubleSide)
    const geometries = meshes.map(piece => piece.geometry.applyMatrix4(piece.matrixWorld))
    const batch = new Mesh(mergeGeometries(geometries),meshes[0].material)
    batch.name = name
    parts.remove(...meshes)
    geometries.forEach(geo => geo.dispose())
    parts.add(batch)
    root.add(parts)
    bone.attach(parts)
  }
  const face = new Group()
  const width = small?1.45:1
  for(const s of sides) {
    const base = s*.042*width, y = small?.651:.631
    const broken = heir && s<0
    const reach = small?.05:broken?.074:heir?.141:.13
    const tip = s*(small?.078:heir?broken?.083:.126:.149)
    const z = small?.358:broken?.325:heir?.213:.286
    const rings: Parameters<typeof loft>[1] = []
    const steps = small?3:broken?4:8
    for(let i=0;i<=steps;i++){
      const u=i/steps
      const x = base+(tip-base)*u
      const h = y+reach*(.62*u+.38*u*u)
      const d = .411+(z-.411)*u
      const r = (small?.022:.03)*(1-(broken?.43:.97)*u)
      if (i) rings.push([x,h-.003,d+.003,r*.87,r*.84,'#51221d'])
      rings.push([x,h,d,r,r,i===0?crimson:broken&&i===steps?'#ffdaa0':bone])
    }
    loft(face,rings,10)
    if(broken) {
      loft(face,[[tip,y+reach,z,.017,.017,'#dab083'],[tip-.006,y+reach+.006,z-.009,.014,.013,'#ffe0a2'],
        [tip-.014,y+reach+.02,z-.008,.002,.003,'#c39561']],7)
    }
    const ex=.037*width, ey=small?.608:.599, ez=.455
    const tilt=(small?.09:.27)*s
    for(const [gain,dx,tint] of [[1.35,0,shadow],[1,.009,'eye'],[.37,.017,'#170914']] as const) {
      const k = small?1.46:1
      const eye = oval(face,[s*(ex+dx*.79),ey,ez+dx*.66],[.008*k*gain,.009*k*(gain===.37?.89:gain),.014*k*gain],tint)
      eye.rotation.set(-tilt,-s*.65,0)
    }
    loft(face,[[s*.021*width,ey+.003,.493,.006,.005,edge],[s*.045*width,ey+.017,.448,.014,.012,crimson],
      [s*.059*width,ey+.044,.392,.019,.013,edge],[s*.081*width,ey+.086,.343,.001,.001,shadow]],9)
    for (let i=0;i<(small?2:3);i++) {
      const h = ey-.047+i*.019
      loft(face,[[s*.028*width,h,.432,.014,.018,shadow],[s*.055*width,h+.002,.406,.019,.022,crimson],
        [s*(.093+i*.009),h+.024+i*.006,small?.38:.31-.015*i,.001,.001,edge]],7)
    }
    const nz = small?.504:.534
    oval(face,[s*.011,small?.594:.578,nz],[.006,.007,.01],shadow)
    for(let i=0;i<3;i++) {
      const x = s*(.023+i*.004)*width, z=nz-.012-i*.02
      limb(face,[x,.553,z],[x+s*.003,.532+i*.005,z+.008],.0045,.001,'#deb67e','#fff2c6',7)
    }
  }
  bind(face,'jaw_upper',heir?'sargat-broken-horn':small?'wyrmling-muzzle':'red-dragon-cheek-fan')

  for (const s of sides) {
    const wing = new Group()
    const size = small?.55:heir?1:.79
    const wrist: Point = [s*(.075+(heir?.224:small?.25:.181)*size),.402+(heir?.259:small?.165:.31)*size,.109]
    const elbow: Point = [s*(.073+.106*size),.473,.067]
    const tips: Point[] = [[s*(.069+.381*size),.36+.14*size,-.051],[s*(.065+.36*size),.34+.076*size,-.181],
      [s*(.058+.269*size),.307,-.21],[s*(.06+.139*size),.292,-.161],[s*.082,.328,-.011],elbow]
    loft(wing,[[s*.041,.333,.19,.038,.033,shadow],[...elbow,.025,.023,crimson],
      [...wrist,.017,.016,edge],[wrist[0]+s*.02,wrist[1]+.044,.134,.001,.001,bone]],10)
    for(const p of tips.slice(0,-1)) limb(wing,wrist,p,.009,.002,crimson,bone)
    sail(wing,wrist,tips,small?'#e26f28':heir?'#ac1709':'#70151b')
    bind(wing,s<0?'wing_lower_R':'wing_lower_L','red-dragon-wing')
  }
  for(const [n,height,depth] of [[1,.362,.224],[2,.461,.254],[3,.545,.264]]) {
    const neck = new Group()
    for (const s of sides) {
      for(let i=0;i<3;i++){
        const h=height-.043+i*.032
        const x=(n===1?.069:.035)*s
        const flare = i===1 ? .79 : 1
        loft(neck,[[x*.58,h,depth+.045,.02,.031,shadow],[x,h+.012,depth+.024,.017,.023,crimson],
          [x*(small?1.28:heir?1.65:2)*flare,h+(small?.027:.048)*flare,depth-(small?.019:.056)*flare,.001,.001,edge]],7)
      }
    }
    if (heir && n===1) {
      for(const s of sides) {
        const path: Point[]=[[s*.048,.395,.27],[s*.068,.361,.319],[s*.047,.333,.364],[0,.307,.392]]
        for(let i=1;i<path.length;i++) limb(neck,path[i-1],path[i],.006,.006,'#291416')
      }
      oval(neck,[0,.307,.392],[.012,.013,.008],'#edaf54')
      loft(neck,[[0,.221,.393,.002,.002,'#e1ac59'],[0,.25,.398,.029,.012,'#221931'],
        [0,.28,.395,.022,.009,'#60434a'],[0,.30,.392,.004,.004,'#d69444']],6,.41)
      limb(neck,[0,.296,.397],[0,.235,.414],.004,.001,'#f1bd76')
    }
    bind(neck,'neck'+n,heir&&n===1?'sargat-vulkanis-scale':'red-dragon-neck-frill')
  }
}
