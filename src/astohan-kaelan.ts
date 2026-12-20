import * as THREE from 'three'
import { addAstohanJoint, registerAstohanRig } from './astohan-figure-rig'
import { preparePoseGrounding } from './astohan-combat-poses'
import { mantle } from './astohan-legend-cloth'
import { sculpture, weatherSurface } from './astohan-creature-sculpt'

type P = [number, number, number]
// Ось сечения, смещение поперёк, высота/глубина центра и два полуразмера.
type Slice = [number, number, number, number, number]

function loft(axis:'y'|'z', rows:Slice[], sides=18) {
  const xyz:number[]=[],indices:number[]=[],uv:number[]=[]
  for(const [d,cx,cy,rx,ry] of rows) for(let j=0;j<sides;j++){
    const a=j*Math.PI*2/sides,x=cx+rx*Math.cos(a),v=cy+ry*Math.sin(a)
    xyz.push(x,axis==='y'?d:v,axis==='y'?v:d)
    uv.push(j/sides,d)
  }
  const tri=(a:number,b:number,c:number)=>indices.push(a,axis==='z'?b:c,axis==='z'?c:b)
  for(let i=0;i<rows.length-1;i++) for(let j=0;j<sides;j++){
    const a=i*sides+j,b=i*sides+(j+1)%sides
    tri(a,b,b+sides);tri(a,b+sides,a+sides)
  }
  const end=(rows.length-1)*sides
  for(let j=1;j+1<sides;j++){tri(0,j+1,j);tri(end,end+j,end+j+1)}
  const geo=new THREE.BufferGeometry()
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2))
  geo.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));geo.setIndex(indices);geo.computeVertexNormals()
  return geo
}

/** Каэлан верхом, лицом в +Z. Кираса заканчивается полым воротом. Лик
 * отстоит от металла и виден над ним при повороте камеры. */
