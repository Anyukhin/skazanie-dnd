import { anatomy, dusk, gold, hand, ivory, leather, mount, pivot, sides, steel } from './astohan-monster-anatomy'

export function goblinPatrol(guard: boolean) {
  const {root,oval,loft,limb,rock,fang,tuft,iris,ring,girdle,arm} =
    anatomy(guard?'goblin-warrior':'goblin-minion',guard?'#ff8b21':'#ffe563')
  const skin = guard?'#8b9b42':'#419570', chin = guard?'#cad16b':'#9dd288'
  const dark = guard?'#43572c':'#174e46', ear = guard?'#c88044':'#cd7963'
  const cloth = guard?'#a73335':'#563957', armour = guard?'#385366':'#804835'
  const body = pivot(root,'torso',[0,.482,0])
  loft(body, [[0,-.077,0,.196,.168,dusk],[0,.124,-.01,.219,.171,armour],
    [0,.342,.038,.268,.185,armour],[0,.446,.072,.149,.158,dusk]],14)
  girdle(body,.226,.183,gold,cloth,.166)
  const head = pivot(body,'head',[0,.491,.161])
  head.rotation.z=guard?-.056:.093
  oval(head,[0,.104,0],[.318,.291,.261],skin)
  const jaw=pivot(head,'jaw',[0,-.024,.082])
  oval(jaw,[0,-.065,.104],[.196,.107,.144],chin)
  oval(jaw,[0,-.012,.151],[.191,.046,.078],dusk)
  for(const s of sides) {
    oval(head,[s*.187,.032,.141],[.125,.079,.083],skin).rotation.z=s*.339
    iris(head,s*.144,.099,.212,.062,guard?'hound':'fox')
    tuft(head,[s*.047,.117,.263],[s*.31,.22,.115],.054,dark,skin,.018)
    fang(jaw,s*.145,-.079,.204,guard?.157:.107,.034,s*.028)
    fang(jaw,s*.066,-.047,.219,.06,.021)
    const outer=mount(head,[s*.228,.106,-.011])
    outer.rotation.z = s*(guard?.49:.177)
    loft(outer, [[0,0,0,.125,.061,dark],[s*.134,0,-.018,.133,.067,skin],
      [s*.281,.049,-.038,.082,.046,skin],[s*.446,.177,-.089,.001,.004,chin]],11,0,[0,1,0])
    loft(outer, [[s*.044,.006,.056,.073,.014,dark],[s*.116,-.002,.049,.091,.022,ear],
      [s*.244,.046,.006,.058,.013,ear],[s*.393,.149,-.057,.001,.003,chin]],9,0,[0,1,0])
    if(s>0||!guard)ring(outer,[s*.174,-.108,.014],.048)
    const leg=pivot(root,hand(s)+'Leg',[s*.119,.477,0])
    leg.rotation.y=s*.211
    loft(leg, [[0,.019,0,.112,.128,cloth],[s*.067,-.152,.107,.096,.117,cloth],
      [s*.071,-.222,.083,.086,.092,armour],[s*.085,-.32,-.004,.074,.071,leather],
      [s*.087,-.41,.016,.076,.076,dusk]],10)
    oval(leg,[s*.086,-.413,.094],[.109,.064,.172],leather)
    limb(leg,[s*.083,-.297,.018],[s*.084,-.333,.004],.094,.088,armour,gold)
    const parts=arm(body,s,[s*.227,.306,.02],guard?.846:.784,skin,leather,skin,true)
    parts.arm.rotation.z=s*(guard?.198:.337)
    parts.fore.rotation.x=s>0?-.374:-.064
    if(guard) {
      for(let j=0;j<3;j++) rock(parts.arm,[s*(.057+j*.04),.026-j*.066,0],[.186-j*.017,.128,.173],j===1?gold:steel)
      rock(leg,[s*.067,-.163,.185],[.089,.083,.059],steel)
      if(s>0) {
        const shield=mount(parts.fist,[0,0,.12])
        shield.rotation.set(.674,.37,-.21)
        loft(shield, [[0,0,0,.351,.351,leather],[0,0,.055,.366,.366,steel],
          [0,0,.072,.345,.345,gold],[0,0,.076,.308,.308,cloth],[0,0,.124,.103,.103,cloth],
          [0,0,.132,.107,.107,gold],[0,0,.186,.049,.049,steel]],12)
        for(let i=0;i<8;i++){
          const a=i*Math.PI/4,x=Math.cos(a),y=Math.sin(a)
          rock(shield,[x*.309,y*.309,.079],[.027,.028,.022],gold)
          tuft(shield,[x*.114,y*.114,.118],[x*.255,y*.255,.104],.039,ivory,gold,.013)
        }
      }
    } else {
      oval(parts.arm,[s*.025,-.03,0],[.159,.163,.162],cloth)
      const pouch=mount(body,[s*.202,.009,.104])
      pouch.rotation.z=s*.29
      oval(pouch,[0,0,0],[.082,.107,.081],leather)
      oval(pouch,[0,.054,.03],[.084,.044,.069],'#b1693f')
      rock(pouch,[0,.024,.094],[.018,.018,.02],gold)
    }
    if(s<0||!guard){
      const blade=mount(parts.fist,[0,0,.069])
      blade.rotation.set(guard?.488:s>0?2.45:.763,.19,guard?.427:.634*s*-1)
      limb(blade,[0,-.145,0],[0,.191,0],.033,.031,leather,gold)
      limb(blade,[-.115,.14,0],[.109,.14,0],.031,.028,gold)
      loft(blade, [[0,.158,0,.049,.038,steel],[0,.282,0,.071,.032,steel],
        [guard?-.063:0,guard?.546:.374,0,guard?.106:.054,.027,'#8fb1b1'],
        [guard?-.237:-.066,guard?.752:.544,0,.003,.001,ivory]],6,.48)
    }
  }
  loft(head, [[0,.163,.184,.044,.051,dark],[0,.061,.274,.061,.064,skin],
    [0,.011,.337,.071,.048,chin],[0,-.056,.383,.009,.009,skin]],10)
  if(guard){
    loft(head, [[0,.176,0,.328,.271,dusk],[0,.198,0,.341,.282,gold],
      [0,.227,0,.339,.283,steel],[0,.367,-.03,.236,.239,armour],[0,.442,-.054,.104,.129,steel]],16)
    for(let i=0;i<7;i++) {
      const z = .187-i*.073
      tuft(head,[0,.324,z],[0,.636-.013*(i-2)**2,z-.133],.074,cloth,'#ffb643',-.015)
    }
    rock(head,[0,.248,.251],[.061,.078,.024],gold)
  } else {
    loft(head, [[0,.151,-.064,.338,.319,cloth],[0,.267,-.048,.334,.296,cloth],
      [.067,.416,-.162,.261,.254,'#874965'],[.151,.411,-.354,.177,.169,cloth],
      [.216,.227,-.457,.114,.087,cloth],[.194,.062,-.506,.016,.016,gold]],14)
    oval(head,[.194,.048,-.501],[.05,.05,.05],gold)
    for(let i=0;i<3;i++) oval(body,[0,.351+i*.036,.039],[.286,.065,.247],i===1?'#c87439':'#913942')
  }
  return root
}
