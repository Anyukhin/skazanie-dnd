import { anatomy, dusk, gold, hand, ivory, leather, mount, pivot, sides, steel } from './astohan-monster-anatomy'

/** Рыжий бык с широким размахом рогов и чёрный храмовый страж с короной из второй пары. */
export function labyrinthBull(temple: boolean) {
  const { root, oval, loft, limb, iris, rock, tuft, ring, arm, girdle } =
    anatomy(temple?'minotaur-of-baphomet':'minotaur', temple?'#ff3e16':'#ffc532')
  const coat = temple?'#393447':'#a05233', mane = temple?'#181526':'#55272a'
  const pale = temple?'#8f766f':'#e3ac73', stripe = temple?'#ad292a':'#28696e'
  const trim = temple?'#ec9d48':'#b99058', plate = temple?'#51405f':'#486576'
  const body = pivot(root,'torso',[0,.83,0])
  loft(body, [[0,-.153,0,.224,.183,mane],[0,.042,-.01,.268,.206,coat],
    [0,.28,-.022,.302,.232,coat],[0,.524,.014,.472,.303,coat],
    [0,.702,.024,.493,.276,mane],[0,.88,.042,.298,.257,mane],[0,.911,.139,.236,.182,coat]],16)
  girdle(body,.304,.236,trim,stripe,.321)
  const tail = pivot(body,'tail',[0,-.075,-.152])
  loft(tail, [[0,0,0,.051,.056,mane],[.122,-.13,-.24,.037,.039,coat],
    [.286,-.245,-.324,.031,.033,pale],[.373,-.217,-.371,.025,.025,coat]],9)
  tuft(tail,[.338,-.226,-.339],[.535,-.28,-.415],.067,mane,coat)
  const head = pivot(body,'head',[0,.762,.256])
  head.rotation.x = temple?.21:.109
  loft(head, [[0,-.232,.196,.146,.119,pale],[0,-.087,.097,.192,.191,coat],
    [0,.074,.032,.254,.224,coat],[0,.205,-.024,.239,.2,mane],[0,.29,-.019,.15,.166,mane]],16)
  const jaw = pivot(head,'jaw',[0,-.121,.072])
  oval(jaw,[0,-.136,.186],[.159,.073,.134],mane)
  oval(jaw,[0,-.114,.242],[.146,.035,.092],dusk)
  oval(head,[0,-.15,.297],[.199,.108,.13],pale)
  ring(head,[0,-.251,.408],.071,.015)
  for(let i=-2;i<=2;i++) {
    tuft(head,[i*.044,-.234,.169],[i*.075,-.468+.031*Math.abs(i),.155],.065,mane,coat)
    tuft(head,[i*.066,.248,.085],[i*.101,.057+Math.abs(i)*.055,.239],.082,mane,coat)
    tuft(body,[i*.117,.688,-.136],[i*.136,.928-.047*Math.abs(i),-.299],.119,mane,coat,-.048)
  }
  for(const s of sides) {
    oval(head,[s*.101,-.148,.399],[.052,.032,.02],dusk).rotation.z = -.36*s
    iris(head,s*.144,.038,.214,.051,'bull')
    tuft(head,[s*.047,.074,.229],[s*.293,.199,.093],.049,temple?gold:coat,pale)
    for(let i=0;i<3;i++) tuft(head,[s*.193,.049-i*.054,.073],
      [s*(.355-i*.022),-.115-i*.081,-.018],.083,i===1?coat:mane,pale)
    loft(head, [[s*.164,.133,0,.061,.069,coat],[s*.312,.088,-.048,.081,.069,pale],
      [s*.429,.132,-.104,.006,.003,mane]],10,0,[0,1,0])
    ring(head,[s*.329,.033,-.027],.037,.009)
    const length = temple?.427:.602
    loft(head, [[s*.159,.167,0,.119,.122,mane],[s*.251,.197,0,.107,.116,trim],
      [s*.279,.201,0,.106,.112,trim],[s*.296,.198,.013,.096,.104,temple?dusk:'#84593e'],
      [s*length*.93,temple?.277:.211,.031,.074,.078,temple?stripe:'#d39c5d'],
      [s*length,temple?.461:.325,.092,.047,.046,temple?trim:ivory],
      [s*(length-.06),temple?.648:.433,.211,.003,.003,ivory]],12,.08,[0,0,1])
    if(temple) {
      loft(head, [[s*.102,.217,-.052,.072,.089,dusk],[s*.161,.37,-.128,.058,.069,stripe],
        [s*.172,.486,-.065,.032,.035,gold],[s*.118,.594,.062,.002,.003,ivory]],10)
      limb(head,[0,.111,.251],[s*.178,.263,.165],.026,.041,gold)
    }
    const pectoral = oval(body,[s*.202,.52,.217],[.241,.153,.127],temple?plate:coat)
    pectoral.rotation.z = .174*s
    for(let i=0;i<3;i++){
      oval(body,[s*.077,.148+i*.09,.194+i*.012],[.099,.074,.052],temple?plate:coat)
      tuft(body,[s*(.35-i*.042),.58-i*.121,-.134],[s*(.469-i*.055),.336-i*.103,-.24],.095,mane,coat)
    }
    limb(body,[0,.298,.306],[s*.394,.743,.144],.029,.064,trim,leather)
    const leg = pivot(root,hand(s)+'Leg',[s*.165,.823,0])
    loft(leg, [[0,.026,0,.157,.179,coat],[s*.067,-.134,.064,.175,.196,coat],
      [s*.113,-.303,.135,.138,.129,mane],[s*.111,-.421,.035,.112,.127,coat],
      [s*.12,-.548,-.086,.092,.086,coat],[s*.138,-.678,.005,.081,.093,mane]],12,0,[1,0,0],[0,-1,0])
    rock(leg,[s*.108,-.284,.221],[.118,.119,.055],temple?plate:leather)
    limb(leg,[s*.125,-.573,-.062],[s*.138,-.646,-.003],.102,.098,trim,leather)
    for(const i of sides) loft(leg, [[s*.141+i*.044,-.628,.03,.063,.092,mane],
      [s*.146+i*.062,-.717,.075,.071,.133,dusk],[s*.151+i*.073,-.823,.089,.073,.157,'#41333a']],10,0,[1,0,0],[0,-1,0])
    const parts = arm(body,s,[s*.428,.595,.014],1.29,coat,temple?plate:leather,mane,s<0)
    parts.arm.rotation.z = s*(temple?.21:.123)
    parts.fore.rotation.x = s<0?-.134:.09
    if(temple||s>0) {
      for(let j=0;j<3;j++) {
        const cap = rock(parts.arm,[s*(.063+j*.045),.039-j*.069,0],[.197-j*.017,.149,.206-j*.014],j===1?trim:plate)
        cap.rotation.z = -s*.44
      }
      for(let i=-1;i<=1;i++) tuft(parts.arm,[s*.143,.113,i*.09],[s*(.254-.043*Math.abs(i)),.331-.083*Math.abs(i),i*.173],.056,trim,ivory)
    } else for(let j=0;j<4;j++) tuft(parts.arm,[s*.107,.051-j*.051,0],[s*.238,-.078-j*.07,.014],.069,mane,coat)
    if(s<0) {
      const axe = mount(parts.fist,[0,0,.068])
      axe.rotation.set(.403,.258,.298)
      limb(axe,[0,-.342,0],[0,.71,0],.033,.036,leather,mane)
      for(const y of [-.32,.391,.61]) limb(axe,[0,y,0],[0,y+.045,0],.055,.055,trim)
      for(const i of temple?sides:[-1]){
        loft(axe, [[0,.526,0,.082,.041,plate],[i*.102,.513,0,.098,.039,plate],
          [i*.201,.499,0,.175,.032,steel],[i*.222,.496,0,.224,.022,ivory],
          [i*.284,.493,0,.142,.003,steel],[i*.309,.48,0,.012,.002,ivory]],10,.25,[0,1,0])
        rock(axe,[i*.133,.52,.038],[.043,.044,.018],trim)
      }
      tuft(axe,[0,.656,0],[0,.849,0],.054,plate,ivory,0)
    }
  }
  rock(body,[0,.333,.311],[.094,.109,.063],gold)
  rock(body,[0,.339,.368],[.049,.059,.022],stripe)
  return root
}
