import { animateAnimal } from './astohan-fauna-motion'
import { brass, cobalt, cyan, dusk, gold, hand, ivory, night, pearl, pivot, sides, spirit, sun, teal, type Spirit } from './astohan-spirit-sculpt'

function quadruped(a: Spirit, height: number, reach: number, width: number, color: string, dark: string,
  stockings: string, hoof: boolean, prance = false) {
  const { root, body, curve, oval, fang } = a
  animateAnimal(root,.49)
  body.position.y = height
  for (const s of sides) for (const row of sides) {
    const front = row > 0
    const leg = pivot(body,'leg-'+hand(s)+(front ? '-front' : '-rear'),[s*width,0,row*reach])
    const lift = prance && front && s<0
    const step = lift ? .18 : s*row*.067 - (front ? 0 : .053)
    const knee = front ? lift ? .237 : .022 : .058
    const hock = front ? step : -.121
    const y = lift ? -height*.67 : -height
    const r = hoof ? .057 : .068
    curve(leg,[[0,.087,0,.084,.093,color],[0,-.045,0,width*.79,width*.97,color],
      [0,-height*.35,knee,width*.57,width*.53,color],[0,y*.632,hock,r*.72,r*.91,dark],
      [0,y*.697,hock,r*.58,r*.66,dark],[0,y+.112,step,r*.52,r*.64,stockings],
      [0,y+.064,step+.009,r*.73,r*.78,stockings]],10)
    if (hoof) {
      curve(leg,[[0,y+.083,step,.04,.043,stockings],[0,y+.051,step+.019,r,r,dark],
        [0,y,step+.029,r*1.12,r*1.32,dusk]],10)
    } else {
      oval(leg,[0,y+.057,step+.04],[.079,.054,.096],stockings)
      for (let j=-1;j<2;j++) {
        oval(leg,[j*.046,y+.039,step+.096],[.033,.039,.057],dark)
        fang(leg,j*.046,y+.046,step+.145,-.038,.013)
      }
    }
  }
}

export function steed(pegasus: boolean) {
  const a = spirit(pegasus ? '#ffbe46' : '#56ffed',false)
  const { root, body, curve, loft, plume, oval, limb, wings, gem, iris } = a
  const hide = pegasus ? ivory : cobalt, dark = pegasus ? brass : night
  const mane = pegasus ? gold : teal, tip = pegasus ? pearl : cyan
  quadruped(a,.816,.376,.143,hide,dark,tip,true,true)
  loft(body,[[0,.037,-.604,.065,.09,dark],[0,.012,-.462,.221,.199,hide],
    [0,.013,-.27,.232,.216,hide],[0,.021,-.08,.199,.193,hide],[0,0,.176,.231,.25,hide],
    [0,.044,.366,.214,.245,hide],[0,.143,.525,.16,.145,hide]],16,.09)
  loft(body,[[0,.03,.349,.197,.191,hide],[0,.25,.426,.181,.215,hide],[0,.429,.484,.133,.182,hide],
    [0,.583,.543,.124,.113,hide],[0,.639,.557,.079,.094,dark]],14)
  const head = pivot(body,'head',[0,.555,.583])
  head.rotation.y = pegasus ? -.287 : .246
  loft(head,[[0,.063,-.102,.089,.092,hide],[0,.044,.015,.142,.162,hide],
    [0,.027,.116,.111,.144,hide],[0,-.092,.225,.079,.095,hide],
    [0,-.174,.304,.094,.084,dark],[0,-.204,.347,.071,.061,dark]],12,.13)
  for (const s of sides) {
    plume(head,[s*.066,.124,-.026],[s*.094,.213,-.047],[s*.123,.304,-.094],.041,dark,hide,tip,.72)
    iris(head,s*.098,.055,.13,.028,'ungulate')
    oval(head,[s*.055,-.167,.354],[.023,.014,.017],dusk)
    limb(head,[s*.119,.093,.074],[s*.089,-.152,.282],.012,.011,mane,sun)
    oval(head,[s*.092,-.152,.282],[.024,.027,.021],gold)
    curve(body,[[s*.116,.555,.667,.012,.012,gold],[s*.174,.237,.612,.012,.012,mane],
      [s*.241,-.067,.45,.012,.012,gold],[s*.221,.115,.22,.012,.012,mane]],7)
    for (let i=0;i<8;i++) {
      const t = i*.069
      plume(body,[0,.64-t,.57-t*.45],[s*.062,.706-t,.392-t*.55],
        [s*(.046+i*.012),.603-t,.084-t*.67],.073,dark,mane,tip,.74,[0,1,0])
    }
  }
  gem(head,[0,.124,.19],.041)
  const tail = pivot(body,'tail',[0,.088,-.488])
  for (let i=-3;i<=3;i++) {
    const x=i*.047
    curve(tail,[[0,0,0,.049,.048,dark],[x*.5,.014,-.184,.061,.061,mane],
      [x+.053,-.177,-.31,.064,.046,i%2 ? mane : tip],[x+.084,-.417,-.411,.05,.033,mane],
      [x+.187,-.572+i*.029,-.577,.003,.001,tip]],8,.18)
  }
  if (pegasus) {
    wings(body,[.135,.19,.207],1.103,brass,ivory,pearl)
    for (const s of sides) {
      limb(body,[s*.174,.337,.501],[0,.124,.547],.025,.018,gold,brass)
      for (let i=0;i<4;i++) {
        plume(head,[s*.041,.152,.042],[s*(.057+.016*i),.241-i*.024,.022],
          [s*(.071+.026*i),.318-i*.023,-.113],.035,brass,sun,ivory,.552)
      }
    }
    gem(body,[0,.132,.556],.062)
  }
  else {
    for (const s of sides) for (let i=0;i<4;i++) {
      const y = .136 - i*.064
      plume(body,[s*.182,y,.326],[s*.226,y+.031,-.103],[s*.233,y+.182,-.736-i*.081],
        .053,night,teal,cyan,.39,[0,1,0])
    }
  }
  return root
}

