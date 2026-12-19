import { brass, cyan, dusk, gold, hand, ivory, pearl, pivot, sides, spirit, sun, teal } from './astohan-spirit-sculpt'

/** Демон-исполин стоит на раздвоенных копытах. Дьявольский дух держится в воздухе. */
export function demon(devil: boolean) {
  const { root, body, curve, loft, plume, iris, oval, limb, fang, rock } = spirit(devil ? '#ffa13c' : '#f8eb78',devil)
  const hide=devil ? '#a92c31' : '#623145', dark=devil ? '#521d30' : '#301a2a', hot=devil ? '#eb512e' : '#ac5437'
  const w = devil ? .214 : .361
  body.position.y=devil ? .821 : .682
  loft(body,[[0,-.116,0,w*.51,w*.44,hide],[0,.065,0,w*.673,w*.583,dark],
    [0,.284,.012,w*1.024,w*.71,hide],[0,.422,-.051,w*1.08,w*.693,hide],
    [0,.526,-.061,w*.535,w*.56,dark]],14,.17,[-1,0,0])
  const head=pivot(body,'head',[0,devil ? .592 : .461,devil ? .052 : .188])
  head.scale.setScalar(devil ? .792 : 1)
  loft(head,[[0,-.089,.042,.147,.122,dark],[0,.009,.05,.179,.168,hide],[0,.117,0,.209,.183,hide],
    [0,.218,-.036,.141,.129,dark],[0,.261,-.077,.071,.056,hot]],12,.196,[-1,0,0])
  const jaw=pivot(head,'jaw',[0,-.049,.059])
  oval(jaw,[0,-.057,.069],[.149,.066,.132],dark)
  oval(jaw,[0,-.04,.103],[.139,.027,.093],dusk)
  for (let j=-4;j<=4;j++) {
    fang(jaw,j*.027,-.062,.193-.002*j*j,.053+.002*j*j,.016)
    fang(head,j*.024,-.016,.205-.002*j*j,-.049,.015)
  }
  for (const s of sides) {
    iris(head,s*.076,.076,.174,.043,devil?'infernal':'hungry')
    plume(head,[s*.014,.084,.194],[s*.116,.16,.152],[s*.237,.207,.04],.043,dark,hot,dark,.673,[0,1,0])
    fang(jaw,s*.122,-.082,.139,.148,.037,s*.026)
    if (devil) {
      loft(head,[[s*.116,.132,-.039,.094,.084,dark],[s*.207,.274,-.091,.066,.062,brass],
        [s*.191,.445,-.134,.038,.033,dark],[s*.102,.619,-.034,.002,.001,sun]],10)
      const wing=pivot(body,'wing-'+hand(s),[s*.126,.349,-.091])
      loft(wing,[[0,-.061,0,.089,.059,dark],[s*.088,.103,-.063,.139,.032,hide],
        [s*.184,.281,-.129,.071,.024,hide],[s*.256,.371,-.144,.021,.014,hot]],8,.13)
      curve(wing,[[0,0,0,.069,.061,dark],[s*.253,.38,-.146,.053,.046,hide],
        [s*.544,.31,-.158,.048,.045,hide],[s*.836,.149,-.217,.002,.001,hot]],10)
      for (let i=0;i<6;i++) {
        const x=s*(.126+i*.128), y=-.358+i*.079,z=-.32-.042*Math.sin(i)
        loft(wing,[[s*.278,.376,-.141,.053,.031,dark],[x*.75+s*.117,.16+i*.011,-.194,.126,.024,hide],
          [x,y+.122,z,.102,.017,hot],[x+s*.047,y,z-.038,.001,.001,dark]],8,.11)
        limb(wing,[s*.273,.371,-.123],[x,y+.078,z+.012],.022,.013,dark,hide)
      }
      fang(wing,s*.25,.342,-.14,.176,.039,-s*.041)
    } else {
      curve(head,[[s*.137,.152,-.041,.118,.098,hide],[s*.271,.243,-.024,.103,.071,brass],
        [s*.337,.141,.039,.079,.063,gold],[s*.344,.011,.158,.044,.047,ivory],
        [s*.278,-.014,.269,.029,.026,gold],[s*.195,.051,.303,.001,.001,ivory]],11,.16,[0,0,1])
    }
    oval(body,[s*w*.429,.312,w*.516],[w*.558,.133,w*.32],hide)
    for (let i=0;i<3;i++) {
      const y=.188-i*.079
      rock(body,[s*w*.213,y,w*(.651-i*.041)],[w*.25,.055,.047],i%2 ? hide : hot)
    }
    const leg=pivot(body,hand(s)+'Leg',[s*w*.372,-.039,0])
    leg.rotation.x=devil ? .216+s*.443 : 0
    const radius=devil ? .081 : .13
    curve(leg,[[0,.039,0,radius,radius,hide],[s*.083,-.163,.086,radius*1.14,radius,hide],
      [s*.118,-.266,.128,radius*.739,radius*.81,dark],[s*.14,-.441,-.041,radius*.637,radius*.67,hide],
      [s*.161,-.557,.041,radius*.63,radius*.67,dark]],10)
    rock(leg,[s*.118,-.26,.19],[radius*.772,radius*.783,radius*.53],hot)
    for (const j of sides) {
      const x=s*.163+j*radius*.399
      curve(leg,[[x,-.514,.039,radius*.381,.053,dark],[x,-.578,.071,radius*.477,.099,dusk],
        [x,-.644,.089,radius*.43,.116,brass]],8)
    }
    const arm=pivot(body,hand(s)+'Arm',[s*w,.356,0])
    arm.rotation.z=s*(devil ? .677 : .465)
    arm.rotation.x=devil ? -.251 : -.124
    const r=devil ? .079 : .147
    oval(arm,[0,0,0],[r*1.28,r*1.39,r*1.23],hide)
    for (let i=0;i<4;i++) {
      const x=s*(i*.046),y=r*.65-i*.022
      loft(arm,[[x*.64,y,-.021,.053,.056,dark],[x+.043*s,y+.096,-.059,.031,.028,brass],
        [x+s*.131,y+.185,-.133,.001,.001,ivory]],8)
    }
    limb(arm,[0,0,0],[0,-.353,0],r,r*.657,hide,dark)
    const forearm=pivot(arm,hand(s)+'Forearm',[0,-.31,0])
    forearm.rotation.x=devil ? -1.13 : -.517
    loft(forearm,[[0,0,0,r*.66,r*.77,dark],[0,-.144,0,r*1.069,r,hide],
      [0,-.279,0,r*.772,r*.73,dark],[0,-.391,.019,r,r*.79,hide]],10)
    for (let j=-2;j<=2;j++) {
      const x=j*r*.34
      loft(forearm,[[x,-.344,.021,r*.234,r*.221,hide],[x*1.44,-.455,.041,r*.207,r*.179,dark],
        [x*1.41,-.534,.083,r*.121,r*.126,gold],[x*1.14,-.577,.166,.003,.003,ivory]],7)
    }
  }
  const tail=pivot(body,'tail',[0,.021,-.077])
  curve(tail,[[0,0,0,.077,.079,dark],[.103,-.264,-.369,.059,.048,hide],
    [.425,-.381,-.511,.043,.039,hide],[.677,-.283,-.464,.038,.034,dark],
    [.781,-.039,-.363,.022,.021,hot]],10)
  plume(tail,[.749,-.107,-.396],[.794,-.01,-.343],[.767,.177,-.273],.089,dark,hot,dark,.48)
  return root
}

