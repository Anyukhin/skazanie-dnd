import type { Group } from 'three'
import { anatomy, dusk, gold, hand, ivory, mount, pivot, sides, steel, type Anatomy, type Point } from './astohan-monster-anatomy'
import { batWing } from './astohan-night-wings'

function serpentCrown(kit: Anatomy, head: Group) {
  const { loft, oval, fang, limb }=kit
  const pine='#143f43', emerald='#297b63', mint='#95cb86'
  oval(head,[0,.108,-.052],[.193,.176,.173],pine)
  for(const s of sides) {
    for(let i=0;i<5;i++){
      const rear=i>2
      const x=s*[.079,.203,.263,.173,.077][i], y=[.421,.343,.193,.294,.136][i]
      const z=rear?-.242:.045
      const snake=mount(head,[s*(.049+i*.011),.181-i*.024,rear?-.136:-.021])
      const end:Point=[x,y-.144+(s<0?.03:0),z+.035]
      loft(snake, [[0,0,0,.053,.054,pine],[x*.69,.059,z-.031,.048,.045,emerald],
        [x*1.11,y*.705,z-.122,.041,.045,mint],[x*.872,y*.886,z-.079,.036,.038,emerald],
        [...end,.038,.036,pine]],9)
      const skull=mount(snake,end)
      skull.rotation.y=rear?s*2.15:s*(i===0?-.283:.398)
      skull.rotation.x=.114*i
      loft(skull, [[0,0,-.021,.034,.033,pine],[0,.008,.036,.062,.047,emerald],
        [0,-.007,.102,.049,.025,mint]],9)
      oval(skull,[0,-.037,.049],[.043,.013,.047],pine)
      for(const side of sides) {
        oval(skull,[side*.043,.014,.071],[.013,.011,.014],'eye')
        fang(skull,side*.027,-.021,.091,-.033,.008)
      }
      if(!rear)limb(skull,[0,-.039,.084],[0,-.047,.149],.006,.002,'#ad2b32')
    }
    for(let j=0;j<3;j++){
      const x=s*(.143+j*.022)
      loft(head, [[x,.139,-.047-j*.046,.062,.06,pine],
        [x*1.162,.018,-.003-j*.077,.051,.056,emerald],
        [x*.936,-.124,-.041-j*.071,.042,.044,pine],
        [x*1.193,-.243-j*.046,.051-j*.124,.029,.028,emerald],
        [x*.958,-.319-j*.033,.141-j*.158,.005,.006,mint]],9)
    }
  }
}

function spiderBody(kit: Anatomy) {
  const {root,oval,loft,tuft,iris,fang}=kit
  const shell='#322442', sheen='#574574', spot='#d44150', indigo='#19172f'
  const abdomen=pivot(root,'tail',[0,.651,-.102])
  loft(abdomen, [[0,0,.133,.281,.209,indigo],[0,.029,-.111,.39,.306,shell],
    [0,.153,-.387,.511,.428,sheen],[0,.209,-.619,.459,.386,shell],
    [0,.187,-.868,.311,.27,indigo],[0,.099,-1.029,.082,.084,shell]],16,.047)
  for(const s of sides) {
    const stripe=oval(abdomen,[s*.063,.579,-.504],[.063,.045,.211],spot)
    stripe.rotation.y=s*.375
  }
  const carapace=mount(root,[0,.616,.111])
  oval(carapace,[0,0,0],[.386,.255,.388],shell)
  for(const s of sides) {
    for(let j=0;j<4;j++) {
      const z=-.34-j*.113, h=[.53,.575,.579,.532][j]
      const arch=mount(abdomen,[s*.144,h,z])
      arch.rotation.z=-s*.38
      tuft(arch,[0,.002,0],[s*(.218-j*.016),-.016,-.097],.066,j===1||j===2?spot:sheen,indigo,-.017)
    }
    for(let i=0;i<3;i++) {
      const x=s*(.052+i*.081),z=.379-i*.039
      iris(carapace,x,-.037+i*.031,z,.033-.005*i,'ocellus')
    }
    loft(carapace, [[s*.093,-.061,.274,.087,.081,shell],[s*.158,-.154,.366,.069,.073,sheen],
      [s*.132,-.252,.399,.051,.042,indigo],[s*.043,-.283,.424,.011,.009,ivory]],9)
    fang(carapace,s*.254,-.069,.229,-.185,.044,-s*.017)
    for(let j=0;j<4;j++){
      const leg=pivot(root,'leg-'+hand(s)+'-'+['front','middle','hind','rear'][j],[s*.254,.594,.288-j*.17])
      const z=[.412,.144,-.132,-.452][j], x=s*[.422,.622,.645,.511][j]
      const knee: Point=[x,.218+Math.abs(z)*.195,z]
      const tip: Point=[x+s*.173,-.591,z*1.517]
      loft(leg, [[0,0,0,.089,.092,indigo],[x*.347,.043,z*.359,.085,.089,shell],
        [x*.736,.179,z*.746,.063,.071,sheen],[...knee,.068,.071,shell]],10)
      oval(leg,knee,[.078,.084,.083],spot)
      loft(leg, [[...knee,.061,.064,indigo],[x+s*.092,.129,z*1.163,.075,.078,sheen],
        [x+s*.189,-.293,z*1.414,.047,.052,shell],[x+s*.203,-.506,z*1.485,.031,.034,indigo],
        [...tip,.006,.007,ivory]],10,.086)
      tuft(leg,[x+s*.062,.167,z*1.12],[x+s*.19,.318,z*1.191],.046,indigo,spot)
    }
  }
}

