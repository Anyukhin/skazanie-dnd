import type { Group } from 'three'
import { addAstohanJoint as pivot } from './astohan-figure-rig'
import { dusk, gold, hand, horn, ivory, sides } from './astohan-creature-sculpt'
import { animal, type Animal } from './astohan-fauna-motion'

type Coat = [dark: string, mid: string, light: string]
type Leg = [x: number, y: number, z: number, radius: number]
const ink='#170f1b', bone='#ffeed6'

function feet(a: Animal, [dark,mid,light]: Coat, front: Leg, rear: Leg, style: 'claw'|'hoof'|'column'|'paw') {
  for(const s of sides) for(const [row,[x,y,z,r]] of [['front',front],['rear',rear]] as const) {
    const leg=pivot(a.body,'leg-'+hand(s)+'-'+row,[s*x,y,z])
    const bent=row==='rear', k=style==='column'?.84:style==='hoof'?.53:.68
    const knee=bent?r*.89:-r*.31, ankle=bent?-r*.63:r*.18
    a.loft(leg,[[0,r*.98,0,r*.27,r*.33,mid],[0,r*.36,0,r*.98,r*1.12,light],
      [0,-y*.12,knee*.41,r*1.13,r*1.29,mid],[0,-y*.37,knee,r*.89,r*.92,mid],
      [0,-y*.57,ankle,r*k,r*(k+.12),dark],[0,-y*.68,ankle,r*k,r*k,mid],
      [0,-y+r*.57,0,r*k*.94,r*k,light],[0,-y+r*.22,0,r*k*.88,r*k,dark]],12,0,[1,0,0],[0,-1,0])
    if(style==='hoof') {
      for(const q of sides) a.loft(leg,[[q*r*.26,-y+r*.64,0,r*.24,r*.46,dark],
        [q*r*.29,-y+r*.31,r*.21,r*.31,r*.68,ink],[q*r*.33,-y,r*.29,r*.31,r*.79,dark]],9,0,[1,0,0],[0,-1,0])
    } else {
      a.oval(leg,[0,-y+r*.386,r*.318],[r*.89,r*.386,r*1.11],mid)
      for(const q of [-1,0,1]) {
        const d=q===0?1.07:.91
        a.oval(leg,[q*r*.47,-y+r*.244,r*d],[r*.33,r*.24,r*.42],style==='column'?horn:light)
        if(style!=='column') a.spine(leg,[q*r*.51,-y+r*.25,r*(d+.19)],[q*r*.58,-y+r*.195,r*(d+.46)],
          [q*r*.61,-y+r*.051,r*(d+.73)],r*.144,dark,ivory)
      }
    }
  }
}

function eyes({oval,loft}: Animal,head: Group,x: number,y: number,z: number,r: number,color: string) {
  for(const s of sides) {
    oval(head,[s*x,y,z],[r*1.49,r*1.17,r],ink).rotation.z=s*.21
    oval(head,[s*(x+.009),y,z+r*.56],[r*1.07,r*.627,r*.72],'eye').rotation.z=s*.22
    oval(head,[s*(x+.01),y,z+r*1.27],[r*.205,r*.58,r*.147],dusk)
    oval(head,[s*x-r*.21,y+r*.25,z+r*1.38],[r*.123,r*.136,r*.12],bone)
    loft(head,[[s*(x-r*1.51),y+r*.057,z+r*.716,r*.29,r*.42,color],
      [s*x,y+r*.934,z+r*.58,r*.889,r*.642,color],[s*(x+r*1.64),y+r*1.6,z-r,.006,.003,color]],9,.12,[0,0,1])
  }
}

