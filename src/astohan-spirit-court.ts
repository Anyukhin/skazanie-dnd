import type { Group } from 'three'
import { brass, cobalt, cyan, dusk, gold, hand, ivory, night, pearl, pivot, rose, sides, spirit, sun, teal, type Spirit } from './astohan-spirit-sculpt'

function hands(a: Spirit, parent: Group, sleeve: string, skin: string, span: number, high: number) {
  const { loft, oval, limb } = a
  for (const s of sides) {
    const arm = pivot(parent,hand(s)+'Arm',[s*span,.213,0])
    arm.rotation.z = s*(.63+s*high)
    arm.rotation.x = s>0 ? -.128 : -.436
    loft(arm,[[0,.039,0,.033,.039,skin],[0,-.013,0,.065,.057,sleeve],
      [0,-.095,0,.049,.043,sleeve],[0,-.206,0,.029,.031,skin]],10)
    const wrist = pivot(arm,hand(s)+'Forearm',[0,-.19,0])
    wrist.rotation.x = -.577-s*.29
    loft(wrist,[[0,.019,0,.03,.031,skin],[0,-.053,0,.037,.036,skin],
      [0,-.126,0,.029,.026,skin],[0,-.147,0,.034,.033,gold],[0,-.173,0,.023,.021,sun]],10)
    oval(wrist,[0,-.196,.003],[.034,.046,.026],skin)
    for (let j=-1;j<3;j++) limb(wrist,[j*.012,-.207,.014],[j*.021,-.245+.005*j,.026],.009,.006,skin,skin,6)
    limb(wrist,[-s*.017,-.181,.012],[-s*.041,-.207,.032],.014,.009,skin)
  }
}

