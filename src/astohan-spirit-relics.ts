import { brass, cobalt, cyan, dusk, gold, hand, ivory, night, pearl, pivot, rose, sides, spirit, sun, teal } from './astohan-spirit-sculpt'

/** Солнечный клинок с раздвоенной гардой и парящим навершием. */
export function divineBlade() {
  const { root, body, loft, limb, ring, gem, plume, oval } = spirit('#ffd97b',true,.54)
  body.position.y = .47
  body.rotation.z = -.22
  loft(body, [[0,0,0,.064,.043,brass],[0,.14,0,.142,.054,sun],[0,.23,0,.11,.041,ivory],
    [0,.83,0,.079,.03,pearl],[0,1.08,0,.002,.001,sun]], 8, .63, [-1,0,0])
  for (const s of sides) {
    plume(body,[0,.02,0],[s*.23,.092,0],[s*.337,.251,0],.056,brass,sun,ivory,.63,[0,1,0])
    plume(body,[0,.026,0],[s*.164,.015,0],[s*.28,.076,0],.032,brass,gold,sun,.62,[0,1,0])
    limb(body,[0,.19,s*.084],[0,.928,s*.028],.017,.003,brass,sun)
    gem(body,[0,.113,s*.091],.061)
    for (let i=0;i<4;i++) {
      const t = i*.113
      oval(body,[0,.267+t,s*(.064-t*.041)],[.032-t*.028,.014,.011],'eye')
    }
  }
  limb(body,[0,0,0],[0,-.31,0],.036,.032,night,cobalt)
  for (let i=0;i<8;i++) ring(body,[0,-.074-i*.032,0],.034,.006,gold,true)
  ring(body,[0,-.35,0],.065,.017,sun)
  gem(body,[0,-.35,0],.031)
  const halo = pivot(body,'swirl-sun',[0,.106,-.079])
  ring(halo,[0,0,0],.192,.009,sun)
  for (let i=0;i<16;i++) {
    const t = i*Math.PI/8, x = Math.sin(t), y = Math.cos(t), r = i%2 ? .236 : .29
    limb(halo,[x*.19,y*.19,0],[x*r,y*r,0],.014,.001,gold,ivory)
  }
  return root
}

/** Пляшущая театральная маска с завитками цветного дыма. */
export function mirage() {
  const { root, body, curve, loft, iris, oval, plume, gem, limb } = spirit('#ff82dc')
  const mask = pivot(body,'head',[0,.82,0])
  mask.rotation.z = -.17
  const irisBlue = '#7043ae', violet = '#422b69'
  loft(mask,[[0,-.351,.093,.027,.039,gold],[0,-.216,.056,.152,.135,ivory],[0,-.043,.044,.238,.161,pearl],
    [0,.094,0,.258,.174,ivory],[0,.23,-.032,.22,.141,sun],[0,.321,-.074,.042,.083,rose]],16,.1,[-1,0,0])
  loft(mask,[[0,-.106,.227,.061,.031,brass],[0,-.077,.272,.048,.045,ivory],[0,.132,.136,.017,.024,sun]],8)
  for (const s of sides) {
    iris(mask,s*.111,.026,.171,.067,.36)
    plume(mask,[s*.033,.07,.195],[s*.149,.137,.157],[s*.324,.23,.011],.037,dusk,violet,rose,.6,[0,1,0])
    limb(mask,[0,-.193,.205],[s*.122,-.133,.182],.014,.006,dusk,rose)
    gem(mask,[s*.209,-.104,.126],.026,rose)
    for (let i=0;i<4;i++) {
      const x = s*(.08+i*.108)
      plume(mask,[s*.125,.173-i*.036,0],[x,.441-i*.056,-.055],
        [x*1.41,.7-i*.106,-.221],.099,violet,i%2 ? rose : irisBlue,i%2 ? sun : cyan)
      gem(mask,[x,.445-i*.057,-.016],.039)
    }
    const smoke = pivot(mask,'tail-'+hand(s),[s*.211,-.014,-.062])
    curve(smoke,[[0,0,0,.094,.084,violet],[s*.176,-.114,-.106,.117,.077,irisBlue],
      [s*.144,-.304,-.18,.096,.081,rose],[-s*.127,-.456,-.13,.076,.044,irisBlue],
      [-s*.314,-.559,.02,.046,.039,cyan],[-s*.292,-.771,.126,.001,.001,pearl]],12,.34,[0,0,1])
    for (let i=0;i<5;i++) oval(smoke,[s*(.226-.078*i),-.17-i*.102,.036],[.022,.032,.019],i%2 ? sun : 'eye')
  }
  gem(mask,[0,.21,.122],.067)
  return root
}