function mammoth() {
  const coat: Coat=['#422523','#74402a','#ad6739']
  const [dark,mid,light]=coat
  const a=animal('mammoth',1.04,'#ff912a')
  const {body,loft,oval}=a
  loft(body,[[0,.95,-.974,.157,.21,dark],[0,1.04,-.78,.51,.49,mid],[0,1.108,-.317,.657,.636,mid],
    [0,1.206,.224,.69,.698,light],[0,1.205,.563,.553,.627,mid],[0,1.18,.847,.326,.391,dark]],16,.057)
  feet(a,coat,[.413,.944,.472,.247],[.383,.868,-.562,.242],'column')
  const head=pivot(body,'head',[0,1.356,.641])
  loft(head,[[0,.012,-.205,.392,.451,dark],[0,.048,.072,.525,.592,mid],
    [0,.054,.299,.454,.54,light],[0,-.041,.51,.284,.351,mid],[0,-.148,.583,.21,.23,dark]],16)
  eyes(a,head,.288,-.063,.469,.071,dark)
  for(const s of sides) {
    const ear=pivot(head,'ear-'+hand(s),[s*.368,.144,.012])
    loft(ear,[[0,.081,0,.127,.212,dark],[s*.214,.084,-.014,.158,.332,mid],
      [s*.376,.027,-.091,.12,.337,dark],[s*.448,-.103,-.147,.038,.203,mid]],14,.03,[0,0,1])
    oval(ear,[s*.25,.008,.077],[.149,.238,.082],'#8b4936').rotation.z=-s*.51
    loft(head,[[s*.21,-.154,.319,.164,.177,mid],[s*.252,-.33,.532,.153,.143,horn],
      [s*.353,-.474,.686,.114,.122,ivory],[s*.557,-.523,.846,.09,.097,bone],
      [s*.719,-.43,.965,.078,.073,ivory],[s*.77,-.228,1.065,.054,.053,bone],
      [s*.725,.014,1.137,.029,.03,ivory],[s*.628,.166,1.144,.001,.001,bone]],14)
    for(let i=0;i<8;i++) {
      const t=i*.21
      loft(head,[[s*.23,.259-t*.15,.232,.119,.146,dark],[s*(.355+.048*Math.sin(i)),.187-t*.201,.366-i*.023,.122,.125,i%2?light:mid],
        [s*(.424+.068*Math.cos(i)),.083-t*.37,.342-i*.041,.007,.004,i%2?mid:dark]],7,.16)
    }
    for(let i=0;i<11;i++) for(let layer=0;layer<3;layer++) {
      const z=-.712+i*.128+.034*layer, phase=i*2.35+layer*7.7
      const x=s*(.657-.287*z*z+.058*z-.054*layer)
      const y=1.046+.153*z+.189*layer+.059*Math.cos(phase)
      const base=layer===2?light:mid, edge=layer?mid:dark
      loft(body,[[x*.62,y+.125,z,.123,.14,base],[x*.965,y-.023,z,.108,.142,base],
        [x*1.034,y-.19,z-.057,.087,.13,i%2?edge:base],
        [x*1.035,y-.435+.08*Math.sin(phase),z-.131,.003,.004,edge]],9,.125)
    }
    for(let i=0;i<9;i++) {
      const z=-.658+i*.138
      const h=1.748+.304*z-.24*z*z
      loft(body,[[s*.155,h-.164,z+.042,.146,.119,mid],[s*.276,h-.036,z,.153,.134,light],
        [s*.438,h-.153,z-.044,.133,.105,i%2?light:mid],[s*.582,h-.401+.066*Math.cos(i*2),z-.107,.006,.003,mid]],10,.086)
    }
  }
  for(let i=-3;i<=3;i++) {
    const x=i*.108,h=.593-.012*i*i
    loft(head,[[x*.65,h-.109,-.036,.123,.135,mid],[x*.86,h+.031,.111,.098,.139,light],[x,h+.027,.242,.112,.128,i%2?mid:light],
      [x,h-.096,.392,.094,.069,mid],[x-.048,h-.295+.057*Math.cos(i*3),.546,.002,.003,mid]],9,.12)
  }
  const trunk=pivot(head,'trunk-1',[0,-.129,.478])
  loft(trunk,[[0,.193,-.06,.168,.188,mid],[0,.048,.088,.201,.214,light],
    [0,-.147,.163,.16,.172,mid],[0,-.314,.194,.138,.136,light],[0,-.521,.224,.126,.118,mid]],14)
  const tip=pivot(trunk,'trunk-2',[0,-.477,.212])
  loft(tip,[[0,.021,0,.128,.122,mid],[0,-.188,.044,.116,.113,light],
    [-.043,-.336,.143,.098,.099,mid],[-.059,-.39,.272,.091,.088,light],
    [-.036,-.328,.394,.084,.085,mid],[.026,-.197,.427,.08,.086,light]],13)
  for(const s of sides)oval(tip,[.026+s*.032,-.194,.43],[.021,.021,.043],dark)
  for(let i=0;i<6;i++)oval(trunk,[0,-i*.082,.22+i*.009],[.14-i*.007,.017,.087],i%2?mid:dark)
  const tail=pivot(body,'tail',[0,1.15,-.826])
  loft(tail,[[0,0,0,.075,.069,mid],[0,-.249,-.196,.051,.041,light],[0,-.602,-.234,.043,.039,mid],
    [0,-.678,-.229,.089,.073,dark],[0,-.85,-.233,.001,.002,dark]],9)
  return a.finish(.32)
}