/** Летняя королева в широком венчике и маленькая стрекозиная фея. */
export function faerie(queen: boolean) {
  const a=spirit(queen ? '#ffd486' : '#7bfcdd')
  const { root, body, curve, loft, plume, oval, gem, limb } = a
  const bodice=queen ? '#862047' : teal, petal=queen ? '#df4662' : '#359e95'
  const hair=queen ? '#963825' : night, silk=queen ? sun : cyan, skin=queen ? '#e5a56d' : '#bddecf'
  body.position.y=queen ? .697 : .603
  body.rotation.y=queen ? -.07 : .21
  loft(body,[[0,-.094,0,.111,.089,bodice],[0,.044,-.006,.082,.068,bodice],
    [0,.16,.011,.133,.105,petal],[0,.217,0,.14,.078,bodice],[0,.251,0,.058,.051,gold],
    [0,.325,0,.048,.045,skin]],12,.21,[-1,0,0])
  hands(a,body,bodice,skin,.127,queen ? .516 : -.327)
  const head = pivot(body,'head',[0,.407,.01])
  head.rotation.z=queen ? -.076 : .14
  loft(head,[[0,-.127,.071,.016,.027,skin],[0,-.084,.033,.081,.087,skin],
    [0,.008,0,.121,.121,skin],[0,.092,-.002,.102,.107,skin],[0,.136,0,.051,.056,skin]],14)
  oval(head,[0,.058,-.043],[.137,.129,.124],hair)
  oval(head,[0,-.024,.119],[.012,.021,.017],skin)
  oval(head,[0,-.061,.12],[.024,.007,.008],rose)
  gem(body,[0,.152,.118],.049)
  for (const s of sides) {
    plume(head,[s*.087,-.034,0],[s*.148,.011,-.01],[s*.21,.086,-.063],.034,skin,skin,ivory,.49,[0,1,0])
    oval(head,[s*.048,.006,.11],[.029,.015,.013],dusk).rotation.z=s*.126
    oval(head,[s*.043,.01,.122],[.007,.007,.004],'eye')
    limb(head,[s*.027,.038,.113],[s*.079,.047,.09],.007,.004,hair,hair)
    gem(head,[s*.127,-.043,.022],.015)
    for (let j=0;j<4;j++) {
      const t=j*.036, x=s*(.098-t*.51)
      loft(head,[[x,.116,.044-t,.054,.041,hair],[s*(.121-t*.31),.015,.043-t,.039,.037,hair],
        [s*(.13+t*.126),-.124,-.021-t,.036,.034,hair],
        [s*(.082+t),-.233-t,-.061-t,.026,.027,queen ? gold : cobalt],
        [s*(.113+t),-.297-t,-.02-t,.002,.001,silk]],8,.18)
    }
    plume(head,[0,.153,.021],[s*.062,.126,.084],[s*.137,.042,.093],.044,hair,hair,queen ? gold : teal,.64,[0,1,0])
    const wing = pivot(body,'wing-'+hand(s),[s*.061,.194,-.062])
    if (queen) {
      for (let i=0;i<8;i++) {
        const t=i*.336-1.071,x=s*(.228+.445*Math.cos(t)),y=.067+.531*Math.sin(t)
        const z=-.126-.167*Math.cos(t)
        plume(wing,[0,0,0],[x*.609,y*.603,z*.667],[x,y,z],.118,bodice,i%2 ? petal : '#f67543',sun,.204,[-Math.sin(t),s*Math.cos(t),0])
        oval(wing,[x*.763,y*.767,z*.742],[.039,.044,.014],bodice)
        oval(wing,[x*.763,y*.767,z*.727],[.023,.024,.009],'eye')
      }
    } else {
      for (const j of sides) {
        const rise = j>0 ? .482 : -.189
        const reach = s*(j>0 ? .732 : .537)
        plume(wing,[0,0,0],[reach*.636,rise*.613,-.184],[reach,rise,-.29],.097,teal,cyan,pearl,.251,[0,1,0])
        limb(wing,[0,0,.009],[reach,rise,-.284],.016,.003,cobalt,pearl)
        for (let i=2;i<=6;i++) {
          const k=i*.127
          limb(wing,[reach*k,rise*k,.021-.292*k],[reach*(k+.054),rise*k+.076,-.286*k],.006,.003,teal,pearl,6)
        }
      }
      const leg = pivot(body,hand(s)+'Leg',[s*.062,-.06,0])
      leg.rotation.x=s>0 ? .15 : -.661
      limb(leg,[0,0,0],[0,-.229,.029],.061,.039,skin,skin)
      curve(leg,[[0,-.206,.026,.043,.039,bodice],[0,-.279,-.013,.044,.041,petal],
        [0,-.451,-.073,.024,.021,bodice],[0,-.511,-.019,.032,.031,teal],[0,-.562,.018,.009,.009,gold]],10)
    }
  }
  for (let i=0;i<13;i++) {
    const t=i*2*Math.PI/13,x=Math.sin(t),z=Math.cos(t)
    const w=queen ? .318 : .206,h=queen ? .634 : .213
    plume(body,[x*.06,.047,z*.053],[x*w*.741,-h*.506,z*w*.727],
      [x*w,-h+(i%2)*.094,z*w],w*.369,bodice,i%2 ? petal : bodice,silk,.41,[z,0,-x])
    if (queen && z>-.5) plume(head,[x*.089,.093,z*.098],[x*.114,.17,z*.073],[x*.142,.255-i%2*.054,z*.081],.028,brass,gold,sun,.48,[z,0,-x])
  }
  gem(head,[0,.113,.126],.026)
  return root
}

