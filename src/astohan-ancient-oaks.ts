import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { eldrinBarkTexture, eldrinOakGeometry } from './board3d-eldrin'
import { sculpture, sides, type Point } from './astohan-creature-sculpt'
import { addAstohanJoint, registerAstohanRig } from './astohan-figure-rig'

type Section = [number, number, number, number]

/** Листья с загнутыми краями растут розетками на концах сучьев. */
function foliage(guardian: boolean) {
  let seed = guardian ? 261 : 710
  const dice = () => ((seed = Math.imul(1664525, seed) + 1013904223 | 0) >>> 0) / 4294967296
  const tones = (guardian
    ? ['#12291c', '#214735', '#325c2a', '#65812b', '#c19b2a']
    : ['#25331e', '#495321', '#5a6c2a', '#89953e', '#bcac56']).map(t => new Color(t))
  const leaves = new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 1 })
  return (parent: Group, [x, y, z]: Point, size: number) => {
    const xyz: number[] = [], colors: number[] = [], indices: number[] = []
    for (let i = 0; i < 58; i++) {
      const t = dice() * 6.28, h = dice() * 2 - 1
      const r = Math.sqrt(1 - h*h) * size * (.46 + dice()*.54)
      const center = new Vector3(x+r*Math.sin(t), y+h*size*.48, z+r*Math.cos(t))
      const pigment = tones[Math.floor((1+h)*1.44+dice()*2)]
      for (let j = 0; j < 3; j++) {
        const a = t+j*2.094, length = size*(.23 + dice()*.27)
        const f = new Vector3(Math.sin(a), dice()-.42, Math.cos(a)).multiplyScalar(length)
        const w = new Vector3(f.z, length*.09, -f.x).multiplyScalar(.34)
        const first = xyz.length/3
        for (const [u,v,gain] of [[0,0,.62],[.47,-1,.86],[.53,0,1.3],[.49,1,.91],[1,0,1.14]]) {
          const p = center.clone().addScaledVector(f,u).addScaledVector(w,v)
          xyz.push(p.x, p.y+(v === 0 && u === .53 ? length*.18 : 0), p.z)
          colors.push(pigment.r*gain,pigment.g*gain,pigment.b*gain)
        }
        for (const k of [0,1,2,2,1,4,0,2,3,3,2,4]) indices.push(first+k)
      }
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(xyz,3))
    geometry.setAttribute('color', new Float32BufferAttribute(colors,3))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    const canopy = new Mesh(geometry,leaves)
    canopy.name = 'oak-leaf-spray'
    parent.add(canopy)
  }
}

/** Лицо Элдрина совпадает с резьбой на Древе поляны. Страж переносит вес
 * на две корневые лапы, у неподвижного Великого Древа круговой комель. */
