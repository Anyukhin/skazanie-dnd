import { anatomy, dusk, gold, hand, ivory, leather, mount, pivot, sides, steel, type Point } from './astohan-monster-anatomy'

/** Голем с разными донорскими руками, медными скобами и швами на стыках. */
export function fleshGolem() {
  const {root,oval,loft,limb,rock,ring,block,girdle,arm} = anatomy('flesh-golem','#8df5ca')
  const dead='#909876', pale='#bab08b', bruise='#715968', scar='#5c2633'
  const body=pivot(root,'torso',[0,.675,0])
  loft(body, [[0,-.116,0,.257,.231,bruise],[0,.128,.021,.327,.265,dead],
    [0,.374,.024,.414,.272,pale],[0,.582,.033,.518,.314,dead],
    [0,.721,0,.51,.236,dead],[0,.793,-.016,.303,.205,bruise]],16)
  girdle(body,.344,.284,steel,leather,.21)
  function seam(parent: typeof root, path: Point[]) {
    for(let i=1;i<path.length;i++){
      const [x,y,z]=path[i]
      limb(parent,path[i-1],path[i],.016,.014,scar)
      limb(parent,[x-.034,y+.017,z],[x+.035,y-.024,z],.011,.011,dusk,leather,7)
    }
  }
  seam(body, [[.084,.72,.272],[.052,.634,.337],[.017,.56,.342],[.035,.467,.329],
    [.006,.381,.302],[-.045,.306,.292],[-.036,.22,.297],[-.068,.143,.286],[-.057,.059,.289]])
  const head=pivot(body,'head',[.023,.739,.227])
  head.rotation.z=-.172
  loft(head, [[0,-.124,.083,.162,.148,bruise],[0,.044,.036,.198,.164,dead],
    [0,.255,-.011,.19,.172,pale],[0,.307,-.015,.169,.151,dead],[0,.327,-.02,.12,.116,bruise]],12)
  seam(head, [[-.04,.316,.113],[-.018,.261,.159],[.02,.206,.167],[.027,.158,.181]])
  rock(head,[0,.021,.199],[.057,.079,.068],pale)
  const jaw=pivot(head,'jaw',[0,-.052,.087])
  block(jaw,[.012,-.066,.062],[.277,.119,.162],bruise)
  oval(jaw,[0,-.048,.133],[.152,.073,.043],dead)
  limb(jaw,[-.112,.004,.161],[.123,-.023,.164],.015,.012,scar)
  for(let n=0;n<5;n++) limb(jaw,[-.092+n*.046,.016-n*.003,.17],[-.082+n*.045,-.032-n*.002,.161],.009,.008,dusk)
  for(const s of sides) {
    const patch=s<0?bruise:dead
    oval(head,[s*.093,.087,.164],[.074,.042,.026],dusk)
    oval(head,[s*.086,.083,.183],[.024,.021,.019],s<0?'eye':ivory)
    rock(head,[s*.094,.14,.149],[.12,.044,.064],patch).rotation.z=s*.199
    oval(head,[s*.186,.027,.02],[.037,.067,.039],patch)
    limb(head,[s*.146,-.07,.04],[s*.263,-.07,.04],.029,.032,steel)
    limb(head,[s*.227,-.07,.04],[s*.276,-.07,.04],.056,.055,gold,steel,6)
    oval(body,[s*.248,.535,.237],[.216,.164,.099],s<0?dead:bruise)
    const leg=pivot(root,hand(s)+'Leg',[s*.172,.661,0])
    loft(leg, [[0,0,0,.179,.182,leather],[s*.055,-.215,.063,.149,.158,dusk],
      [s*.079,-.299,.079,.124,.136,patch],[s*.091,-.405,.009,.137,.134,patch],
      [s*.105,-.568,.023,.094,.108,dead]],12)
    limb(leg,[s*.084,-.359,.041],[s*.095,-.426,.015],.151,.147,leather,scar)
    oval(leg,[s*.111,-.566,.089],[.144,.094,.211],patch)
    for(let j=-1;j<=2;j++) oval(leg,[s*(.077+j*.065),-.606,.242-.019*Math.abs(j)],[.044,.056,.078],pale)
    const parts=arm(body,s,[s*.455,.602,.025],s<0?1.54:1.26,patch,s<0?dead:bruise,pale,true)
    parts.arm.rotation.z=s*(s<0?.149:.289)
    parts.arm.rotation.x=s<0?.217:-.591
    limb(parts.arm,[s*.052,-.149,-.021],[s*.094,-.213,-.026],.145,.136,scar,bruise)
    for(let j=0;j<7;j++){
      const a=j*2*Math.PI/7, x=Math.sin(a)*.143, z=Math.cos(a)*.142
      limb(parts.arm,[s*.052+x,-.142,-.021+z],[s*.094+x,-.221,-.026+z],.013,.009,dusk)
    }
    for(let i=0;i<2;i++){
      const cuff=mount(parts.fore,[0,-.156-i*.048,.133+i*.044])
      cuff.rotation.x=-.742
      limb(cuff,[0,.025,0],[0,-.022,0],.118,.114,i?steel:leather)
      if(!i)ring(cuff,[s*.114,0,0],.052)
    }
    if(s<0){
      const lock=mount(parts.arm,[0,.041,0])
      lock.rotation.z=.273
      for(let j=0;j<3;j++) rock(lock,[s*.03,-j*.059,0],[.187,.118,.181],j===1?gold:steel)
    }
  }
  return root
}