export function buildAstohanKaelan(parent:THREE.Object3D) {
  const root=new THREE.Group();root.name='astohan-kaelan-rider';root.userData.astohanKaelan=true
  const paint=(color:string,metalness=0,roughness=.8)=>new THREE.MeshStandardMaterial({color,metalness,roughness})
  const hide=paint('#322733'), mane=paint('#161321'), armor=paint('#252739',.55,.48), silver=paint('#879a9f',.55,.48)
  const straps=paint('#352025'), cloak=paint('#28304c'), brass=paint('#b59155',.55,.48)
  const eye=paint('#100d16'), hoof=paint('#1c1824')
  const gleam=new THREE.MeshStandardMaterial({color:'#e4fff9',emissive:'#5cfbe4',emissiveIntensity:1.55})
  const ghost=new THREE.MeshStandardMaterial({color:'#a7cabf',emissive:'#487d75',emissiveIntensity:.42,transparent:true,opacity:.91,roughness:.72})
  const haze=new THREE.MeshStandardMaterial({color:'#76bdb6',emissive:'#47e1d4',emissiveIntensity:.83,transparent:true,depthWrite:false,opacity:.33})
  const {loft: taper} = sculpture('#75ffc8',.8,.02)
  let layer=root
  // Наружная группа задаёт сустав, внутренняя сохраняет общие координаты выкройки.
  function pivot(parent: THREE.Group, name:string, at:P) {
    const node=addAstohanJoint(parent,name,at)
    const inner=new THREE.Group()
    inner.position.set(-at[0],-at[1],-at[2])
    node.add(inner)
    layer=inner
    return node
  }
  function mesh(name:string,geo:THREE.BufferGeometry,mat:THREE.Material,pos:P=[0,0,0]){
    const m=new THREE.Mesh(geo,mat);m.name=name;m.position.set(...pos);m.castShadow=true;m.receiveShadow=true;m.userData.board3dPickable=false;layer.add(m);return m
  }
  const ball=new THREE.SphereGeometry(1,11,7)
  function oval(name:string,p:P,scale:P,mat:THREE.Material){const m=mesh(name,ball,mat,p);m.scale.set(...scale);return m}
  function rod(name:string,a:P,b:P,r0:number,r1:number,mat:THREE.Material){
    const from=new THREE.Vector3(...a),to=new THREE.Vector3(...b),delta=to.clone().sub(from)
    const m=mesh(name,new THREE.CylinderGeometry(r1,r0,delta.length(),11),mat)
    m.position.copy(from).lerp(to,.5);m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),delta.normalize());return m
  }
  function cord(name:string,pts:P[],r:number,mat:THREE.Material){
    return mesh(name,new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p=>new THREE.Vector3(...p))),pts.length*3,r,6,false),mat)
  }
  mesh('kaelan-horse-body',loft('z',[
    [-.83,0,1.02,.09,.17],[-.72,0,1.02,.257,.295],[-.50,0,1.03,.31,.325],[-.27,0,1.00,.294,.29],
    [.02,0,.99,.288,.316],[.22,0,1.01,.284,.354],[.38,0,1.04,.257,.36],[.52,0,1.07,.17,.278],[.58,0,1.08,.085,.162],
  ]),hide)
  for (const s of [-1,1]) {
    oval('horse-shoulder',[s*.165,1.005,.34],[.141,.272,.199],hide).rotation.x=.29
    oval('horse-haunch',[s*.162,1.003,-.539],[.173,.313,.244],hide).rotation.x=-.19
    cord('chamfron-cord',[[s*.21,1.19,.416],[s*.23,1.046,.524],[s*.136,.958,.568],[0,.91,.573]],.025,straps)
    for(let i=0;i<4;i++) oval('stud',[s*(.19-.047*i),.987-.023*i,.562+.009*i],[.012,.013,.013],brass)
  }
  oval('breast-boss',[0,.92,.585],[.069,.072,.022],silver)
  oval('breast-boss-inset',[0,.92,.603],[.049,.054,.014],armor)
  mesh('breast-moon',new THREE.OctahedronGeometry(.034),gleam,[0,.92,.618]).scale.set(.53,1.17,.23)
  const neck=pivot(root,'horse-neck',[0,1.12,.33])
  mesh('kaelan-horse-neck',loft('y',[[1.11,0,.332,.22,.23],[1.27,0,.375,.195,.235],[1.45,0,.457,.149,.187],[1.61,0,.555,.108,.153],[1.705,0,.595,.095,.103]]),hide)
  mesh('kaelan-horse-head',loft('z',[[.487,0,1.65,.09,.09],[.574,0,1.655,.133,.147],[.677,0,1.624,.147,.146],[.780,0,1.56,.115,.124],[.93,0,1.454,.092,.083],[1.031,0,1.425,.095,.079],[1.058,0,1.426,.069,.050]]),hide)
  for(const s of [-1,1]){
    oval('horse-eye',[s*.129,1.66,.697],[.028,.025,.025],eye)
    oval('horse-eye-light',[s*.147,1.665,.711],[.01,.012,.018],gleam)
    oval('horse-cheek',[s*.079,1.56,.674],[.074,.12,.128],hide)
    cord('face-plate-edge',[[s*.069,1.786,.613],[s*.112,1.726,.701],[s*.084,1.641,.79],[s*.048,1.531,.939]],.009,silver)
    cord('horse-mouth',[[s*.093,1.415,.988],[s*.07,1.401,1.038],[0,1.401,1.059]],.006,eye)
    oval('nostril',[s*.074,1.446,1.017],[.025,.022,.032],mane)
    mesh('pointed-ear',loft('y',[[0,0,0,.046,.044],[.08,0,-.008,.049,.030],[.166,s*.021,-.02,.005,.006]],10),hide,[s*.075,1.73,.568])
    cord('bridle',[[s*.11,1.76,.57],[s*.137,1.641,.713],[s*.098,1.474,.98]],.013,straps)
    cord('rein',[[s*.102,1.45,.962],[s*.212,1.25,.61],[s*.19,1.38,.28],[-.182,1.47,.053]],.010,straps)
    oval('bit-ring',[s*.108,1.45,.962],[.027,.027,.01],brass)
  }
  cord('noseband',[[-.097,1.449,.959],[-.074,1.512,.96],[0,1.542,.963],[.074,1.512,.96],[.097,1.449,.959]],.017,straps)
  taper(layer,[[0,1.786,.61,.094,.016,'#182033'],[0,1.748,.704,.101,.022,'#475266'],
    [0,1.66,.794,.082,.021,'#283044'],[0,1.595,.873,.054,.021,'#36415a'],[0,1.514,.97,.014,.008,'#a5bac6']],11,.3)
  mesh('horse-star',new THREE.OctahedronGeometry(.042),brass,[0,1.701,.782]).scale.set(.63,1.5,.57)
  cord('kaelan-horse-mane',[[0,1.73,.54],[0,1.60,.41],[0,1.42,.25],[0,1.31,.16]],.072,mane)
  for(let i=0;i<7;i++) {
    const t=i/6;rod('mane-lock',[0,1.71-.36*t,.515-.30*t],[-.116+.025*t,1.49-.31*t,.474-.34*t],.051,.010,mane)
  }
  for(let i=0;i<11;i++) {
    const t=i/10
    taper(layer,[[0,1.775-.391*t,.532-.329*t,.051,.056,'#211729'],[.043,1.773-.417*t,.412-.279*t,.041,.067,'#22223b'],
      [.119+.025*Math.cos(i),1.565-.408*t,.296-.243*t,.018,.038,'#334451'],[.14,1.49-.413*t,.253-.249*t,.002,.003,'#8baa9e']],7)
  }
  const legs: Array<{ leg: THREE.Group; joint: THREE.Group; hind: boolean; s: number }> = []
  // Задняя нога сгибается в скакательном суставе; передние запястья обращены вперёд.
  for(const s of [-1,1]) for(const hind of [false,true]){
    const z=hind?-.54:.32,x=s*.185,stride=s*(hind?.105:-.09)
    const knee:P=[x,hind?.6:.49,z+(hind?.16:.018)+stride*.45], hock:P=[x,.29,z+(hind?-.088:.014)+stride]
    const ankle:P=[x,.13,z+(hind?-.052:.045)+stride]
    const leg=pivot(root,'horse-'+(hind?'hind':'fore')+s,[x,1.015,z])
    const upper=layer
    rod('kaelan-horse-leg',[x,1.02,z],knee,hind?.159:.119,.071,hide)
    oval('carpal-joint',knee,[.076,.080,.09],hide)
    const joint=pivot(upper,'knee-'+(hind?'hind':'fore')+s,knee)
    legs.push({leg,joint,hind,s})
    const shin=(k:number):P=>new THREE.Vector3(...knee).lerp(new THREE.Vector3(...hock),k).toArray()
    rod('ankle-guard',knee,shin(.41),.084,.071,armor)
    rod('ankle-rim',knee,shin(.071),.087,.086,silver)
    rod('ankle-rim',shin(.382),shin(.41),.073,.073,silver)
    rod('cannon',knee,hock,.068,.048,hide);rod('fetlock',hock,ankle,.049,.043,hide)
    rod('pastern',ankle,[x,.068,ankle[2]+.048],.049,.052,hide)
    mesh('kaelan-horse-hoof',loft('y',[[.004,0,.023,.071,.09],[.032,0,.014,.074,.094],[.088,0,-.009,.052,.062]],12),hoof,[x,0,ankle[2]+.037])
  }
  const tail=pivot(root,'horse-tail',[0,1.17,-.735])
  for(let i=-3;i<=3;i++) {
    taper(layer,[[0,1.17,-.74,.061,.053,'#141424'],[.017*i,1.035,-.894,.049,.048,'#1c1c2b'],
      [.041*i+.026,.761,-.961,.048,.067,'#2d2937'],[.045*i+.064,.421,-1.067+.028*Math.sin(i),.031,.057,'#303346'],
      [.054*i+.069,.314+.085*Math.cos(i),-1.144,.003,.003,'#526368']],8)
  }
  cord('kaelan-horse-tail',[[0,1.17,-.735],[.03,1.04,-.88],[.069,.77,-.97],[.13,.54,-1.02],[.17,.421,-1.07]],.067,mane)
  // Попона лежит на спине, с отдельными полосами канта на боках.
  layer=root
  mesh('kaelan-saddle-blanket',loft('z',[[-.60,0,1.12,.24,.18],[-.50,0,1.12,.301,.225],[-.15,0,1.12,.31,.207],[.05,0,1.11,.276,.20]]),cloak)
  for (const s of [-1,1]){
    cord('blanket-piping',[[s*.257,1.12,-.595],[s*.307,1.10,-.46],[s*.317,1.09,-.16],[s*.282,1.10,.04]],.011,silver)
    oval('saddle-flap',[s*.252,1.16,-.17],[.052,.20,.185],straps)
    rod('kaelan-rider-thigh',[s*.128,1.38,-.19],[s*.265,1.18,.043],.123,.088,armor)
    rod('kaelan-boot',[s*.26,1.15,.03],[s*.285,.86,-.09],.079,.051,armor)
    oval('knee-cop',[s*.29,1.16,.058],[.086,.092,.091],silver)
    oval('knee-cop-inset',[s*.32,1.161,.077],[.066,.071,.076],armor)
    for(let i=0;i<3;i++) {
      const z=.008-.042*i
      rod('greave',[s*.292,1.105-.078*i,z],[s*.294,1.048-.078*i,z-.032],.081-.007*i,.074-.008*i,i?armor:silver)
      rod('greave-rim',[s*.292,1.105-.078*i,z],[s*.294,1.097-.078*i,z-.004],.084-.007*i,.083-.008*i,silver)
    }
    cord('stirrup',[[s*.326,1.086,-.073],[s*.35,.855,-.064],[s*.337,.792,-.058],[s*.252,.794,-.058]],.012,brass)
    oval('sabatons',[s*.285,.849,-.037],[.061,.048,.107],silver)
  }
  mesh('kaelan-armor-skirt',loft('y',[[1.23,0,-.17,.206,.159],[1.30,0,-.17,.21,.148],[1.43,0,-.17,.153,.12]]),armor)
  const torso=pivot(root,'mounted-knight',[0,1.346,-.16])
  const rider=layer
  mesh('kaelan-chest-plate',loft('y',[[1.37,0,-.16,.147,.112],[1.47,0,-.16,.157,.132],[1.61,0,-.15,.217,.156],[1.69,0,-.145,.213,.132],[1.746,0,-.145,.143,.089]]),armor)
  for(let i=0;i<3;i++) {
    const y=1.36+i*.05
    mesh('fauld',loft('y',[[y,0,-.16,.194-i*.009,.161],[y+.044,0,-.16,.183-i*.009,.137]]),armor)
    mesh('fauld-rim',loft('y',[[y,0,-.16,.196-i*.009,.162],[y+.008,0,-.16,.194-i*.009,.16]]),silver)
  }
  for(const s of [-1,1]) {
    for(let i=0;i<3;i++) {
      cord('cuirass-fluting',[[s*.012,1.49+i*.035,-.013],[s*.087,1.53+i*.038,-.012],[s*.167,1.603+i*.038,-.058]],i===2?.009:.005,silver)
    }
    cord('gorget-chain',[[s*.195,1.7,-.064],[s*.126,1.66,-.018],[0,1.62,.015]],.01,brass)
  }
  mesh('chest-star',new THREE.OctahedronGeometry(.044),silver,[0,1.625,.02]).scale.set(.8,1.36,.42)
  const collar=mesh('kaelan-ghost-collar',new THREE.TorusGeometry(.102,.015,8,22),silver,[0,1.751,-.145])
  collar.rotation.x=Math.PI/2
  oval('empty-neck',[0,1.75,-.145],[.097,.01,.095],eye)
  for(const s of [-1,1]){
    for (let i=0;i<4;i++) {
      const t=i*.47
      const x=s*.104*Math.cos(t),z=-.145-.101*Math.sin(t)
      rod('broken-gorget',[x,1.727,z],[x*1.14,1.782+.03*Math.sin(i*12.3+s),z-.01],.028,.002,armor)
    }
  }
  mantle(rider,'storm-mantle',[[1.754,.138,.119,-.145,.68],[1.715,.241,.15,-.147,.46],
    [1.667,.293,.177,-.156,.64],[1.632,.321,.2,-.174,.85],[1.589,.332,.222,-.165,1.07]],
    '#23263a','#566271',.016)
  const cape=pivot(rider,'wind-cloak',[0,1.652,-.296])
  mantle(layer,'kaelan-ragged-cape',[[1.71,.26,.131,-.167,1.06],[1.615,.341,.2,-.19,1.18],
    [1.493,.35,.274,-.259,1.28],[1.36,.379,.337,-.38,1.25],[1.24,.39,.417,-.491,1.21],
    [1.07,.407,.447,-.598,1.28],[.924,.439,.49,-.651,1.31],[.891,.445,.501,-.674,1.34]],
    '#182338','#57697e',.115,-.082)
  function arm(s:number) {
    const upper=pivot(rider,s>0?'judge-arm':'reins-arm',[s*.205,1.652,-.146])
    const elbow:P=[s*(s>0?.337:.272),1.462,-.104]
    const wrist:P=s>0?[.357,1.521,.116]:[-.136,1.513,.101]
    rod('vambrace-upper',[s*.216,1.641,-.142],elbow,.084,.063,armor)
    for(let i=0;i<3;i++) {
      const x=s*(.218+i*.026),y=1.649-i*.046
      const w=.143-.018*i
      mesh('kaelan-pauldron',loft('y',[[y,x,-.147,w,.158-i*.014],[y+.058,x,-.147,w*.849,.123-i*.009],
        [y+.09,x,-.147,w*.511,.08],[y+.101,x,-.147,.018,.024]],13),armor)
      mesh('pauldron-rim',loft('y',[[y-.009,x,-.147,w+.003,.16-i*.014],[y+.006,x,-.147,w+.004,.16-i*.014]],13),silver)
      oval('rivets',[x+s*w*.6,y+.029,-.039],[.013,.013,.012],brass)
    }
    oval('elbow-guard',elbow,[.081,.083,.086],silver)
    const forearm=pivot(layer,s>0?'judge-gauntlet':'reins-gauntlet',elbow)
    rod('vambrace',elbow,wrist,.077,.055,armor)
    const lerp=(t:number):P=>new THREE.Vector3(...elbow).lerp(new THREE.Vector3(...wrist),t).toArray()
    for(const t of [.18,.27,.76,.93]) rod('vambrace-ring',lerp(t),lerp(t+.049),.082-t*.023,.081-t*.023,t===.76?brass:silver)
    oval('gauntlet',wrist,[.063,.062,.058],armor)
    for(let i=-1;i<=1;i++) oval('steel-knuckles',[wrist[0],wrist[1]+.026*i,wrist[2]+.045],[.051,.016,.018],silver)
    return {upper,forearm}
  }
  arm(-1)
  const swordArm=arm(1)
  const hilt=pivot(layer,'moon-judge',[.357,1.521,.116])
  hilt.rotation.z=-.242
  rod('sword-grip',[.357,1.386,.116],[.357,1.641,.116],.021,.021,straps)
  oval('pommel',[.357,1.382,.116],[.033,.044,.033],silver)
  for(const s of [-1,1]){
    cord('sword-guard',[[.357,1.629,.116],[.357+s*.084,1.632,.116],[.357+s*.13,1.662,.116]],.016,silver)
    oval('guard-pearls',[.357+s*.13,1.662,.116],[.018,.024,.021],brass)
  }
  mesh('kaelan-moon-judge',loft('y',[[1.635,.357,.116,.044,.014],[1.71,.357,.116,.049,.015],
    [1.814,.357,.116,.036,.012],[2.179,.357,.116,.027,.009],[2.341,.357,.116,.001,.001]],4),silver)
  for(const s of [-1,1]) {
    cord('moonlight',[[.357+s*.045,1.68,.116],[.357+s*.035,1.814,.116],[.357+s*.026,2.179,.116],[.357,2.341,.116]],.005,gleam)
  }
  mesh('moon-gem',new THREE.OctahedronGeometry(.034),gleam,[.357,1.635,.14]).scale.set(.8,1.42,.51)
  const spirit=pivot(rider,'floating-visage',[0,2.043,-.134])
  mesh('kaelan-floating-head',loft('y',[[1.904,0,-.072,.048,.045],[1.945,0,-.103,.094,.084],
    [2.015,0,-.128,.119,.114],[2.094,0,-.138,.118,.123],[2.164,0,-.155,.109,.106],[2.214,0,-.163,.041,.045]]),ghost)
  const hair=paint('#365558'), hollow=paint('#2c454b')
  mesh('ghost-nose',loft('y',[[1.978,0,-.009,.028,.026],[2.004,0,.002,.021,.029],[2.07,0,-.019,.015,.013]],8),ghost)
  oval('ghost-chin',[0,1.921,-.035],[.054,.029,.022],ghost)
  cord('ghost-mouth',[[-.044,1.946,-.018],[-.016,1.952,-.009],[.011,1.95,-.008],[.046,1.947,-.022]],.005,hollow)
  oval('ghost-hair',[0,2.111,-.186],[.14,.122,.114],hair)
  for(const s of [-1,1]) {
    oval('ghost-cheek',[s*.067,2.007,-.039],[.044,.035,.025],ghost).rotation.z=s*.283
    oval('ghost-orbit',[s*.054,2.047,-.023],[.038,.017,.021],hollow).rotation.z=s*.124
    oval('ghost-eye',[s*.052,2.047,-.005],[.023,.008,.01],gleam).rotation.z=s*.187
    rod('ghost-brow',[s*.014,2.064,-.003],[s*.096,2.085,-.045],.011,.006,hair)
    for(let i=0;i<8;i++){
      const t=i/7, x=s*(.021+.102*t)
      taper(layer,[[x,2.16-.07*t,-.076-.16*t,.036,.038,'#40615f'],[s*(.057+.09*t),2.212-.11*t,-.122-.19*t,.045,.045,'#6a8e86'],
        [s*(.144+.022*t),2.137-.117*t,-.185-.179*t,.036,.041,'#315760'],[s*(.131+.049*t),2.025-.067*t,-.222-.18*t,.025,.032,'#476970'],
        [s*(.171+.033*t),1.929+.03*Math.sin(i),-.308-.152*t,.002,.002,'#a5e8d2']],8)
    }
    for(let i=0;i<3;i++) {
      const t=i*.02
      cord('soul-stream',[[s*.052,1.748,-.133],[s*(.061-t),1.81,-.168-t],[-.041+t,1.854+t,-.129],
        [s*.057,1.916,-.128-t],[s*.109,1.939,-.218-t],[s*(.129+t),2.023+t,-.282-t]],.006+i*.003,haze)
      cord('spectral-lock',[[s*.026,2.178,-.077-t],[s*.088,2.233,-.141-t],[s*.147,2.158,-.245-t],
        [s*.175,2.057,-.326-t],[s*.229,2.067-t,-.452]],.006,haze)
    }
  }
  root.userData.recommendedHeight=2.05
  parent.add(root)
  registerAstohanRig(root, () => {
    weatherSurface(root,.46)
    const motion=root.parent as THREE.Group
    const floor=preparePoseGrounding(motion,root)
    return (pose,t)=>{
      const cycle=t*2*Math.PI, pulse=Math.sin(t*Math.PI)
      const wave=pose==='idle'||pose==='walk'?Math.sin(cycle):0
      const step=pose==='walk'?wave:0
      const strike=pose==='attack'||pose==='ranged-attack'?pulse*(.48-Math.cos(cycle)):0
      const hit=pose==='hit'?pulse:0
      const fall=pose==='death'||pose==='unconscious'||pose==='prone'?t*t*(3-2*t):0
      const bow=pose==='surrendered'?t:0
      const cast=pose==='cast'?pulse:0
      motion.position.y=0
      motion.rotation.z=fall*1.52
      torso.rotation.set(.21*strike-.137*hit+.055*step+.46*bow-.18*cast,-.29*strike+.038*wave,.034*wave+.2*hit)
      torso.position.y=1.346+.016*step*step
      neck.rotation.set(.14+.035*wave+.18*strike+.18*bow,-.16+wave*.034,0)
      spirit.position.y=2.043+.044*wave+.08*cast-.047*hit
      spirit.rotation.set(-.05-.12*cast+.26*hit+.07*wave,.21*wave-.22*strike,0)
      cape.rotation.set(-.04+.063*wave-.11*strike+.114*cast,.1*step,.026*wave)
      tail.rotation.y=.206*wave+.23*strike
      swordArm.upper.rotation.set(-.38*strike+.39*bow,.171*strike,.056*wave+.32*cast+.36*strike)
      swordArm.forearm.rotation.x=-.19*strike-.15*cast
      hilt.rotation.x=.1+1.35*strike-.45*cast-.12*wave
      for(const {leg,joint,hind,s} of legs) {
        const stride=step*s*(hind?-1:1)
        const lift=pose==='walk'?Math.max(0,Math.cos(cycle)*s*(hind?-1:1)):0
        leg.rotation.x=.28*stride-(hind?-.08:.35)*lift-.29*strike*(hind?0:s>0?1:0)
        joint.rotation.x=(hind?-.36:.72)*lift
      }
      if(fall){
        floor.prime(pose,()=>{
          motion.rotation.z=1.52
          return ()=>{motion.rotation.z=fall*1.52}
        })
        floor.apply(pose,fall)
      }
    }
  })
  return root
}