/** Астролябия. Радужка остаётся отдельной от наклонённых орбит. */
export function arcaneEye() {
  const { root, body, oval, ring, limb, gem, plume } = spirit('#33e4fa',true,.35)
  body.position.y = .63
  const eye = pivot(body,'head')
  oval(eye,[0,0,0],[.294,.282,.294],teal)
  oval(eye,[0,0,.073],[.289,.266,.231],pearl)
  oval(eye,[0,0,.255],[.17,.179,.064],night)
  oval(eye,[0,0,.279],[.15,.161,.051],cyan)
  for (let i=0;i<28;i++) {
    const t = i*Math.PI/14, x = Math.sin(t), y = Math.cos(t)
    limb(eye,[x*.07,y*.069,.326],[x*.143,y*.145,.298],.007,.012,i%2 ? cobalt : teal,night,6)
  }
  oval(eye,[0,0,.326],[.068,.108,.028],dusk)
  oval(eye,[-.043,.06,.354],[.022,.027,.017],'eye')
  ring(eye,[0,0,.16],.253,.017,sun)
  for (const s of sides) {
    const orbit = pivot(body,'swirl-'+hand(s))
    orbit.rotation.y = s*.587
    orbit.rotation.x = s*.32
    const radius = s>0 ? .458 : .411
    ring(orbit,[0,0,0],radius,.019,gold)
    ring(orbit,[0,0,0],radius+.046,.006,sun)
    for (let j=0;j<12;j++) {
      const t = Math.PI*j/6
      gem(orbit,[Math.sin(t)*radius,Math.cos(t)*radius,0],j%3 ? .019 : .042)
    }
    for (let i=0;i<5;i++) {
      const y = .37-.126*i
      plume(body,[s*.172,y*.49,-.072],[s*.409,y,-.132],[s*(.593-i*.051),y+.128,-.259],
        .056,brass,gold,sun,.4,[0,1,0])
    }
    gem(body,[0,s*.532,0],.071)
  }
  return root
}

/** Раскрытый фолиант машет переплётом. На срезе видны отдельные тетради. */
export function livingBook() {
  const { root, body, block, limb, oval, gem, plume } = spirit('#ffb050')
  body.position.y = .47
  body.rotation.set(-.227,.075,-.17)
  const hide = '#873332'
  limb(body,[0,-.342,0],[0,.342,0],.052,.052,brass,hide)
  for (const s of sides) {
    const cover = pivot(body,'wing-'+hand(s))
    cover.rotation.y = -s*.392
    block(cover,[s*.226,0,-.03],[.449,.682,.052],hide)
    for (let j=0;j<5;j++) {
      block(cover,[s*.217,0,.014+j*.019],[.404,.611,.018],j%2 ? '#c29863' : ivory)
    }
    for (const end of sides) {
      block(cover,[s*.229,end*.307,-.061],[.42,.022,.021],gold)
      block(cover,[s*(.214+end*.175),0,-.061],[.017,.612,.018],gold)
      block(cover,[s*.416,end*.303,-.014],[.075,.071,.091],sun)
      gem(cover,[s*.216,end*.22,.102],.028,rose)
    }
    for (let i=0;i<9;i++) {
      const y = .249-i*.059
      block(cover,[s*.231,y,.101],[.181+(i%3)*.039,.009,.006],i%4 ? brass : rose)
    }
    oval(cover,[s*.156,.017,.116],[.077,.052,.021],dusk).rotation.z = s*.26
    oval(cover,[s*.162,.018,.129],[.047,.031,.014],'eye')
    oval(cover,[s*.149,.021,.142],[.009,.028,.007],dusk)
    gem(cover,[s*.208,0,-.09],.107,teal)
    for (let i=0;i<3;i++) {
      const page = pivot(cover,'page-'+hand(s)+i,[s*.019,.209,.081])
      plume(page,[0,0,0],[s*(.148+i*.046),.094+i*.031,.117],[s*(.303+i*.047),.16+i*.071,.011],
        .05,brass,ivory,pearl,.112,[0,1,0])
    }
  }
  const bookmark = pivot(body,'tail',[.05,-.27,.063])
  plume(bookmark,[0,0,0],[.04,-.145,.01],[.139,-.289,-.108],.038,hide,rose,sun)
  return root
}

/** Рельеф головы дракона поверх изогнутого платинового поля. */
export function platinumShield() {
  const { root, body, loft, oval, plume, iris, gem, limb } = spirit('#89eaff',true,.59)
  body.position.y = .72
  body.rotation.y = -.147
  const silver = '#a6bfce'
  for (let j=0;j<3;j++) {
    const k=1-j*.098,z=.049*j, c=[silver,night,cobalt][j]
    loft(body,[[0,-.71*k,z,.009,.017,silver],[0,-.47*k,z,.25*k,.064,c],
      [0,-.19*k,z,.399*k,.085,c],[0,.332*k,z,.484*k,.086,c],[0,.418*k,z,.457*k,.077,c],
      [0,.461*k,z,.208*k,.087,c],[0,.614*k,z,.011,.024,pearl]],12,.45,[-1,0,0])
  }
  loft(body,[[0,-.217,.264,.05,.058,silver],[0,-.14,.271,.106,.064,pearl],
    [0,.017,.237,.091,.089,silver],[0,.141,.231,.176,.091,pearl],[0,.24,.209,.044,.064,silver]],9,.36,[-1,0,0])
  for (const s of sides) {
    iris(body,s*.071,.077,.302,.044)
    oval(body,[s*.048,-.139,.34],[.017,.013,.008],night)
    for (let i=0;i<5;i++) {
      plume(body,[s*.085,.084-.032*i,.201],[s*.229,.303-.087*i,.193],
        [s*(.402-i*.025),.46-i*.157,.144],.056,cobalt,silver,pearl)
    }
    loft(body,[[s*.108,.134,.238,.062,.047,silver],[s*.206,.309,.245,.046,.047,sun],
      [s*.133,.489,.233,.002,.003,pearl]],9)
    for (let j=0;j<5;j++) {
      const y=.306-j*.12
      oval(body,[s*(.452-.023*j),y,.065],[.019,.019,.016],sun)
    }
    limb(body,[s*.117,-.134,-.076],[s*.117,.183,-.074],.04,.04,brass,gold)
  }
  gem(body,[0,-.341,.209],.084)
  gem(body,[0,.29,.26],.051)
  return root
}
