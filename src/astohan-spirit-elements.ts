import { brass, cobalt, cyan, dusk, gold, hand, ivory, night, pearl, pivot, rose, sides, spirit, sun, teal, type Point } from './astohan-spirit-sculpt'

/** Обитатель звёздной пустоты. Щупальца тянутся в разные стороны от мягкого колокола. */
export function aberration() {
  const { root, body, curve, loft, oval, plume, iris, fang } = spirit('#c7ff63')
  const shell = '#7e407f', dark = '#342147', flesh = '#bb627b'
  body.position.y = .643
  const head = pivot(body,'head')
  loft(head,[[0,-.116,0,.146,.114,dark],[0,-.032,0,.277,.222,shell],[0,.157,.021,.326,.296,shell],
    [0,.374,-.032,.294,.252,flesh],[0,.516,-.148,.201,.172,shell],[0,.578,-.273,.041,.045,dark]],16,.11)
  for (const s of sides) {
    for (let i=0;i<5;i++) {
      const x = s*(.08+i*.049)
      plume(head,[x,.285,.068],[x*1.193,.44-i*.034,-.064],[x*1.56,.601-i*.05,-.352],
        .066,dark,shell,rose,.62)
      if (i<3) iris(head,s*(.169+.043*i),.249-.091*i,.243-.042*i,.034)
      const y=.326+i*.042
      plume(head,[s*.026,y-.044,.239-i*.053],[s*.156,y+.021,.153-i*.066],
        [s*.282,y+.047,-.113-i*.034],.044,dark,shell,rose,.452,[0,1,0])
    }
  }
  oval(head,[0,.171,.29],[.166,.164,.081],dark)
  oval(head,[0,.171,.333],[.132,.135,.071],'eye')
  oval(head,[0,.167,.395],[.038,.106,.019],dusk)
  for (let i=0;i<9;i++) {
    const t=i*Math.PI*2/9, x=Math.sin(t), z=Math.cos(t)
    const tendril = pivot(body,'tail-'+i,[x*.166,0,z*.123])
    const h = .411+.137*Math.sin(i*2.35)
    curve(tendril,[[0,0,0,.094,.084,shell],[x*.122,-.126,z*.115,.084,.073,dark],
      [x*.238-z*.054,-h*.721,z*.212+x*.045,.066,.059,shell],
      [x*.322+z*.138,-h,z*.325-x*.103,.051,.041,flesh],
      [x*.426+z*.189,-h+.069,z*.39-x*.18,.026,.027,rose],
      [x*.47+z*.13,-h+.189,z*.41-x*.133,.001,.001,cyan]],10,.19)
    for (let j=0;j<4;j++) {
      const k = .25*j
      oval(tendril,[x*(.176+k*.118)-z*.055*k,-.127-(h*.72-.126)*k,
        z*(.173+k*.105)+x*.045*k],[.026,.022,.021],ivory)
    }
    fang(head,x*.108,.008,.204+.039*z,-.089,.023)
  }
  return root
}