/** Безликий вестник с шестью крыльями и двумя нимбами. */
export function celestial() {
  const a=spirit('#ffdf84',true,.27)
  const { root, body, wings, loft, plume, ring, gem, limb, oval } = a
  body.position.y=.811
  loft(body,[[0,-.716,-.091,.139,.08,ivory],[0,-.443,-.033,.207,.147,pearl],
    [0,-.103,0,.163,.127,ivory],[0,.025,0,.132,.105,brass],[0,.172,0,.203,.137,gold],
    [0,.237,0,.186,.114,ivory],[0,.278,0,.104,.081,sun]],16,.16,[-1,0,0])
  for (let i=0;i<12;i++) {
    const t=i*Math.PI/6,x=Math.sin(t),z=Math.cos(t)
    plume(body,[x*.112,.063,z*.087],[x*.226,-.286,z*.152],[x*.298,-.746+.125*Math.cos(i*3),z*.224-.114],
      .073,brass,i%3 ? ivory : cobalt,sun,.5,[z,0,-x])
  }
  hands(a,body,gold,ivory,.189,.281)
  const head=pivot(body,'head',[0,.368,.017])
  ring(head,[0,.062,-.159],.271,.019,sun)
  ring(head,[0,.062,-.159],.317,.006,ivory)
  oval(head,[0,0,0],[.126,.169,.133],night)
  for (const s of sides) {
    for (let i=0;i<4;i++) {
      plume(head,[s*.044,.119-i*.037,.033],[s*.09,.016-i*.025,.107],
        [s*(.036+i*.024),-.172+i*.018,.14-i*.029],.047,gold,ivory,sun)
    }
    limb(head,[s*.023,.011,.143],[s*.083,.044,.139],.009,.005,sun,ivory)
    for (let j=0;j<6;j++) {
      const t=(.5+j)*Math.PI/6
      limb(head,[s*.273*Math.sin(t),.062+.273*Math.cos(t),-.158],
        [s*.392*Math.sin(t),.062+.392*Math.cos(t),-.158],.019,.001,gold,ivory)
    }
  }
  gem(head,[0,.113,.104],.039)
  gem(body,[0,.151,.149],.072)
  wings(body,[.14,.229,-.112],.811,brass,ivory,pearl)
  for (const s of sides) for (const j of sides) {
    const wing=pivot(body,'wing-'+hand(s)+j,[s*.126,.157,-.121])
    for (let i=0;i<7;i++) {
      const x=s*(.272+.094*i)
      plume(wing,[0,0,0],[x*.611,-.023+j*.156,-.162],[x,-.516+.049*i+j*.143,-.326],
        .077,gold,j>0 ? sun : ivory,pearl)
    }
  }
  return root
}