/** Золотой олень, ветви рогов растут от общего ствола. */
export function forestStag() {
  const a = spirit('#c7f775',false)
  const { root, body, oval, loft, limb, iris, plume, gem } = a
  const coat = '#ae6131', velvet = '#563427'
  quadruped(a,.709,.288,.107,coat,velvet,ivory,true)
  loft(body,[[0,0,-.459,.081,.083,ivory],[0,.029,-.316,.171,.194,coat],[0,.049,-.057,.147,.147,coat],
    [0,.024,.185,.182,.208,coat],[0,.019,.342,.146,.19,coat],[0,.184,.396,.118,.123,velvet]],12)
  loft(body,[[0,-.011,.252,.129,.137,coat],[0,.23,.337,.137,.135,velvet],
    [0,.445,.382,.089,.086,coat],[0,.507,.439,.081,.067,ivory]],12)
  const tail = pivot(body,'tail',[0,.063,-.383])
  plume(tail,[0,0,0],[0,.112,-.107],[0,.208,-.111],.076,velvet,ivory,sun,.65)
  const head = pivot(body,'head',[0,.485,.423])
  head.rotation.y = -.32
  loft(head,[[0,.026,-.07,.058,.099,velvet],[0,.028,.021,.111,.117,coat],
    [0,.021,.132,.093,.095,coat],[0,-.039,.213,.066,.059,ivory],[0,-.05,.259,.042,.034,dusk]],12)
  for (const s of sides) {
    iris(head,s*.074,.034,.14,.026,'ungulate')
    plume(head,[s*.053,.065,.013],[s*.166,.125,-.019],[s*.252,.179,-.061],.052,coat,ivory,velvet,.4,[0,1,0])
    loft(head,[[s*.058,.075,0,.038,.036,velvet],[s*.126,.212,-.056,.032,.029,brass],
      [s*.323,.31,-.172,.028,.028,gold],[s*.461,.455,-.215,.024,.019,sun],
      [s*.427,.629,-.181,.001,.001,ivory]],9)
    for (let i=0;i<4;i++) {
      const x = .127 + i*.092,y=.198+i*.055,z=-.048-i*.05
      loft(head,[[s*x,y,z,.022,.021,gold],[s*(x+.04),y+.133,z+.041,.016,.018,sun],
        [s*(x-.027),y+.219,z+.052,.002,.001,ivory]],8)
      plume(head,[s*x,y,z],[s*(x+.057),y+.035,z+.042],[s*(x+.119),y+.118,z+.106],.039,teal,'#73a24f',sun)
    }
    for (let i=0;i<9;i++) {
      const z = -.337+i*.064
      oval(body,[s*(.157-.021*Math.cos(i*.85+1.88)),.079+.029*Math.sin(i*2),z],[.016,.015,.021],ivory)
    }
    limb(body,[s*.094,.348,.448],[0,.203,.48],.012,.014,gold,sun)
  }
  gem(body,[0,.204,.486],.042)
  return root
}