export function nightCourt(name: 'medusa'|'succubus'|'drider') {
  const medusa=name==='medusa', spider=name==='drider'
  const kit=anatomy(name,medusa?'#dfef49':spider?'#ff3e62':'#ffb648')
  const {root,oval,loft,limb,rock,ring,tuft,iris,arm}=kit
  const skin=medusa?'#a0bb82':spider?'#886f98':'#d3807e', hair=spider?'#e4d6ca':'#371b35'
  const coat=medusa?'#196965':spider?'#322745':'#7b203e', trim=spider?'#9eb1ce':gold
  const lining=medusa?'#233c4b':spider?'#771d45':'#321733'
  const waist=spider?.853:.874
  const body=pivot(root,'torso',[0,waist,spider?.212:0])
  loft(body, [[0,-.101,0,.19,.156,lining],[0,.055,0,.143,.132,coat],
    [0,.223,.009,.166,.137,coat],[0,.394,.021,.229,.163,coat],
    [0,.464,.014,.232,.124,lining],[0,.517,.011,.087,.092,trim],[0,.602,.014,.076,.087,skin]],14)
  loft(body, [[0,-.042,0,.183,.16,trim],[0,-.02,0,.185,.16,lining],
    [0,.057,0,.164,.148,lining],[0,.072,0,.167,.148,trim]],14)
  const head=pivot(body,'head',[0,.601,.057])
  head.rotation.z=spider?-.107:.062
  loft(head, [[0,-.102,.064,.053,.074,skin],[0,-.038,.036,.124,.121,skin],
    [0,.047,.017,.167,.146,skin],[0,.172,.003,.164,.147,skin],[0,.235,0,.121,.121,skin]],14)
  rock(head,[0,.009,.156],[.024,.039,.028],skin)
  oval(head,[0,-.04,.156],[.049,.011,.008],lining)
  if(spider)spiderBody(kit)
  else {
    const skirt=mount(body,[0,0,0])
    if(!medusa)skirt.scale.set(.87,.49,.95)
    loft(skirt, [[0,.018,0,.171,.128,lining],[0,-.127,-.014,.23,.186,coat],
      [0,-.311,-.059,.249,.222,coat],[0,-.579,-.124,.317,.252,lining],
      [0,-.679,-.154,.369,.261,trim],[0,-.714,-.16,.396,.273,coat]],16)
    for(let i=-3;i<=3;i++) {
      const a=i*.686, x=Math.sin(a),z=Math.cos(a)
      const fold=mount(skirt,[x*.146,-.018,z*.135])
      fold.rotation.y=a
      loft(fold, [[0,0,0,.069,.033,lining],[0,-.174,.047,.081,.039,coat],
        [0,-.43,.101,.092,.032,lining],[0,-.583-Math.abs(i)*.041,.124,.038,.02,trim]],8,.168)
    }
  }
  if(medusa)serpentCrown(kit,head)
  else {
    oval(head,[0,.129,-.047],[.184,.176,.18],hair)
    for(let i=-3;i<=3;i++) {
      const x=i*.047
      tuft(head,[x,.212,-.108],[x*1.63,-.435+.047*Math.abs(i),-.263],.09,hair,spider?steel:coat,-.086)
      tuft(head,[x,.208,.027],[x*1.225,.111+Math.abs(i)*.028,.168],.071,hair,spider?ivory:coat)
    }
  }
  for(const s of sides){
    iris(head,s*.077,.052,.15,.036,medusa?'snake':spider?'fey':'human')
    tuft(head,[s*.029,.078,.157],[s*.149,.122,.098],.019,lining,lining,.014)
    loft(head, [[s*.126,.041,.002,.048,.034,skin],[s*.197,.052,-.015,.043,.029,skin],
      [s*.287,.142,-.063,.002,.003,skin]],9,0,[0,1,0])
    ring(head,[s*.191,.003,.009],.032,.008)
    limb(head,[0,.116,.166],[s*.163,.208,.059],.011,.023,trim)
    limb(body,[0,.081,.148],[s*(medusa?.159:.083),.411,.161],.017,.026,trim)
    limb(body,[0,.357,.191],[s*.183,.48,.096],.019,.024,trim)
    for(let i=0;i<3;i++) {
      const y=.154+i*.069
      limb(body,[0,y,.156],[s*(.085+i*.023),y+.052,.122],.011,.013,trim)
    }
    if(!spider) {
      const leg=pivot(root,hand(s)+'Leg',[s*.096,waist,0])
      loft(leg, [[0,.012,0,.105,.106,lining],[s*.028,-.384,.065,.089,.094,lining],
        [s*.033,-.459,.056,.091,.103,trim],[s*.037,-.51,.031,.087,.091,dusk],
        [s*.041,-.782,.003,.063,.073,dusk]],10)
      if(!medusa){
        for(let j=0;j<3;j++){
          const y=-.478-j*.077
          rock(leg,[s*.037,y,.116-j*.024],[.092-j*.01,.099,.062],j===1?trim:coat)
        }
        loft(body, [[s*.151,.044,-.032,.053,.106,lining],[s*.213,-.271,-.143,.082,.114,coat],
          [s*.294,-.502,-.253,.087,.114,lining],[s*.351,-.739,-.269,.014,.009,trim]],10)
      }
      oval(leg,[s*.043,-.797,.063],[.079,.076,.153],dusk)
      tuft(leg,[s*.037,-.795,.137],[s*.081,-.784,.266],.069,coat,trim,0)
    }
    if(!spider&&!medusa) {
      batWing(kit,body,s,[s*.136,.386,-.072],.857,dusk,coat)
      loft(head, [[s*.128,.184,-.019,.075,.076,dusk],[s*.241,.254,-.073,.063,.067,coat],
        [s*.269,.338,-.159,.05,.052,trim],[s*.214,.396,-.203,.031,.037,dusk],
        [s*.133,.457,-.171,.003,.003,ivory]],10)
    }
    const parts=arm(body,s,[s*.214,.407,.013],spider?.798:.733,coat,lining,skin,s<0&&(medusa||spider))
    parts.arm.rotation.z=s*(spider?.387:.28)
    parts.fore.rotation.x=s>0?-.749:-.155
    for(let j=0;j<3;j++){
      const cap=rock(parts.arm,[s*(.038+j*.038),.058-j*.071,0],[.172-j*.017,.097,.171-j*.009],j===1?trim:lining)
      cap.rotation.z=-s*.36
      if(spider)tuft(parts.arm,[s*.086,.1,j*.089-.093],[s*.266,.274,j*.141-.146],.049,lining,trim)
    }
    if(s<0&&medusa){
      const bow=mount(parts.fist,[0,0,.044])
      bow.rotation.set(.179,.412,.279)
      for(const i of sides){
        loft(bow, [[0,0,0,.037,.032,lining],[-.046,i*.274,0,.038,.036,trim],
          [-.063,i*.48,-.039,.034,.041,coat],[-.036,i*.674,-.181,.027,.028,gold],
          [.029,i*.792,-.203,.009,.014,ivory]],9)
      }
      limb(bow,[.019,-.774,-.197],[.019,.774,-.197],.005,.005,ivory)
    } else if(s<0&&spider){
      const blade=mount(parts.fist,[0,0,.078])
      blade.rotation.set(.763,.136,.536)
      limb(blade,[0,-.219,0],[0,.234,0],.029,.029,lining,trim)
      for(const i of sides)tuft(blade,[0,.177,0],[i*.168,.266,.009],.042,trim,ivory)
      loft(blade, [[0,.171,0,.058,.034,trim],[0,.341,0,.071,.028,steel],[-.076,.676,0,.049,.021,trim],
        [-.138,.934,0,.002,.003,ivory]],6,.48)
    } else if(s>0&&!medusa&&!spider) {
      const jewel=mount(parts.fist,[0,-.094,.262])
      jewel.rotation.x=1.38
      ring(jewel,[0,0,0],.118)
      rock(jewel,[0,0,0],[.067,.096,.061],'eye')
    }
  }
  rock(head,[0,.127,.161],[.031,.046,.017],trim)
  rock(body,[0,.37,.189],[.052,.067,.028],trim)
  rock(body,[0,.368,.212],[.027,.041,.019],'eye')
  if(!spider&&!medusa){
    const tail=pivot(body,'tail',[0,-.126,-.152])
    loft(tail, [[0,0,0,.044,.042,dusk],[.156,-.272,-.211,.031,.033,coat],
      [.402,-.403,-.219,.026,.027,coat],[.597,-.37,-.208,.023,.024,coat],
      [.667,-.213,-.114,.022,.021,coat],[.638,-.082,-.087,.012,.013,trim]],9)
    tuft(tail,[.643,-.121,-.09],[.53,.036,-.007],.069,coat,trim)
  }
  return root
}