/** Змеевидный дракон. Кольцо хвоста сужается, гребень следует за изгибом спины. */
export function draconicSpirit() {
  const { root, body, curve, loft, plume, iris, oval, fang, gem } = spirit('#fff695')
  const jade='#178779', pine='#105161'
  body.position.y=.719
  const path: Parameters<typeof loft>[1]=[]
  for (let i=0;i<=26;i++) {
    const k=i/26, t=k*Math.PI*3.1, x=.456*Math.sin(t+.213), y=k*1.097-.586, z=.267*Math.cos(t)
    const w=.026+.126*k
    path.push([x,y,z,w,w,i%3 ? jade : teal])
    if (i<26) {
      plume(body,[x,y,z-w*.59],[x-.048,y+.039,z-w*1.528],[x-.073,y+.115,z-w*2.16],w*.37,pine,cyan,sun,.733)
      for (const s of sides) {
        const scale = oval(body,[x+s*w*.339,y-.012,z+w*.721],[w*.586,w*.409,w*.337],i%3 ? jade : teal)
        scale.rotation.z = s*.34
        scale.rotation.y = s*.32
      }
      oval(body,[x,y-.038,z+w*.839],[w*.432,w*.296,w*.261],i%2 ? sun : gold)
    }
  }
  loft(body,path,14,.123)
  const [x,y,z]=path[26]
  const head=pivot(body,'head',[x,y,z+.065])
  head.rotation.y=.287
  loft(head,[[0,-.072,-.145,.112,.147,pine],[0,.009,0,.207,.202,jade],
    [0,.013,.141,.164,.147,teal],[0,-.039,.274,.109,.081,jade],[0,-.042,.388,.133,.079,pine]],12,.163)
  const jaw=pivot(head,'jaw',[0,-.086,.072])
  loft(jaw,[[0,0,0,.104,.056,jade],[0,-.057,.137,.126,.063,gold],
    [0,-.038,.311,.097,.044,ivory]],10)
  for (const s of sides) {
    iris(head,s*.11,.049,.18,.045,'drake')
    plume(head,[s*.044,.071,.223],[s*.129,.123,.155],[s*.218,.129,.027],.031,pine,jade,sun,.761,[0,1,0])
    oval(head,[s*.066,-.013,.387],[.036,.021,.021],dusk)
    loft(head,[[s*.096,.119,-.011,.063,.071,brass],[s*.191,.247,-.149,.042,.043,gold],
      [s*.238,.316,-.259,.029,.027,sun],[s*.184,.432,-.336,.002,.001,ivory]],9)
    for (let i=0;i<6;i++) {
      plume(head,[s*.073,.087-i*.041,.091],[s*.204,.137-i*.051,-.041],[s*.332,.188-i*.061,-.237],
        .053,pine,i%2 ? cyan : jade,pearl,.56,[0,1,0])
      fang(head,s*.092,-.069,.214+i*.031,-.052,.017)
      fang(jaw,s*.083,-.033,.137+i*.028,.045,.014)
    }
    const whisker=pivot(head,'tail-whisker-'+hand(s),[s*.084,-.056,.304])
    curve(whisker,[[0,0,0,.019,.018,brass],[s*.201,-.047,.098,.017,.016,sun],
      [s*.368,-.196,.024,.011,.011,ivory],[s*.484,-.158,-.123,.003,.003,sun]],8)
    for (const i of [9,20]) {
      const [u,v,w]=path[i]
      const arm=pivot(body,hand(s)+(i===9 ? 'Leg' : 'Arm'),[u+s*.071,v,w])
      loft(arm,[[0,0,0,.069,.068,jade],[s*.134,-.104,.011,.057,.063,pine],
        [s*.151,-.13,.176,.05,.046,jade]],9)
      for (let j=-1;j<2;j++) fang(arm,s*.147+j*.036,-.119,.191,-.101,.027,s*.016)
    }
  }
  gem(head,[0,.143,.157],.041)
  return root
}