function elk() {
  const coat: Coat=['#241d32','#53373a','#946046']
  const [dark,mid,light]=coat
  const a=animal('giant-elk',1.121,'#93ffdf',.08)
  const {body, loft, oval}=a
  loft(body,[[0,1.131,-.803,.171,.221,light],[0,1.143,-.629,.34,.337,mid],[0,1.12,-.222,.309,.282,light],
    [0,1.14,.186,.381,.408,mid],[0,1.226,.413,.363,.421,dark],[0,1.307,.646,.211,.256,mid]],14)
  feet(a,coat,[.247,1.064,.363,.129],[.231,1.059,-.509,.158],'hoof')
  loft(body,[[0,1.192,.357,.351,.373,dark],[0,1.457,.522,.302,.327,mid],
    [0,1.641,.67,.243,.223,dark],[0,1.762,.774,.194,.189,light]],14,.109)
  const head=pivot(body,'head',[0,1.769,.721])
  loft(head,[[0,.034,-.096,.152,.162,mid],[0,.049,.112,.23,.241,light],[0,-.025,.261,.183,.182,mid],
    [0,-.126,.434,.148,.144,light],[0,-.169,.543,.173,.153,mid],[0,-.194,.612,.128,.106,dark]],14)
  eyes(a,head,.166,.019,.24,.055,dark)
  const jaw=pivot(head,'jaw',[0,-.144,.19])
  loft(jaw,[[0,.048,0,.113,.091,mid],[0,-.121,.195,.114,.088,dark],[0,-.142,.347,.101,.051,mid]],10)
  loft(head,[[0,-.1,.12,.097,.097,dark],[0,-.32,.194,.109,.089,dark],[0,-.536,.206,.003,.003,light]],10)
  for(const s of sides) {
    oval(head,[s*.087,-.134,.605],[.034,.022,.023],ink)
    loft(head,[[s*.153,.133,.024,.044,.061,dark],[s*.297,.167,-.053,.052,.11,light],
      [s*.463,.223,-.183,.003,.004,ivory]],9,.14,[0,0,1])
    // Широкая лопата рога с расходящимися зубцами и золотым основанием.
    loft(head,[[s*.116,.196,.091,.081,.072,dark],[s*.201,.31,.095,.073,.064,gold],
      [s*.438,.338,.065,.132,.066,horn],[s*.634,.44,.011,.228,.091,gold],
      [s*.807,.632,-.114,.242,.071,ivory],[s*.854,.795,-.166,.152,.044,bone],
      [s*.867,.874,-.202,.017,.009,bone]],14,.11,[0,0,1])
    for(let i=0;i<6;i++) {
      const t=i*.2,x=.48+.325*t,y=.354+.345*t,z=.17-.381*t
      loft(head,[[s*x,y,z,.082,.084,gold],[s*(x+.135),y+.096,z+.059,.066,.059,ivory],
        [s*(x+.243),y+.218,z+.083,.042,.034,bone],[s*(x+.224),y+.351,z+.064,.003,.002,'#b3ffea']],10)
    }
    loft(head,[[s*.251,.311,.105,.068,.074,horn],[s*.329,.403,.223,.058,.048,ivory],
      [s*.354,.588,.286,.034,.029,bone],[s*.315,.683,.272,.002,.001,'#88f2ec']],10)
    for(let i=0;i<5;i++) {
      const x=.29-i*.02,y=1.214+i*.094,z=.463+i*.052
      loft(body,[[s*x*.59,y+.11,z,.108,.122,mid],[s*x,y,z,.073,.092,i%2?light:mid],
        [s*(x+.066),y-.259,z+.1,.002,.004,dark]],7,.13)
      oval(body,[s*(.302+i*.012),1.211+Math.cos(i)*.068,-.254+i*.113],[.017,.026,.032],gold)
    }
  }
  const tail=pivot(body,'tail',[0,1.223,-.716])
  loft(tail,[[0,0,0,.08,.096,mid],[0,-.078,-.119,.092,.091,ivory],[0,-.222,-.139,.005,.006,bone]],9)
  return a.finish(.27)
}