/** Костяной прорицатель в капюшоне и хищная тень с пустой грудной клеткой. */
export function spectre(shadow: boolean) {
  const a = spirit(shadow ? '#b79aff' : '#7cffad')
  const { root, body, curve, loft, plume, iris, oval, limb, fang, gem } = a
  body.position.y=.716
  const cloth=shadow ? '#2f2254' : '#2d615a', hem=shadow ? '#8946aa' : '#739766'
  const bone=shadow ? '#70539f' : ivory
  loft(body,[[0,-.279,-.072,.107,.079,cloth],[0,-.056,0,.129,.097,dusk],
    [0,.151,0,.236,.13,dusk],[0,.298,-.013,.276,.163,cloth],[0,.341,-.041,.103,.071,cloth]],12)
  const head=pivot(body,'head',[0,shadow ? .264 : .412,shadow ? .174 : .072])
  if (shadow) {
    loft(head,[[0,-.061,.039,.093,.141,dusk],[0,.129,.021,.188,.169,night],
      [0,.291,-.042,.157,.129,cloth],[0,.503,-.211,.002,.001,hem]],12,.23)
    const jaw=pivot(head,'jaw',[0,-.043,.086])
    oval(jaw,[0,-.051,.075],[.124,.043,.116],cloth)
    for (let i=-4;i<=4;i++) {
      fang(head,i*.022,.028,.184-.003*i*i,-.058,.012)
      fang(jaw,i*.022,-.043,.151-.003*i*i,.048,.012)
    }
  } else {
    loft(head,[[0,-.193,-.065,.194,.154,night],[0,.023,-.053,.218,.193,cloth],
      [0,.179,-.104,.142,.144,cloth],[0,.265,-.298,.012,.011,hem]],14)
    oval(head,[0,.012,.085],[.137,.145,.116],ivory)
    for (const s of sides) {
      curve(head,[[0,.172,.003,.026,.026,gold],[s*.139,.116,.061,.039,.037,hem],
        [s*.174,-.038,.064,.043,.039,cloth],[s*.178,-.214,.111,.032,.031,gold],
        [s*.108,-.317,.076,.002,.001,hem]],9,.18)
    }
    oval(head,[0,-.056,.192],[.023,.031,.011],dusk)
    const jaw=pivot(head,'jaw',[0,-.071,.074])
    oval(jaw,[0,-.074,.042],[.083,.042,.061],ivory)
    for (let j=-3;j<=3;j++) {
      limb(head,[j*.018,-.073,.164],[j*.018,-.116,.169],.012,.008,ivory,gold)
      limb(jaw,[j*.017,-.064,.092],[j*.017,-.039,.097],.009,.007,ivory,gold)
    }
    gem(body,[0,.209,.154],.053)
  }
  for (const s of sides) {
    if (shadow) {
      iris(head,s*.061,.048,.179,.043,'wraith')
      plume(head,[s*.034,.089,.171],[s*.127,.182,.151],[s*.212,.356,.067],.049,dusk,cloth,hem,.861)
      plume(head,[s*.008,.164,.117],[s*.076,.313,.043],[s*.106,.508,-.09],.037,dusk,cloth,hem,.883)
    } else {
      // Глубокие глазницы с узкой полоской некротического огня у нижнего края.
      oval(head,[s*.052,.029,.181],[.046,.049,.015],dusk).rotation.set(0,s*.27,s*.19)
      oval(head,[s*.047,.018,.194],[.031,.011,.004],'eye').rotation.set(0,s*.27,s*.19)
      plume(head,[s*.006,.061,.194],[s*.056,.078,.164],[s*.117,.062,.109],
        .017,brass,ivory,gold,.78,[0,1,0])
      oval(head,[s*.082,-.042,.157],[.033,.023,.021],ivory)
    }
    for (let i=0;i<4;i++) {
      const y=.172-i*.065
      loft(body,[[s*.203,y,-.066,.027,.027,cloth],[s*(.193-.021*i),y+.009,.071,.024,.032,bone],
        [s*.058,y-.043,.136-.007*i,.014,.013,bone]],8)
      if (shadow) plume(body,[s*.169,.277,0],[s*(.254+i*.036),.393,-.093],
        [s*(.279+i*.077),.59-i*.076,-.211],.067,dusk,cloth,hem,.63)
    }
    const arm=pivot(body,hand(s)+'Arm',[s*.249,.244,0])
    arm.rotation.z=s*(shadow ? .72 : .497+s*.244)
    const reach=shadow ? .395 : .253
    loft(arm,[[0,.066,0,.074,.08,cloth],[0,-.061,0,.099,.091,cloth],
      [0,-reach,0,.057,.044,shadow ? dusk : bone]],10)
    const forearm=pivot(arm,hand(s)+'Forearm',[0,-reach,0])
    forearm.rotation.x=shadow ? -.572 : -1.827
    limb(forearm,[0,0,0],[0,-reach,0],.059,.032,bone,cloth)
    oval(forearm,[0,-reach,.024],[.063,.073,.046],bone)
    for (let j=-2;j<=2;j++) {
      const x=j*.021
      loft(forearm,[[x,-reach,.041,.016,.016,bone],[x*1.72,-reach-.092,.071,.013,.012,bone],
        [x*2,-reach-(shadow ? .187 : .103),.129,.003,.003,shadow ? hem : gold]],7)
    }
  }
  for (let i=0;i<13;i++) {
    const t=i*Math.PI*2/13,x=Math.sin(t),z=Math.cos(t)
    if (shadow && i%2) continue
    const tail=pivot(body,'tail-'+i,[x*.097,.036,z*.066])
    if (shadow) {
      curve(tail,[[0,0,0,.071,.056,cloth],[x*.076,-.155,z*.14,.065,.06,dusk],
        [x*.32,-.353,z*.258-.028,.081,.067,cloth],[x*.418,-.453+.126*Math.sin(i),z*.288-.081,.04,.039,hem],
        [x*.403,-.26+.106*Math.sin(i),z*.337-.056,.003,.001,hem]],9,.193)
      continue
    }
    curve(tail,[[0,0,0,.059,.071,cloth],[x*.089,-.214,z*.087,.087,.072,i%2 ? night : cloth],
      [x*.113+.051,-.41,z*.113-.091,.073,.059,cloth],
      [x*.158-.087,-.594+.116*Math.cos(i*3),z*.161-.237,.041,.036,hem],
      [x*.19-.216,-.673+.119*Math.cos(i*3),z*.168-.37,.001,.001,hem]],8,.179,[z,0,-x])
  }
  return root
}