/** Лемур стекает складками в широкую подошву. Плечи тянутся из массы, ног у него нет. */
export function lemure() {
  const {root,loft,oval,limb,iris,fang,tuft} = anatomy('lemure','#ff9d27')
  const fat='#c87853', shade='#8f383b', flesh='#e9a364', tar='#4c2133'
  const body=pivot(root,'torso',[0,.241,0])
  loft(body, [[0,-.239,0,.484,.454,tar],[-.069,-.183,0,.551,.447,shade],
    [-.109,.021,0,.472,.401,fat],[.027,.174,-.038,.386,.362,shade],
    [.057,.314,-.072,.434,.322,fat],[.073,.441,-.038,.351,.244,fat],[.081,.551,.041,.19,.17,shade]],16,0,[1,0,0],[0,1,0])
  for(let j=0;j<13;j++){
    const t=j*Math.PI*2/13,x=Math.sin(t),z=Math.cos(t)
    const lobe=mount(body,[x*.424-.043,-.232,z*.386])
    lobe.rotation.y=t
    const h=.14+.117*Math.cos(3*t)**2
    loft(lobe, [[0,0,.024,.182,.239,tar],[0,.051,.035,.191,.237,shade],
      [0,h*.65,0,.134,.161,fat],[0,h,-.072,.107,.099,flesh],[0,h+.086,-.143,.031,.042,shade]],10,0,[1,0,0],[0,1,0])
    if(j%2)oval(lobe,[0,.11,.14],[.048,.049,.043],flesh)
  }
  const head=pivot(body,'head',[.059,.405,.163])
  head.rotation.z=-.247
  oval(head,[0,.07,0],[.257,.246,.225],fat)
  oval(head,[0,-.041,.17],[.15,.152,.089],tar)
  oval(head,[0,-.087,.209],[.094,.088,.046],'#ad3f41')
  const jaw=pivot(head,'jaw',[0,-.047,.062])
  oval(jaw,[0,-.154,.093],[.196,.069,.099],flesh)
  for(const s of sides){
    iris(head,s*.119,.115,.186,.047,'drowned')
    tuft(head,[s*.043,.177,.196],[s*.225,.092,.096],.049,flesh,shade,.03)
    for(let i=0;i<3;i++) {
      const x=s*(.038+i*.034)
      fang(head,x,.03-.019*i,.241-.009*i,-.058-i*.009,.019)
      tuft(head,[s*(.162+i*.037),.067,.169-i*.042],[s*(.163+i*.052),-.331-i*.053,.194-i*.016],.073,fat,shade,.039)
      oval(body,[s*.233,.016+i*.082,.28],[.15,.062,.105],i===1?fat:shade).rotation.z=s*.37
    }
    const arm=pivot(body,hand(s)+'Arm',[s*.326,.292,0])
    arm.rotation.z=s*(s<0?.136:.529)
    loft(arm, [[0,0,0,.159,.178,fat],[s*.162,-.111,.048,.122,.129,flesh],
      [s*.227,-.228,.114,.112,.141,fat],[s*.203,-.171,.251,.091,.102,shade],
      [s*.182,-.132,.341,.074,.071,fat]],12)
    const palm=mount(arm,[s*.182,-.13,.345])
    palm.rotation.x=s<0?-.51:.641
    oval(palm,[0,.052,.045],[.104,.126,.069],fat)
    for(let j=-1;j<=1;j++){
      const x=.067*j
      loft(palm, [[x,.116,.037,.039,.037,fat],[x*1.41,.201,.031,.032,.029,flesh],
        [x*1.66,.319-Math.abs(j)*.04,.086,.023,.02,shade],
        [x*1.44,.333-Math.abs(j)*.039,.143,.003,.003,ivory]],8)
    }
    limb(palm,[-s*.073,.054,.041],[-s*.166,.104,.134],.04,.022,flesh)
    for(let j=0;j<4;j++) oval(arm,[s*.161,-.015-j*.03,.082-j*.041],[.043,.056,.052],j%2?flesh:shade)
  }
  return root
}