function tiger() {
  const coat: Coat=['#321d24','#c95518','#ff9a3e']
  const [dark,mid,light]=coat
  const a=animal('tiger',.717,'#7bf8af')
  const {body,loft,oval}=a
  const outline: [number,number,number,number][]=[[-.877,.764,.096,.137],[-.691,.754,.311,.312],
    [-.435,.75,.326,.298],[-.168,.734,.285,.246],[.12,.752,.358,.342],[.418,.779,.379,.372],[.676,.84,.269,.274]]
  loft(body,outline.map(([z,y,w,h])=>[0,y,z,w,h,mid]),16,0,[1,0,0],[0,0,1])
  feet(a,coat,[.251,.686,.41,.157],[.244,.644,-.576,.155],'paw')
  oval(body,[0,.565,.212],[.278,.181,.476],bone)
  const head=pivot(body,'head',[0,.869,.632])
  loft(head,[[0,0,-.224,.248,.273,mid],[0,.05,.042,.343,.332,light],[0,.024,.216,.32,.281,mid],
    [0,-.019,.333,.232,.202,light],[0,-.073,.407,.162,.116,bone]],14)
  eyes(a,head,.172,.062,.331,.047,dark)
  const jaw=pivot(head,'jaw',[0,-.15,.16])
  loft(jaw,[[0,0,0,.207,.112,mid],[0,-.067,.142,.174,.098,bone],[0,-.066,.262,.127,.067,ivory]],11)
  oval(jaw,[0,-.023,.203],[.122,.048,.118],'#873b42')
  for(const s of sides) {
    for(let i=1;i<outline.length-1;i++) for(const shift of [0,.121]) {
      const [z,y,w,h]=outline[i],[,ny,nw,nh]=outline[i+1]
      const dZ=.039*Math.cos(i*3+shift*31), f=shift*3.86,d=w+(nw-w)*f,e=h+(nh-h)*f,b=y+(ny-y)*f
      loft(body,[[0,b+e,z+shift,.027,.014,ink],[s*d*.56,b+e*.848,z+shift+.019,.038,.033,dark],
        [s*d*.925,b+e*.448,z+shift-.014+dZ,.025,.023,ink],[s*d*.999,b-.012,z+shift+.035+dZ,.019,.016,dark],
        [s*d*.925,b-e*(.36+.116*Math.cos(i*2)),z+shift+.055+dZ,.003,.003,ink]],8,0,[0,0,1])
    }
    const ear=pivot(head,'ear-'+hand(s),[s*.232,.224,.017])
    oval(ear,[s*.042,.064,0],[.117,.138,.071],ink).rotation.z=-s*.48
    oval(ear,[s*.038,.062,.047],[.088,.1,.041],ivory)
    oval(ear,[s*.057,.091,-.058],[.046,.058,.021],bone)
    for(let i=0;i<5;i++) {
      const y=.123-.069*i
      loft(head,[[s*.158,y,.21,.091,.119,light],[s*.288,y-.016,.217,.092,.073,i%2?dark:ivory],
        [s*(.441-.013*i),y-.126,.122,.003,.003,i%2?ink:bone]],8,.17)
    }
    for(let i=0;i<3;i++) {
      const y=.19+i*.069,z=.283-.075*i
      loft(head,[[0,y,z+.012,.019,.016,ink],[s*.092,y+.027,z,.028,.021,dark],
        [s*.212,y-.012,z-.032,.009,.015,ink]],8,0,[0,0,1])
    }
    oval(head,[s*.111,-.114,.378],[.129,.098,.096],bone)
    for(let j=0;j<3;j++)oval(head,[s*(.089+.036*j),-.12+.012*j,.471-.007*j],[.009,.008,.008],dark)
    a.spine(head,[s*.154,-.148,.376],[s*.155,-.221,.393],[s*.142,-.28,.367],.041,ivory,bone)
    for(const row of ['front','rear']) {
      const leg=body.getObjectByName('rig-leg-'+hand(s)+'-'+row) as Group
      for(let j=0;j<3;j++) {
        const y=-j*.086,z=row==='rear'?.096:-.042
        loft(leg,[[s*.056,y,z-.159,.022,.026,dark],[s*.159,y+.022,z-.032,.034,.03,ink],
          [s*.123,y-.039,z+.105,.01,.007,dark]],7)
      }
    }
  }
  oval(head,[0,-.058,.464],[.09,.043,.039],ink)
  const tail=pivot(body,'tail',[0,.812,-.765])
  loft(tail,Array.from({length:19},(_,i)=>{
    const t=i/18
    return [.475*t*t,-.463*Math.sin(Math.PI*t)+.18*t,-.692*Math.sin(t*1.93),.071-.031*t,.072-.03*t,i%3===0||i>16?ink:light]
  }),10)
  oval(tail,[.475,.18,-.651],[.041,.039,.043],ink)
  return a.finish(.29)
}

