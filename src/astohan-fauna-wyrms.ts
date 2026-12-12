import { BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshStandardMaterial, Vector3, type Group } from 'three'
import { addAstohanJoint as pivot } from './astohan-figure-rig'
import { dusk, gold, hand, horn, ivory, sides, type Point } from './astohan-creature-sculpt'
import { animal, type Animal } from './astohan-fauna-motion'

type Palette = [shadow: string, scales: string, crest: string, belly: string, hornTip: string]
const snow: Palette=['#234265','#9bbcdf','#e2f5ff','#bde3ed','#6ce5ff']
const brass: Palette=['#603525','#b96c21','#ffd46a','#ffe8a6','#56302a']
const lake: Palette=['#11285d','#116aa0','#4bd9f7','#befff9','#c9eeff']
const ocean: Palette=['#18273a','#277075','#56be93','#e4bc6b','#ffe6ab']

/** Каждая ячейка перепонки натянута между лучами и вогнута на свободном краю. */
function fan(a: Animal, parent: Group, base: Point, ends: Point[], [shadow,scales,crest,belly]: Palette, size: number, rib: number) {
  const pos: number[]=[],colors: number[]=[],uv: number[]=[],indices: number[]=[]
  const origin=new Vector3(...base)
  const n=7
  for(let i=0;i<ends.length;i++) {
    const end=new Vector3(...ends[i])
    const joint=origin.clone().lerp(end,.58)
    joint.y+=size*.08
    const radius=rib*(i===0?1.64:1)
    a.loft(parent,[[...base,radius,radius,shadow],[joint.x,joint.y,joint.z,radius*.61,radius*.58,crest],
      [...ends[i],.004,.003,belly]],9,.08)
    if(i===0)continue
    for(const face of [-1,1]) {
      const first=pos.length/3, prev=new Vector3(...ends[i-1])
      for(let j=0;j<=n;j++)for(let k=0;k<=n;k++){
        const along=j/n,across=k/n,fold=Math.sin(across*Math.PI)
        const v=prev.clone().lerp(end,across)
        v.lerpVectors(origin,v,along*(.97-.16*fold*along**3))
        v.y+=size*.08*(along<.58?along/.58:(1-along)/.42)
        v.z+=size*.083*fold*Math.sin(along*Math.PI)+face*.003
        pos.push(v.x,v.y,v.z)
        const pigment=new Color(shadow).lerp(new Color(scales),along).lerp(new Color(crest),fold*.28+along**8*.21)
        colors.push(pigment.r,pigment.g,pigment.b)
        uv.push(v.x*1.52,v.y*1.52)
        if(j*k===0)continue
        const d=first+j*(n+1)+k,b=d-n-1
        if(face===1)indices.push(d-1,b,d,b-1,b,d-1)
        else indices.push(d,b,d-1,d-1,b,b-1)
      }
    }
  }
  const geo=new BufferGeometry()
  geo.setAttribute('position',new Float32BufferAttribute(pos,3))
  geo.setAttribute('color',new Float32BufferAttribute(colors,3))
  geo.setAttribute('uv',new Float32BufferAttribute(uv,2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  parent.add(new Mesh(geo,new MeshStandardMaterial({vertexColors:true,roughness:.7,metalness:.06})))
}

function muzzle(a: Animal,p: Palette,at: Point,serpent=false) {
  const {body,loft,oval,spine}=a
  const [shadow,scales,crest,belly,tip]=p
  const head=pivot(body,'head',at)
  const jaw=pivot(head,'jaw',[0,-.083,.062])
  loft(head,[[0,.054,-.187,.159,.171,shadow],[0,.044,-.027,.276,.235,scales],
    [0,.032,.144,.257,.197,crest],[0,-.006,.257,.176,.124,scales],
    [0,-.033,.394,.156,.086,crest],[0,-.024,.488,.182,.098,scales],[0,-.041,.561,.124,.057,shadow]],14,.063)
  loft(jaw,[[0,.028,-.091,.204,.128,shadow],[0,-.051,.109,.203,.093,scales],
    [0,-.082,.275,.154,.073,belly],[0,-.08,.424,.141,.064,crest],[0,-.063,.479,.106,.039,shadow]],12,.128)
  oval(jaw,[0,-.031,.252],[.145,.052,.203],'#7e2334')
  for(const s of sides) {
    oval(head,[s*.194,.077,.196],[.093,.068,.071],dusk).rotation.z=s*.48
    oval(head,[s*.204,.076,.228],[.067,.037,.056],'eye').rotation.z=s*.48
    oval(head,[s*.209,.079,.28],[.01,.036,.014],dusk)
    loft(head,[[s*.113,.089,.242,.032,.029,shadow],[s*.188,.139,.201,.054,.054,crest],
      [s*.265,.183,.092,.049,.043,scales],[s*.338,.213,-.017,.002,.003,tip]],9,.19,[0,0,1])
    oval(head,[s*.097,.032,.509],[.037,.024,.044],shadow).rotation.x=.31
    for(let i=0;i<5;i++){
      const z=.209+i*.073,x=.186-.014*Math.min(i,3)
      const r=i===0||i===4?.03:.021
      spine(head,[s*x,-.063,z],[s*x,-.094,z+.004],[s*(x-.013),-.105-r*2.77,z-.018],r,belly,ivory)
    }
    for(let i=0;i<3;i++) {
      const x=.211+i*.014,y=.029-i*.067,z=.092-i*.052
      loft(head,[[s*(x-.044),y,z+.037,.082,.069,shadow],[s*(x+.021),y,z,.083,.061,scales],
        [s*(x+.112),y+.043,z-.141,.039,.037,crest],[s*(x+.147),y+.088,z-.239,.002,.001,tip]],9,.17)
    }
    if(!serpent) {
      const frost=p===snow
      loft(head,[[s*.132,.122,.042,.093,.092,shadow],[s*.186,.211,-.071,.096,.088,crest],
        [s*.231,.28,-.189,.071,.074,frost?scales:horn],[s*.275,frost?.312:.379,-.309,.047,.043,frost?crest:gold],
        [s*(frost?.297:.254),frost?.387:.537,-.466,.003,.004,tip]],11,.092)
      if(!frost)fan(a,head,[s*.177,.072,-.089],[[s*.341,.382,-.423],[s*.424,.279,-.458],
        [s*.476,.172,-.419],[s*.494,.031,-.424],[s*.434,-.105,-.392]],p,.36,.025)
      else spine(jaw,[s*.131,-.064,.035],[s*.182,-.159,.022],[s*.211,-.251,-.066],.061,scales,tip)
    }
  }
  if(p===snow) {
    for(let i=0;i<5;i++) {
      const z=.322-i*.117,y=.074+.183*Math.sin(i*.62)
      loft(head,[[0,y-.062,z,.067,.067,scales],[0,y+.021,z-.016,.057,.049,crest],
        [0,y+.105+i*.047,z-.092-i*.059,.004,.002,tip]],8,.18)
    }
  } else {
    loft(head,[[0,.068,.344,.033,.036,shadow],[0,.186,.209,.058,.068,crest],
      [0,.276,.018,.076,.087,scales],[0,.35,-.181,.041,.046,crest],[0,.361,-.348,.002,.001,tip]],10,.18)
  }
  return head
}

export function dragon(slug: string) {
  const frost=slug==='young-white-dragon',p=frost?snow:brass
  const [shadow,scales,crest,belly,tip]=p
  const a=animal(slug,.719,frost?'#00ceff':'#83ffbd',frost?.18:.37)
  const {body,loft,oval,spine}=a
  loft(body,[[0,.506,-.781,.179,.211,shadow],[0,.568,-.562,.369,.376,scales],
    [0,.591,-.192,.372,.38,crest],[0,.64,.119,.445,.453,scales],
    [0,.796,.363,.369,.389,crest],[0,1.016,.428,.27,.273,scales],
    [0,1.214,.435,.229,.218,shadow],[0,1.346,.521,.201,.216,scales]],16,.049)
  for(let i=0;i<7;i++) {
    const t=i/6,r=.287-.123*t,z=.509+.172*Math.sin(t*2.09)
    loft(body,[[0,.371+.132*i,z-.096,r*.72,.069,shadow],[0,.43+.132*i,z,r,.082,belly],
      [0,.481+.132*i,z+.019,r*.98,.067,crest],[0,.53+.132*i,z-.012,r*.83,.058,scales]],12,.092)
  }
  const head=muzzle(a,p,[0,1.351,.536])
  head.rotation.x=frost?.133:.013
  for(let i=0;i<7;i++) {
    const z=-.664+i*.146,y=.84+i*.066
    loft(body,[[0,y-.102,z,.096,.091,shadow],[0,y+.039,z-.044,.079,.068,scales],
      [0,y+.133,z-.144,.047,.039,crest],[0,y+.18,z-.224,.003,.003,tip]],9,.21)
  }
  for(const s of sides) {
    const wing=pivot(body,'wing-'+hand(s),[s*.238,.901,-.116])
    const palm: Point=[s*.573,.804,-.019]
    loft(wing,[[0,0,0,.148,.156,shadow],[s*.246,.193,-.218,.102,.113,scales],
      [s*.339,.285,-.349,.089,.106,crest],[s*.463,.554,-.177,.066,.074,scales],[...palm,.071,.073,crest]],12,.086)
    spine(wing,palm,[s*.594,.908,.005],[s*.528,.989,.071],.052,shadow,tip)
    const ends: Point[]=frost?[[s*.956,.816,-.468],[s*.943,.632,-.808],[s*.905,.238,-1.088],
      [s*.768,-.147,-1.094],[s*.419,-.426,-.913],[s*.077,-.243,-.485],[s*.01,0,-.021]]
      :[[s*.719,1.072,-.382],[s*.946,.871,-.682],[s*1.077,.488,-.817],[s*1.095,.087,-.926],
        [s*.921,-.176,-1.069],[s*.618,-.337,-.944],[s*.251,-.284,-.694],[s*.007,0,0]]
    fan(a,wing,palm,ends,p,.91,.047)
    for(const rear of [false,true]) {
      const leg=pivot(body,'leg-'+hand(s)+(rear?'-rear':'-front'),[s*(rear?.326:.306),.616,rear?-.491:.289])
      const r=rear?.189:.124,z=rear?.116:-.131
      loft(leg,[[0,.129,0,r*.68,r*.61,shadow],[s*.075,-.029,z*.37,r,r*1.11,scales],
        [s*.104,-.185,z,r*.895,r*.923,crest],[s*.094,-.326,-.115,.09,.092,shadow],
        [s*.097,-.456,-.033,.094,.1,scales],[s*.112,-.549,.036,.116,.131,crest]],11,.09)
      oval(leg,[s*.111,-.529,.089],[.144,.087,.189],scales)
      spine(leg,[s*.135,-.159,z],[s*.205,-.119,z-.053],[s*.267,-.051,z-.146],.06,scales,tip)
      for(let j=-1;j<=1;j++){
        const x=s*.112+j*.081
        oval(leg,[x,-.55,.222],[.061,.059,.091],crest)
        spine(leg,[x,-.542,.258],[x+j*.017,-.546,.317],[x+j*.033,-.614,.372],.044,shadow,ivory)
      }
    }
  }
  const tail=pivot(body,'tail',[0,.512,-.626])
  loft(tail,[[0,0,0,.239,.226,scales],[.04,-.079,-.267,.192,.204,crest],[.195,-.219,-.484,.16,.149,scales],
    [.509,-.309,-.606,.129,.117,shadow],[.808,-.338,-.472,.092,.094,crest],[.967,-.27,-.239,.068,.073,scales],
    [.951,-.099,.088,.045,.049,crest],[.876,.088,.232,.003,.002,tip]],13,.14)
  if(!frost)fan(a,tail,[.921,-.266,-.288],[[1.086,.072,-.162],[1.095,.122,.048],[.915,.147,.289],[.855,-.12,.277]],p,.25,.022)
  else for(let j=0;j<4;j++)spine(tail,[.963,-.269+.055*j,-.226+.09*j],[1.04,-.173+.052*j,-.22+.089*j],
    [1.124,-.112+.051*j,-.26+.096*j],.048,scales,tip)
  return a.finish(frost?.35:.49)
}

export function serpent(slug: string) {
  const magic=slug==='lake-serpent',p=magic?lake:ocean
  const [shadow,scales,crest,belly,tip]=p
  const a=animal(slug,.35,magic?'#86efff':'#fc8c15',.18)
  const {body,loft,oval,spine}=a
  const r=magic?.206:.291
  // Первый виток держит шею. Второй уходит в противоход к узкому плавнику.
  const path: Point[]=[[.008,.216,.139],[.412,.216,.394],[.68,.22,.232],[.747,.223,-.153],
    [.458,.224,-.49],[.01,.227,-.634],[-.424,.232,-.562],[-.713,.243,-.231],[-.729,.227,.157],
    [-.525,.209,.486],[-.18,.167,.671],[.271,.154,.745],[.647,.189,.681],[.909,.287,.448]]
  loft(body,path.map(([x,y,z],i)=>{
    const w=r*(1.24-i*.064)
    return [x,y,z,w,w,i%3===0?scales:i%3===1?crest:shadow]
  }),15,.066,[0,1,0])
  for(let i=1;i<path.length-1;i++) {
    const [x,y,z]=path[i],h=r*(1.21-i*.064)
    loft(body,[[x,y+h*.63,z,h*.42,h*.46,shadow],[x,y+h,z,h*.33,h*.32,scales],
      [x+.052,y+h*1.41,z-.106,.004,.003,crest]],8,.078)
  }
  const tail=pivot(body,'tail',[.912,.284,.45])
  loft(tail,[[0,0,0,.112,.111,shadow],[.087,.131,-.251,.096,.091,scales],
    [.094,.364,-.443,.067,.067,crest],[.121,.537,-.545,.025,.02,tip]],12)
  fan(a,tail,[.095,.378,-.454],[[.129,.75,-.463],[.132,.623,-.694],[.126,.454,-.887],[.136,.206,-.792]],p,.26,.025)
  const neck=pivot(body,'segment-1',[0,.196,.134])
  const h=magic?1.557:1.291
  loft(neck,[[0,0,0,r,r,shadow],[-.114,h*.193,.097,r*1.19,r*1.13,scales],[-.185,h*.389,.078,r*1.04,r*1.03,crest],
    [-.182,h*.573,-.143,r*.9,r*.92,scales],[-.059,h*.78,-.205,r*.804,r*.81,shadow],
    [.01,h*.93,-.117,.174,.179,scales],[0,h,.046,.179,.182,crest]],16,.077)
  for(let i=0;i<8;i++) {
    const t=i*.092+.18,x=-.124+.097*Math.cos((t+.1)*Math.PI*2),z=(.148+r*.89)-.327*Math.sin((t-.18)*2.735)**2
    const width=r*(.81-.251*t)
    loft(neck,[[x,h*t-.085,z-.067,width*.82,.061,shadow],[x,h*t,z,width,.061,belly],
      [x,h*t+.078,z-.027,width*.92,.065,crest]],11,.134)
    if(!magic) spine(neck,[x,h*t,z-r*1.53],[x,h*t+.04,z-r*1.96],[x,h*t+.191,z-r*2.35],.089,scales,tip)
  }
  const head=muzzle({...a,body:neck},p,[0,h,.034],true)
  head.rotation.x=.175
  for(const s of sides) {
    const fin=pivot(head,'fin-'+hand(s),[s*.139,.027,-.058])
    fan(a,fin,[0,0,0],magic?[[s*.127,.502,-.21],[s*.288,.387,-.344],[s*.497,.181,-.346],
      [s*.563,-.019,-.331],[s*.535,-.28,-.218],[s*.341,-.525,-.068],[s*.164,-.636,.006]]
      :[[s*.212,.233,-.296],[s*.405,.143,-.338],[s*.451,-.095,-.32],[s*.348,-.349,-.136]],p,.47,.029)
    if(magic) {
      for(let j=0;j<3;j++)oval(fin,[s*(.237+j*.065),.136-j*.103,-.183],[.042,.044,.026],'eye')
      const whisker=pivot(head,'whisker-'+hand(s),[s*.123,-.036,.395])
      loft(whisker,[[0,0,0,.031,.028,belly],[s*.149,-.123,.059,.025,.027,crest],
        [s*.259,-.363,.062,.019,.017,belly],[s*.372,-.524,-.053,.009,.01,crest],
        [s*.427,-.782,-.036,.003,.003,belly]],8)
      oval(whisker,[s*.426,-.781,-.037],[.024,.034,.026],'eye')
    } else {
      loft(head,[[s*.159,.176,-.04,.103,.086,horn],[s*.225,.283,-.141,.089,.092,ivory],
        [s*.27,.371,-.298,.062,.059,gold],[s*.344,.439,-.563,.002,.001,tip]],11)
      spine(head,[s*.174,-.086,.375],[s*.176,-.199,.391],[s*.135,-.307,.321],.045,horn,ivory)
    }
  }
  return a.finish(magic?.42:.87)
}
