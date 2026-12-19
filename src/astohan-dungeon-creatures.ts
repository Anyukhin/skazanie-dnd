import { BufferGeometry, CatmullRomCurve3, Color, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { addAstohanJoint as pivot, registerAstohanRig } from './astohan-figure-rig'
import { creature, dusk, gold, ivory, leather, sides, steel, weatherSurface } from './astohan-creature-sculpt'

/** Деревянные створки раскрываются вокруг общей петли на задней стенке сундука. */
export function mimic() {
  const { root, block, limb, loft, oval, fang, rock, iris } = creature('mimic', '#ff831a', .63)
  const oak = '#99542c', iron = '#39404c', gum = '#8b2841'
  const body = pivot(root, 'torso')
  const lid = pivot(body, 'jaw', [0, .344, -.313])
  const tongue = pivot(body, 'tongue', [0, .366, 0])
  for (const [part, y, z] of [[body, .178, 0], [lid, .127, .313]] as const) {
    const height = part === body ? .298 : .198
    block(part, [0, y, z], [.913, height, .609], leather)
    for (let j = -3; j <= 3; j++) {
      const x = j*.13
      for (const s of sides) block(part, [x, y, z+s*.308], [.124, height*.98, .032], j%2 ? oak : '#723922')
      if (part === lid) block(part, [x, y+.108, z], [.124, .044, .614], j%2 ? leather : oak)
    }
    for (const s of sides) {
      const x = s*.34
      for (const d of sides) {
        const front = z+d*.339
        block(part, [x, y, front], [.088, height+.023, .044], iron)
        for (const q of sides) rock(part, [x, y+q*height*.301, front+.029*d], [.021, .021, .014], gold)
        block(part, [s*.461, y, z+d*.244], [.027, height, .059], steel)
      }
      block(part, [0, y+s*height*.5, z], [.963, .043, .714], iron)
      block(part, [0, y+s*height*.5+.011, z+.35], [.961, .009, .021], gold)
      block(part, [x, y+height*.5+.008, z], [.089, .052, .692], steel)
    }
    const sign = part === body ? 1 : -1
    const edge = y+sign*height*.5
    block(part, [0, edge+sign*.026, z], [.86, .044, .582], dusk)
    oval(part, [0, edge+sign*.041, z+.247], [.441, .053, .091], gum)
    for (let j = -6; j <= 6; j++) {
      const x = j*.061
      fang(part, x, edge+sign*.039, z+.297, sign*(j%2 ? .152 : .092), .031, Math.sin(j)*.011)
    }
    for (const s of sides) {
      for (let j = 0; j < 5; j++) fang(part, s*.405, edge+sign*.033, z+.193-j*.075, sign*(.103-j*.009), .032)
      const rear = z-.308
      limb(part, [s*.183, y, rear], [s*.319, y, rear], .052, .052, gold, iron)
    }
  }
  for (const s of sides) {
    iris(lid,s*.18,.132,.651,.069,'infernal')
    for (let i = 0; i < 2; i++) {
      const z = i ? .179 : -.204
      rock(body, [s*.374, .051, z], [.097, .076, .112], iron)
    }
  }
  rock(lid, [0, .091, .664], [.079, .091, .042], gold)
  block(lid, [0, .091, .699], [.022, .059, .012], dusk)
  loft(tongue, [[0, 0, -.076, .097, .053, gum], [0, .136, .169, .139, .061, '#c23650'],
    [.024, .189, .348, .117, .045, '#e24b61'], [.054, .16, .521, .097, .044, '#ca365d'],
    [.072, .029, .634, .073, .037, gum], [.039, -.117, .63, .044, .024, '#ef6974'],
    [-.026, -.139, .576, .004, .003, gum]], 12)
  lid.rotation.x = -.619
  registerAstohanRig(root, () => {
    weatherSurface(root, .496)
    return (pose, t) => {
      const wave = pose === 'walk' || pose === 'idle' ? Math.sin(t*Math.PI*2) : 0
      const attack = pose === 'attack' || pose === 'ranged-attack' || pose === 'cast' ? Math.sin(t*Math.PI) : 0
      const collapse = pose === 'death' || pose === 'unconscious' || pose === 'prone' ? t : 0
      const hit = pose === 'hit' ? Math.sin(t*Math.PI) : 0
      body.position.y = pose === 'walk' ? .074*Math.abs(wave) : 0
      body.rotation.y = .056*wave + .149*hit
      lid.rotation.x = -.619 - .071*wave - .439*attack + .29*hit + .565*collapse
      tongue.scale.setScalar(1 - .91*collapse - .41*hit)
      tongue.rotation.set(.144*wave - .47*attack, .123*wave, -.218*hit)
    }
  })
  return root
}

/** Слитная оболочка с лопастями у пола и вмятинами на своде.
 * Внутренние взвеси видны через тонкий, более светлый внешний слой. */
function jellyDome(body: Group, black: boolean) {
  const geo=new BufferGeometry()
  const points:number[]=[],colors:number[]=[],indices:number[]=[],uv:number[]=[]
  const sectors=52,rings=16
  const dark=new Color(black?'#151627':'#a84005')
  const rim=new Color(black?'#4c405e':'#ffb32a')
  const light=new Color(black?'#9875a2':'#ffe783')
  for(let i=0;i<rings;i++) {
    const t=i/rings, y=.563*t**1.49
    for(let j=0;j<sectors;j++){
      const a=j*2*Math.PI/sectors,s=Math.sin(a),c=Math.cos(a)
      const wave=Math.sin(a*5+.68)+.58*Math.sin(a*9-1.6)+.48*Math.sin(a*13+t*3.1)
      const bulb=.5+.5*Math.cos(a*3+1.5*t)
      const r=(.69+.077*wave+.046*bulb+.1*Math.sin(t*5.7))*Math.sqrt(1-t*t)
      const b=y*(1+(.081*wave+.24*bulb)*(1-t**4))
      const x=s*r+.077*t*t,z=c*r*.89-.1*t*t
      points.push(x,b,z)
      uv.push(x,z)
      const glow=.31+Math.sin(11*a+3*t)*.11+.45*bulb+.094*Math.sin(20*t)
      const pigment=dark.clone().lerp(rim,glow).lerp(light,.55*Math.exp(-((t-.16)**2)*72)+.15*t)
      colors.push(pigment.r,pigment.g,pigment.b)
      const k=i*sectors+j,next=i*sectors+(j+1)%sectors
      if(i)indices.push(k-sectors,next-sectors,k,k,next-sectors,next)
    }
  }
  const apex=points.length/3
  points.push(.077,.563,-.1)
  colors.push(rim.r,rim.g,rim.b)
  uv.push(.077,-.1)
  for(let j=0;j<sectors;j++){
    const last=apex-sectors
    indices.push(last+j,last+(j+1)%sectors,apex)
  }
  geo.setAttribute('position',new Float32BufferAttribute(points,3))
  geo.setAttribute('color',new Float32BufferAttribute(colors,3))
  geo.setAttribute('uv',new Float32BufferAttribute(uv,2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const film=new MeshStandardMaterial({
    vertexColors:true,transparent:true,opacity:black?.85:.63,depthWrite:false,roughness:.19,metalness:.045,
  })
  const surface=new Mesh(geo,film)
  surface.name='ooze-membrane'
  body.add(surface)
  return film
}

export function ooze(kind: 'gelatinous-cube' | 'ochre-jelly' | 'black-pudding') {
  const cube = kind === 'gelatinous-cube', black = kind === 'black-pudding'
  const { root, oval, limb, rock, block, loft } = creature(kind, cube ? '#9bedcc' : black ? '#a869d8' : '#ffc76a', .27, .036)
  const main = cube ? '#5ea99e' : black ? '#211e36' : '#bf5f13'
  const edge = cube ? '#a0ebc8' : black ? '#654575' : '#ffba42'
  const body = pivot(root, 'torso')
  const arms: Group[] = []
  if (cube) {
    const membrane = new Mesh(new RoundedBoxGeometry(1.47, 1.456, 1.47, 3, .11), new MeshStandardMaterial({
      color: main, transparent: true, opacity: .46, roughness: .15, metalness: .02, depthWrite: false,
    }))
    membrane.position.y = .729
    body.add(membrane)
    const skull = pivot(body, 'head', [.106, .842, .183])
    skull.rotation.z = .37
    oval(skull, [0, 0, 0], [.189, .181, .159], ivory)
    block(skull, [0, -.117, .091], [.214, .102, .127], ivory)
    for (const s of sides) {
      oval(skull, [s*.079, -.013, .147], [.053, .067, .031], dusk)
      for (let j = 0; j < 3; j++) block(skull, [s*(j*.031+.017), -.175, .134], [.022, .046, .044], ivory)
      const x = s*.291
      limb(body, [x-.151, .543, .12], [x+.132, .322, -.12], .041, .04, ivory)
      oval(body, [x-.151, .543, .12], [.063, .061, .041], ivory)
      oval(body, [x+.132, .322, -.12], [.051, .067, .062], ivory)
      for (const q of sides) {
        const z = q*.694
        limb(body, [s*.694, .091, z], [s*.694, 1.347, z], .014, .009, main, edge)
      }
      limb(body, [s*.656, 1.413, .694], [s*.656, 1.413, -.694], .009, .008, edge)
      limb(body, [.656, 1.413, s*.694], [-.656, 1.413, s*.694], .009, .008, edge)
    }
    block(body, [-.315, .76, -.292], [.071, .914, .041], steel).rotation.z = -.481
    block(body, [-.479, .433, -.298], [.261, .052, .049], gold).rotation.z = -.481
    for (let i = 0; i < 28; i++) {
      const a = i*2.39, r = .021 + i%4*.011
      oval(body, [Math.cos(a)*.602, .082+(i%13)*.101, Math.sin(a)*.589], [r, r, r], i%4 ? edge : 'eye')
    }
    for (let j = 0; j < 12; j++) {
      const a = j*.524
      rock(body, [Math.cos(a)*.371, .149 + .03*Math.sin(5*a), Math.sin(a)*.401], [.047, .026, .065], gold)
    }
  } else {
    const film=jellyDome(body,black)
    const amber=black?'#292137':'#db790b', glint=black?'#a481a4':'#ffea94'
    loft(body,[[0,.003,0,.532,.467,main],[0,.077,0,.651,.541,amber],
      [.014,.159,-.031,.578,.453,main],[.064,.299,-.067,.429,.342,amber],
      [.074,.437,-.107,.197,.16,edge],[.071,.462,-.109,.064,.043,main]],22,0,[1,0,0],[0,1,0])
    // Между полупрозрачной кожицей и ядром застыли пузырьки воздуха.
    for(let i=0;i<38;i++){
      const a=i*2.39996,x=Math.sin(a),z=Math.cos(a),r=.012+.039*Math.sin(15.75*i)**4
      const t=(i%9)/9,d=.621-.274*t*t, y=.1+.354*t
      const b=oval(body,[x*d,y,z*d*.844-.048*t],[r,r*1.12,r],i%4?edge:main)
      b.material=film
      if(i%3===0)oval(body,[x*d-r*.38,y+r*.59,z*d*.844-.048*t+r*.59],[r*.24,r*.23,r*.22],glint)
    }
    for(let i=0;i<9;i++){
      const a=i*2.39,x=Math.sin(a),z=Math.cos(a),r=.037+.063*(i%3)*.51
      oval(body,[x*.727,r*.39,z*.624],[r*1.37,r*.39,r],i%3===0?amber:edge).material=film
    }
    for (let j=0;j<(black?5:3);j++) {
      const a=j*2.31+.47,x=Math.sin(a),z=Math.cos(a)
      const arm=pivot(body,'tendril-'+j,[x*.26,.247,z*.235])
      arms.push(arm)
      const h=.486+.176*Math.cos(a*1.77), reach=black?.364:.256
      const curl=(black?.128:.198)*(j%2?1:-1)
      const outline:Parameters<typeof loft>[1]=[[0,-.092,0,.187,.178,main],
        [x*.071,.003,z*.073,.215,.183,amber],
        [x*.126-z*curl*.29,h*.283,z*.137+x*curl*.29,.16,.143,main],
        [x*reach*.68-z*curl*.61,h*.549,z*reach*.64+x*curl*.61,.113,.108,amber],
        [x*reach*.87-z*curl*.51,h*.826,z*reach*.86+x*curl*.51,.081,.09,edge],
        [x*reach-z*curl*.22,h*.971,z*reach+x*curl*.22,.091,.083,amber],
        [x*reach+z*curl*.27,h*1.01,z*reach-x*curl*.27,.074,.071,edge],
        [x*reach+z*curl*.58,h*.949,z*reach-x*curl*.58,.039,.037,glint],
        [x*reach+z*curl*.63,h*.827,z*reach-x*curl*.63,.009,.011,edge]]
      const path=new CatmullRomCurve3(outline.map(([x,y,z])=>new Vector3(x,y,z)))
      const smooth:typeof outline=[]
      for(let i=1;i<outline.length;i++){
        const a=outline[i-1],b=outline[i],mid=path.getPoint((i-.5)/(outline.length-1))
        smooth.push(a,[mid.x,mid.y,mid.z,(a[3]+b[3])*.5,(a[4]+b[4])*.5,b[5]])
      }
      smooth.push(outline.at(-1)!)
      const skin=loft(arm,smooth,13)
      skin.material=film
      loft(arm,[[0,-.091,0,.167,.168,main],[x*.117-z*curl*.27,h*.29,z*.124+x*curl*.27,.119,.099,amber],
        [x*reach*.751-z*curl*.562,h*.64,z*reach*.73+x*curl*.56,.052,.059,main],
        [x*reach-z*curl*.377,h*.889,z*reach+x*curl*.36,.027,.031,edge],
        [x*reach,h*.966,z*reach,.003,.004,glint]],10)
      const tipX=x*reach+z*curl*.63, tipZ=z*reach-x*curl*.63
      oval(arm,[tipX,h*.795,tipZ],[.027,.049,.029],edge).material=film
      if(black)for(const s of sides) {
        loft(arm,[[x*.18,h*.604,z*.19,.067,.057,main],
          [x*.236+s*.088,h*.731,z*.249,.033,.031,edge],
          [x*.243+s*.161,h*.896,z*.259,.002,.003,main]],8)
      }
    }
  }
  registerAstohanRig(root, () => (pose, t) => {
    const wave = pose === 'walk' || pose === 'idle' ? Math.sin(t*Math.PI*2) : 0
    const fall = pose === 'death' || pose === 'unconscious' || pose === 'prone' ? t : 0
    const hit = pose === 'hit' ? Math.sin(t*Math.PI) : 0
    const attack = pose === 'attack' || pose === 'ranged-attack' || pose === 'cast' ? Math.sin(t*Math.PI) : 0
    body.scale.set(1+.061*wave+.124*fall, 1-.073*wave-.863*fall-.265*hit+.12*attack, 1+.123*attack)
    body.rotation.y = .053*wave+.137*hit-.126*attack
    for (const [i, arm] of arms.entries()) {
      arm.rotation.x = .18*wave * (i%2 ? 1 : -1) + .875*attack - .41*hit
      arm.rotation.z = .32*wave*Math.cos(i)
    }
  })
  return root
}