/** Пёс-страж и лисий дух. Разные посадка головы, профиль челюсти и длина шага. */
export function guardian(hound: boolean) {
  const a = spirit(hound ? '#72ebff' : '#ffae29',false)
  const { root, body, curve, loft, oval, iris, plume, gem, fang } = a
  const coat = hound ? '#405b79' : '#bf442a', dark = hound ? night : '#572638', tip = hound ? cyan : ivory
  const h = hound ? .574 : .507, reach = hound ? .322 : .251
  quadruped(a,h,reach,hound ? .162 : .103,coat,dark,tip,false)
  const w = hound ? .237 : .134
  loft(body,[[0,.03,-reach-.129,.065,.091,dark],[0,0,-reach,w,w,coat],
    [0,.038,0,w*.84,w*.86,coat],[0,.031,reach-.094,w*1.18,w*1.25,coat],
    [0,.089,reach+.043,w*1.06,w*1.08,coat],[0,.167,reach+.108,w*.79,w*.72,tip]],14)
  const head = pivot(body,'head',[0,hound ? .249 : .197,reach+.124])
  head.rotation.y = hound ? .158 : -.211
  head.scale.setScalar(hound ? 1.24 : .96)
  oval(head,[0,.04,0],[.174,.171,.153],coat)
  const jaw = pivot(head,'jaw',[0,-.054,.035])
  const snout = hound ? .214 : .271
  oval(jaw,[0,-.064,.097],[hound ? .109 : .071,.048,snout*.47],dark)
  oval(jaw,[0,-.047,.113],[hound ? .089 : .051,.031,snout*.42],'#a54b57')
  loft(head,[[0,-.019,.051,.137,.109,coat],[0,-.014,.14,hound ? .12 : .074,.069,tip],
    [0,-.039,snout,hound ? .104 : .043,.052,tip]],12)
  oval(head,[0,-.006,snout+.017],[hound ? .069 : .038,.034,.034],dusk)
  for (const s of sides) {
    iris(head,s*.082,.058,.127,hound?.035:.032,hound?'hound':'fox')
    fang(head,s*(hound ? .079 : .042),-.064,snout-.019,-.058,.017)
    if (hound) {
      plume(head,[s*.116,.137,-.047],[s*.193,.052,-.014],[s*.208,-.118,-.103],.086,dark,dark,teal,.68)
      oval(head,[s*.064,-.037,.19],[.068,.064,.059],coat)
      for (let i=0;i<5;i++) {
        const x = .062+i*.046
        plume(body,[s*x,.163,.194],[s*x,.334,.148],[s*x,.405-i*.022,.089],.05,night,teal,cyan,.7)
      }
    } else {
      plume(head,[s*.078,.093,-.064],[s*.119,.211,-.074],[s*.158,.342,-.086],.073,dark,coat,dark,.57)
      plume(head,[s*.096,.119,-.011],[s*.124,.215,-.032],[s*.152,.302,-.063],.041,coat,ivory,coat)
    }
    for (let i=0;i<4;i++) {
      plume(head,[s*.064,.019-i*.036,.039],[s*.137,.005-i*.036,.022],
        [s*(.233-i*.016),-.025-i*.043,-.043],.041,dark,tip,coat,.67,[0,1,0])
    }
  }
  if (hound) {
    loft(body,[[0,.084,.394,.257,.206,brass],[0,.109,.398,.264,.216,sun],
      [0,.164,.419,.257,.211,brass],[0,.192,.428,.246,.209,sun]],16,0,[1,0,0],[0,1,0])
    gem(body,[0,.102,.626],.057)
  }
  for (let i=hound ? 0 : -2;i<=(hound ? 0 : 2);i++) {
    const tail = pivot(body,'tail-'+(i+2),[0,.054,-reach])
    const x=i*.219, y = hound ? .157 : .593-Math.abs(i)*.093
    const r = hound ? .055 : .119
    curve(tail,[[0,0,0,.047,.045,dark],[x*.53,.029,-.239,r*.82,r*.86,coat],
      [x,y*.51,-.387,r,r,coat],[x*1.16,y*.81,-.408,r*.88,r*.82,tip],
      [x*1.12,y,-.35,r*.44,r*.41,tip],[x*.92,y+.062,-.249,.002,.001,tip]],12,.17)
  }
  return root
}

/** Три сипухи в разных фазах взмаха. */
export function familiars() {
  const { root, body, oval, plume, iris, wings, fang, loft } = spirit('#ffc153')
  body.position.y = .643
  for (const i of [-1,0,1]) {
    const owl = pivot(body,'swirl-owl-'+i,[i*.443,i===0 ? .317 : i*.106-.328, i===0 ? -.103 : .172*i])
    owl.rotation.set(i*.19,-i*.45,i*.32)
    owl.scale.setScalar(i===0 ? 1 : .728)
    const coat = [brass,night,'#7c6150'][i+1], base = [gold,cobalt,ivory][i+1]
    loft(owl,[[0,-.164,-.167,.04,.04,coat],[0,-.112,-.073,.138,.121,base],
      [0,.022,0,.17,.158,ivory],[0,.116,0,.102,.109,coat]],12)
    const head = pivot(owl,'head-'+i,[0,.109,.067])
    oval(head,[0,0,0],[.202,.171,.139],coat)
    for (const s of sides) {
      oval(head,[s*.074,-.021,.096],[.104,.117,.062],ivory)
      iris(head,s*.079,.003,.138,.043,'owl')
      plume(head,[s*.016,.021,.131],[s*.079,.066,.136],[s*.159,.098,.079],.024,coat,ivory,base,.75,[0,1,0])
      plume(head,[s*.026,.058,.075],[s*.146,.122,.037],[s*.179,.228,-.028],.049,coat,base,coat)
      for (let j=0;j<3;j++) {
        plume(owl,[s*.024,-.065,-.047],[s*j*.036,-.192,-.158],[s*j*.059,-.265,-.247],.042,coat,base,ivory)
      }
      fang(owl,s*.042,-.13,.027,-.078,.019)
    }
    fang(head,0,-.019,.172,-.092,.036)
    wings(owl,[.096,.04,-.026],.391,coat,base,ivory)
  }
  return root
}