/** Латунный сторож. Барабан на спине, медные наплечники и утопленный светящийся реактор. */
export function construct() {
  const { root, body, oval, loft, block, ring, limb, rock } = spirit('#70f7ef',false,.57)
  const iron = '#415460', copper = '#b26039'
  body.position.y = .595
  loft(body,[[0,-.11,0,.163,.138,night],[0,.061,0,.19,.147,iron],[0,.112,0,.283,.183,brass],
    [0,.34,0,.339,.244,copper],[0,.397,0,.297,.21,sun],[0,.421,0,.169,.149,iron]],8)
  const head = pivot(body,'head',[0,.407,.066])
  loft(head,[[0,0,0,.121,.137,brass],[0,.032,0,.161,.156,gold],[0,.159,0,.153,.143,copper],
    [0,.231,0,.098,.091,gold],[0,.247,0,.011,.021,sun]],10)
  block(head,[0,.099,.125],[.239,.068,.07],night)
  for (let j=-2;j<=2;j++) block(head,[.039*j,.099,.166],[.019,.043,.012],'eye')
  for (const s of sides) {
    const z = .217*s
    oval(body,[0,.226,z],[.141,.138,.059],night)
    ring(body,[0,.226,z+s*.038],.128,.021,gold)
    ring(body,[0,.226,z+s*.054],.09,.009,copper)
    oval(body,[0,.226,z+s*.069],[.061,.062,.025],'eye')
    for (let i=0;i<12;i++) {
      const t=i*Math.PI/6
      block(body,[.151*Math.sin(t),.226+.151*Math.cos(t),z],[.038,.034,.049],brass).rotation.z = -t
    }
    const leg = pivot(body,hand(s)+'Leg',[s*.142,-.039,.044*s])
    limb(leg,[0,0,0],[s*.066,-.312,0],.086,.092,iron,night,8)
    rock(leg,[s*.064,-.249,.063],[.108,.101,.078],gold)
    loft(leg,[[s*.069,-.287,0,.11,.11,copper],[s*.071,-.326,0,.121,.123,sun],
      [s*.078,-.461,.023,.103,.109,iron],[s*.081,-.501,.061,.126,.159,brass],
      [s*.081,-.556,.082,.131,.183,night]],8)
    const arm = pivot(body,hand(s)+'Arm',[s*.326,.319,0])
    arm.rotation.x = s>0 ? -.38 : -.073
    arm.rotation.z = s*.244
    rock(arm,[0,0,0],[.191,.191,.205],copper)
    ring(arm,[0,0,.149],.082,.014,gold)
    oval(arm,[0,0,.157],[.053,.053,.041],iron)
    limb(arm,[0,0,0],[0,-.347,0],.087,.082,iron,night)
    const forearm = pivot(arm,hand(s)+'Forearm',[0,-.295,0])
    forearm.rotation.x = -.259
    loft(forearm,[[0,.03,0,.117,.127,brass],[0,-.02,0,.151,.149,sun],
      [0,-.201,0,.141,.129,copper],[0,-.23,0,.148,.14,gold],[0,-.264,0,.105,.109,iron]],8)
    for (let j=-1;j<2;j++) {
      block(forearm,[j*.076,-.294,.037],[.065,.137,.126],iron)
      block(forearm,[j*.076,-.333,.089],[.066,.066,.051],gold)
    }
    block(forearm,[-s*.107,-.267,.101],[.064,.115,.074],brass)
    limb(body,[s*.204,.213,-.116],[s*.261,.528,-.174],.054,.057,iron,brass)
    limb(body,[s*.251,.493,-.166],[s*.267,.551,-.179],.069,.069,gold,iron)
  }
  return root
}

/** Водоворот переходит в плечи и гребень волны. */
export function tidalSpirit() {
  const { root, body, curve, loft, oval, plume, iris } = spirit('#bafffc')
  const deep = '#123367', foam = '#91f5ee', sea = '#197fac'
  body.position.y = .796
  const tail = pivot(body,'swirl-surge')
  loft(tail,[[0,-.731,0,.041,.049,cyan],[-.116,-.587,-.071,.102,.107,sea],
    [-.115,-.413,-.111,.16,.149,teal],[.031,-.223,.012,.191,.167,sea],
    [.03,.002,.033,.316,.242,deep],[0,.178,.018,.372,.226,sea],[0,.238,0,.107,.116,cyan]],16,.084)
  for (let i=0;i<7;i++) {
    const path: Parameters<typeof loft>[1] = []
    for (let j=0;j<=11;j++) {
      const k=j/11,t=i*Math.PI*2/7+k*4.8,r=.067+k*.27
      path.push([r*Math.sin(t)-.097*Math.sin(k*4),-.73+.902*k,r*.76*Math.cos(t),r*.209,r*.19,
        j===0 ? pearl : i%2 ? cyan : sea])
    }
    loft(tail,path,8,.27)
  }
  const head = pivot(body,'head',[0,.218,.083])
  loft(head,[[0,-.049,.011,.092,.084,teal],[0,.142,.037,.184,.131,deep],
    [0,.293,0,.207,.142,sea],[0,.429,-.071,.154,.101,cyan],[0,.491,-.174,.051,.041,foam]],12,.21)
  for (const s of sides) {
    iris(head,s*.077,.138,.147,.056)
    for (let i=0;i<5;i++) {
      const x=s*(.038+i*.043)
      plume(head,[x,.175,.094],[x*1.176,.409-i*.038,-.014],[x*1.72,.561-i*.065,-.208],
        .059,deep,sea,foam,.84)
    }
    const arm = pivot(body,hand(s)+'Arm',[s*.258,.134,.008])
    const end = s>0 ? .133 : -.164
    curve(arm,[[0,0,0,.146,.157,sea],[s*.19,.028,-.033,.152,.162,cyan],
      [s*.303,-.137,0,.081,.094,deep],[s*.362,-.13,.162,.137,.146,teal],
      [s*.364,end,.29,.12,.143,sea]],12,.14)
    for (let i=-2;i<=2;i++) {
      const x=s*(.374+i*.041)
      plume(arm,[x,end,.244],[x+i*.017,end+.083,.387],[x+i*.032,end+.042,.504-.024*i*i],
        .041,sea,cyan,foam,.89)
      oval(arm,[x*1.14,end+.175+.072*Math.sin(i*2.7),.384-i*.038],[.021,.031,.023],foam)
    }
  }
  return root
}