export function buildAncientOak(guardian: boolean) {
  const root = new Group()
  root.name = 'elder-tree-face'
  const bark = new MeshStandardMaterial({ map: eldrinBarkTexture(), vertexColors: true, side: DoubleSide, roughness: 1 })
  const trunk = new Mesh(eldrinOakGeometry('bust'),bark)
  trunk.name = 'oak-portrait'
  root.add(trunk)
  const { loft, oval, rock } = sculpture(guardian ? '#ff890a' : '#ffc235', .98, 0)
  const crown = foliage(guardian)
  const wood = guardian ? '#4a2d23' : '#4c3628', ridge = guardian ? '#895334' : '#77603c'
  function branch(parent: Group, rows: Section[], color = wood, tip = ridge, sides = 9) {
    const limb = loft(parent, rows.map(([x,y,z,r],i) => [x,y,z,r,r*.91,i===rows.length-1 ? tip : color]),sides,.18)
    const uv = limb.geometry.attributes.uv
    for (let i=0;i<uv.count;i++) uv.setX(i,.02 + .9 * (i % (sides+1)) / sides)
    return limb
  }
  function lichen(parent: Group, x: number, y: number, z: number, r: number) {
    for (let i = -2; i <= 2; i++) {
      const h = Math.cos(i*3+x*11)
      rock(parent, [x+i*r*.38,y+r*.11*h,z+r*.16*h], [r*.57,r*(.34+.1*h),r*.57], h>0?'#68732b':'#475824')
    }
  }

  const eyes = new Group(), mantle = new Group()
  eyes.name = guardian ? 'astohan-npc-trent-resin-face' : 'eldrin-golden-gaze'
  mantle.name = guardian ? 'astohan-npc-trent-bark-shoulders' : 'eldrin-root-flare'
  // Оставляем локальную систему координат глаз и наплечников при объединении сеток.
  root.add(eyes,mantle)
  for (const s of sides) {
    const x = s*.176
    oval(eyes,[x,1.747,.498],[.096,.049,.043],'#21130b').rotation.z = s*.17
    const amber = oval(eyes,[x,1.751,.528],[guardian?.068:.052,.027,.025],'eye')
    amber.material.map = bark.map
    amber.rotation.z = s*.18
    oval(eyes,[x,1.753,.551],[.011,.023,.005],'#392012')
    branch(root,[[s*.066,1.395,.47,.049],[s*.19,1.33,.463,.05],[s*.24,1.14,.42,.028],[s*.32,.95,.43,.005]],ridge)
    if (guardian) {
      branch(root,[[s*.05,1.81,.48,.06],[s*.22,1.85,.51,.077],[s*.42,2.01,.31,.06],[s*.53,2.24,.22,.006]],wood,'#d79848')
      branch(root,[[s*.23,1.724,.515,.018],[s*.233,1.666,.49,.012],[s*.252,1.59,.465,.005]],'#ef9418')
      oval(root,[s*.25,1.587,.465],[.019,.03,.021],'eye')
      const leg = addAstohanJoint(root, s<0?'leftLeg':'rightLeg',[s*.245,.99,0])
      branch(leg,[[0,.23,0,.25],[.07*s,-.17,.045,.243],[s*.114,-.42,.09,.19],[s*.18,-.71,-.03,.22],[.21*s,-.88,0,.123]],wood,ridge,13)
      for (let i = -2; i<=2; i++) {
        const a = i*1.35+s*.26, u = Math.sin(a), v = Math.cos(a)
        branch(leg,[[s*.15,-.52,0,.088],[s*.18+u*.14,-.738,v*.16,.121],[s*.18+u*.31,-.9,v*.36,.08],[s*.15+u*.43,-.964,v*.52,.012]],i%2?ridge:wood)
      }
      const arm = addAstohanJoint(mantle,s<0?'rightArm':'leftArm',[s*.47,1.52,0])
      const reach = s<0?.46:.26
      branch(arm,[[-.19*s,.01,0,.197],[s*.13,.018,0,.24],[s*.29,-.36,.05,.156],[s*.42,-.57,reach*.6,.19],[s*.38,-.79,reach,.114]],wood,ridge,14)
      for (let i=0;i<3;i++) {
        const x = s*(.08+i*.09), y = .2-i*.13
        branch(arm,[[x-s*.11,y-.19,.04,.16],[x,y-.054,0,.224-i*.019],[x+s*.061,y+.06,0,.172-i*.018],[x+s*.19,y+.154,0,.008]],i%2?wood:ridge,'#b67e46',10)
      }
      for (let i=-1;i<=1;i++) {
        const x = .38*s+i*.105
        branch(arm,[[.38*s,-.72,reach,.082],[x,-.83,reach+.05,.072],[x+i*.047,-1+.04*i,reach+.15,.048],[x+i*.04,-1.11+.045*i,reach+.23,.005]],ridge,'#dfa96c')
      }
      branch(arm,[[.36*s,-.66,reach,.09],[.19*s,-.76,reach+.1,.061],[.15*s,-.94,reach+.195,.008]])
      branch(arm,[[.12*s,.13,0,.112],[.26*s,.42,-.11,.073],[.45*s,.53,-.05,.046],[.55*s,.76,.01,.004]])
      crown(arm,[.44*s,.62,-.045],.202)
      lichen(arm,.056*s,.271,.095,.134)
    } else {
      branch(root,[[s*.06,1.9,.45,.012],[s*.15,2.04,.42,.017],[s*.097,2.16,.386,.011],[s*.213,2.34,.32,.003]],'#ffc557')
      for(let i=0;i<3;i++) {
        const x = s*(.232+i*.033)
        branch(root,[[x,1.55,.439,.017],[x+.07*s,1.32,.42,.023],[x+.081*s,1.196,.397,.012],[x+.05*s,1.023,.432,.002]],i?'#947748':'#ffb631')
      }
      lichen(root,.317*s,1.937,.34,.094)
    }
  }
  if (!guardian) {
    branch(root,[[0,.035,0,.53],[0,.36,0,.48],[-.04,.73,-.03,.372],[0,1.19,-.036,.365]],wood,ridge,20)
    for (let i=0;i<11;i++) {
      const a=i*6.283/11, x=Math.sin(a), z=Math.cos(a), reach=1.14+.15*Math.sin(i*2)
      const twist = .15 * Math.cos(i*3)
      branch(mantle,[[x*.23,1.32+.14*x,z*.235,.174],[x*.36,.832,z*.391,.16],[x*.56-z*.098,.418+twist*.6,z*.526,.184],
        [x*.896-z*twist,.186,z*.828+x*twist,.119],[x*reach,.058,z*reach,.046],[x*reach+z*.16,.018,z*reach-x*.21,.008]],i%3?wood:'#644934',ridge,12)
      branch(root,[[x*.474,.519,z*.48,.062],[x*.765+z*.18,.22,z*.675-x*.21,.073],[x*.93+z*.3,.071,z*.851-x*.3,.027],[x*1.04+z*.39,.019,z*.93-x*.43,.004]],ridge)
      lichen(root,x*.74-z*.097,.425+twist,z*.702,.105+twist*.42)
      lichen(root,x*.981,.194+twist*.27,z*.966,.088)
      if(i%2===0) branch(root,[[x*.47,.863,z*.487,.013],[x*.6-z*.083,.562,z*.629,.018],[x*.78,.397,z*.77,.011],[x*.914,.295,z*.865,.003]],'#fbc049')
    }
  }
  const boughs = addAstohanJoint(root,'head-crown',[0,1.985,-.08])
  const branches = guardian?5:8
  for(let i=0;i<branches;i++) {
    const a=6.283*i/branches+.41, x=Math.sin(a), z=Math.cos(a)
    const w=guardian?.78:1.235, h=(guardian?.82:1.05)+Math.sin(i*4.76)*.23
    branch(boughs,[[x*.14,0,z*.086,.223],[x*.42,h*.441,z*.353,.168],[x*w*.68-z*.122,h*.627,z*w*.63,.115],[x*w,h*.82,z*w*.76,.072],[x*w+z*.13,h+.122,z*w*.84,.007]],wood,ridge,12)
    branch(boughs,[[x*w*.664-z*.106,h*.627,z*w*.574,.095],[x*w*.67-z*.25,h*.909,z*w*.57+x*.203,.068],[x*w*.79-z*.363,h+.178,z*w*.57+x*.315,.009]],ridge)
    crown(boughs,[x*w,h+.051,z*w*.856],guardian?.267:.347)
    if(!guardian || i%2) crown(boughs,[x*w*.751-z*.34,h+.152,z*w*.56+x*.315],guardian?.246:.31)
    lichen(boughs,x*w*.68-z*.122,h*.627+.061,z*w*.63,.117)
    if (!guardian) {
      for(let k=0;k<3;k++){
        const u=x*w+k*.042, v=z*w*.773
        branch(boughs,[[u,h*.91,v,.024],[u-.028,h*.62,v+.042,.023],[u+.053,h*.444-k*.082,v+.024,.017],[u+.037,h*.284-k*.079,v+.03,.004]],'#64712e','#b8a442',5)
      }
    }
  }
  crown(boughs,[-.144,guardian?.92:1.264,-.122],.427)
  branch(boughs,[[0,0,0,.256],[-.11,.423,-.072,.19],[-.14,guardian?.941:1.257,-.122,.05]],wood)
  // Полосы коры продолжаются по объединённым сучьям. Листья имеют
  // собственную двустороннюю поверхность, смола светится изнутри.
  registerAstohanRig(root, () => {
    root.traverse(node => {
      if (!(node instanceof Mesh) || !node.geometry.hasAttribute('uv') || node.material.map) return
      node.material.map = bark.map
      node.material.bumpMap = bark.map
      node.material.bumpScale = .008
    })
    return undefined
  })
  return root
}