function reptile(slug: string) {
  const croc=slug==='giant-crocodile'
  const coat: Coat=croc?['#1b3026','#486035','#94a856']:['#432b37','#804334','#bd6940']
  const [dark,mid,light]=coat
  const a=animal(slug,croc?.418:.706,'#ffb11f',.13)
  const { body,loft,oval,spine }=a
  const w=croc?.438:.701,h=croc?.331:.52,y=croc?.423:.687
  loft(body,[[0,y,-.985,w*.342,h*.475,dark],[0,y,-.786,w*.739,h*.763,mid],
    [0,y,-.403,w,h,light],[0,y,.126,w,h*.98,mid],[0,y,.57,w*.888,h*.891,light],
    [0,y,.811,w*.552,h*.632,mid]],16,.047)
  feet(a,coat,[w*.795,y,.518,croc?.14:.18],[w*.772,y,-.594,croc?.145:.193],'claw')
  for(let i=0;i<8;i++) {
    const z=-.832+i*.188, k=1-.33*z*z
    for(let j=-2;j<=2;j++) {
      const t=j*.421, x=w*k*t, b=y+h*k*Math.sqrt(1-t*t)
      const r=croc?.096:.141
      loft(body,[[x,b-.071,z-.134,r*.67,r*.42,dark],[x,b+.018,z-.047,r,r*.79,mid],
        [x,b+.011,z+.052,r*.93,r*.61,light],[x,b-.081,z+.113,r*.46,r*.28,dark]],8,croc?.57:.41)
      if(!croc&&Math.abs(j)===2)spine(body,[x,b,z],[x*1.249,b+.111,z-.085],[x*1.532,b+.198,z-.238],.113,mid,ivory)
    }
  }
  const head=pivot(body,'head',[0,y,.638])
  const jaw=pivot(head,'jaw',[0,-.104,.124])
  if(croc) {
    loft(head,[[0,.013,-.092,.241,.193,mid],[0,.013,.112,.329,.218,light],[0,-.011,.324,.299,.161,mid],
      [0,-.018,.628,.195,.093,light],[0,-.021,.891,.207,.091,mid],[0,.003,1.08,.23,.126,light],[0,-.028,1.186,.16,.069,mid]],16)
    loft(jaw,[[0,0,0,.247,.113,dark],[0,-.082,.334,.235,.082,horn],[0,-.098,.752,.179,.048,ivory],
      [0,-.081,.951,.195,.064,horn],[0,-.067,1.03,.143,.044,ivory]],12)
    oval(jaw,[0,-.068,.546],[.198,.053,.51],'#853c3e')
    for(const s of sides) {
      oval(head,[s*.206,.144,.231],[.12,.117,.148],mid)
      oval(head,[s*.118,.093,1.08],[.058,.029,.056],dark)
      for(let i=0;i<11;i++) {
        const z=.367+i*.076,x=.178+.105*(1-i*.11)**4
        const large=i===1||i===7||i===9
        spine(head,[s*x,-.069,z],[s*x,-.149,z+.009],[s*(x-.01),large?-.238:-.183,z],large?.034:.024,horn,bone)
        spine(jaw,[s*x,-.086,z-.09],[s*x,-.027,z-.091],[s*x,.029,z-.092],.019,horn,bone)
      }
    }
    eyes(a,head,.248,.164,.334,.058,dark)
  } else {
    loft(head,[[0,.054,-.138,.231,.277,dark],[0,.051,.041,.403,.322,mid],
      [0,-.037,.277,.318,.255,light],[0,-.118,.471,.229,.152,mid],[0,-.143,.587,.154,.118,horn]],12,.21)
    loft(jaw,[[0,-.011,0,.199,.127,dark],[0,-.139,.182,.171,.112,light],[0,-.142,.403,.135,.064,dark]],11)
    eyes(a,head,.275,-.016,.303,.054,mid)
    for(const s of sides) {
      spine(head,[s*.218,.129,.054],[s*.423,.19,.012],[s*.607,.281,-.149],.127,horn,bone)
      spine(head,[s*.263,-.092,.14],[s*.431,-.082,.115],[s*.526,-.124,-.031],.104,mid,bone)
      oval(head,[s*.1,-.078,.563],[.032,.033,.039],dark)
      for(let i=0;i<3;i++)oval(head,[s*(.083+i*.073),.293-.033*i,.058],[.091,.096,.138],i%2?horn:light)
    }
  }
  const tail=pivot(body,'tail',[0,y,-.743])
  const length=croc?1.771:1.336, delta=croc?.978:.801
  loft(tail,Array.from({length:11},(_,i)=>{
    const t=i/10,r=w*.618*(1-.964*t)
    return [delta*t*t,.126*t-.226*Math.sin(Math.PI*t),-length*Math.sin(t*1.417),r,r*.851,i%2?mid:light]
  }),12,.193)
  for(let i=1;i<9;i++){
    const t=i/10,r=w*.618*(1-.964*t),z=-length*Math.sin(t*1.417),b=.126*t-.226*Math.sin(Math.PI*t)+r*.67
    spine(tail,[delta*t*t,b,z],[delta*t*t,b+r*.38,z-.03],[delta*t*t,b+r*.74,z-.144],r*.268,mid,light)
  }
  if(!croc) {
    for(const s of sides) {
      oval(tail,[.743+s*.104,.089,-1.272],[.209,.208,.257],horn)
      spine(tail,[.743+s*.157,.077,-1.277],[.743+s*.25,.138,-1.318],[.743+s*.392,.149,-1.367],.099,horn,bone)
    }
    oval(tail,[.743,.189,-1.289],[.149,.169,.182],ivory)
  }
  return a.finish(.96)
}

export function quadruped(slug: string) {
  if(slug==='tiger')return tiger()
  if(slug==='mammoth')return mammoth()
  if(slug==='giant-elk')return elk()
  return reptile(slug)
}