/** Два спутника, угольный и ледяной, закручиваются в противоположные стороны. */
export function elementalPair() {
  const { root, body, rock, oval, plume, loft, iris } = spirit('#fff29e')
  body.position.y = .613
  for (const s of sides) {
    const fire = s<0
    const base=fire ? '#67243c' : cobalt, mid=fire ? '#ec4922' : '#309fb7', bright=fire ? '#ffb52e' : cyan
    const imp=pivot(body,'swirl-'+hand(s),[s*.247,s*.129,s*.027])
    imp.rotation.z = s*.25
    const head=pivot(imp,'head-'+hand(s))
    rock(head,[0,.073,0],[.249,.219,.213],base)
    for (const d of sides) {
      iris(head,d*.091,.078,.154,.054)
      for (let i=0;i<4;i++) {
        const x=d*(.024+i*.052)
        plume(head,[x,.143,.066],[x*1.23,.297-i*.038,-.027],
          [x*(fire ? 1.22 : 1.77)+s*.081,.573-i*.079,-.121],.071,base,mid,bright,.87)
      }
      const arm=pivot(imp,hand(d)+'Arm',[d*.159,0,0])
      rock(arm,[d*.096,-.068,.019],[.077,.091,.071],mid)
      rock(arm,[d*.153,-.164,.089],[.099,.106,.099],bright)
    }
    for (let i=-2;i<=2;i++) {
      const x=i*.079
      loft(imp,[[x,-.011,0,.087,.067,base],[x*.69,-.156,.027,.077,.081,mid],
        [x*.32-s*.119,-.314,-.04,.059,.059,bright],[-s*.346+x*.32,-.411+i*.049,-.129,.003,.001,pearl]],7)
      oval(imp,[s*.244,.283-i*.114,-.106],[.019,.035,.02],bright)
    }
  }
  return root
}

export function woodlandSprite() {
  const { root, body, loft, oval, plume, iris, limb, rock } = spirit('#ffba42',false)
  const bark='#633827', leaf='#488849', lime='#b5cb51'
  body.position.y=.457
  loft(body,[[0,-.116,0,.119,.133,bark],[0,.09,0,.221,.191,brass],
    [0,.219,0,.183,.143,gold],[0,.319,0,.129,.117,bark]],10,.16)
  const head=pivot(body,'head',[0,.394,.021])
  head.rotation.z=.147
  loft(head,[[0,-.153,.014,.101,.098,bark],[0,-.042,0,.221,.178,gold],
    [0,.148,-.037,.297,.201,brass],[0,.23,-.063,.273,.186,bark]],12,.19)
  for (const s of sides) {
    iris(head,s*.101,.029,.145,.057)
    const leg=pivot(body,hand(s)+'Leg',[s*.11,-.006,.053*s])
    loft(leg,[[0,0,0,.086,.093,brass],[s*.037,-.179,.055,.069,.061,bark],
      [s*.058,-.347,.006,.062,.068,brass],[s*.048,-.429,.019,.092,.094,bark]],9)
    for (let j=-1;j<=1;j++) limb(leg,[s*.05,-.377,0],[s*.053+j*.085,-.438,.153],.047,.015,brass,bark)
    const arm=pivot(body,hand(s)+'Arm',[s*.164,.196,0])
    const y=s*.159
    loft(arm,[[0,0,0,.084,.088,bark],[s*.153,-.069,-.013,.061,.068,brass],
      [s*.247,y,.139,.043,.041,gold]],9)
    for (let j=-1;j<=1;j++) {
      const twig: Point=[s*(.312+j*.047),y+.116,.233+j*.019]
      limb(arm,[s*.247,y,.139],twig,.027,.011,brass,gold)
      plume(arm,twig,[twig[0]+s*.054,y+.172,.217],[twig[0]+s*.092,y+.191,.187],.037,teal,leaf,lime)
    }
    limb(head,[s*.157,.14,0],[s*.357,.318,-.077],.048,.026,bark,brass)
    limb(head,[s*.357,.318,-.077],[s*.392,.477,-.114],.031,.003,brass,gold)
  }
  for (let i=0;i<19;i++) {
    const t=i*2.4,x=Math.sin(t),z=Math.cos(t),k=i%3
    plume(head,[.037*x,.171,0],[x*(.19-k*.042),.287+k*.049,z*.153],
      [x*(.402-k*.079),.206+k*.194,z*.303],.104,teal,k===0 ? leaf : lime,sun,.39,[z,0,-x])
    if (i%2) oval(head,[x*.221,.235,z*.194],[.042,.044,.039],rose)
    rock(body,[.189*x,.164,.151*z],[.048,.064,.048],i%3 ? leaf : lime)
  }
  return root
}
