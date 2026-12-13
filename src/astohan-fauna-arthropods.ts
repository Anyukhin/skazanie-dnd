import { addAstohanJoint as pivot } from './astohan-figure-rig'
import { dusk, gold, hand, horn, ivory, sides, type Point } from './astohan-creature-sculpt'
import { animal, type Animal } from './astohan-fauna-motion'
import { sculptEye } from './astohan-orbits'

type Palette = [shell: string, mid: string, edge: string]
const pitch = '#100e20', ruby = '#c32736', amber = '#ef9d39'

/** Колени образуют разные по высоте арки. Ход каждой пары сдвинут относительно предыдущей. */
function legs(a: Animal, [shell, mid, edge]: Palette, count: number, reach: number, height: number, r: number) {
  for (const s of sides) for (let i=0; i<count; i++) {
    const t = 2*i/(count-1)-1
    const leg = pivot(a.body, 'leg-'+hand(s)+'-'+i, [s*.154, .32, .105+.226*t])
    const x = reach*(1-.24*t*t), z = reach*t*(t>0?.81:1)
    const knee = height + .075*Math.cos(i*2)
    a.loft(leg, [
      [0,0,0,r,r,dusk], [s*x*.25,.085,z*.25,r*1.14,r*1.02,shell],
      [s*x*.48,knee*.8,z*.67,r*.77,r*.82,mid], [s*x*.56,knee,z*.79,r*.78,r*.78,edge],
    ], 9, .12, [0,0,1])
    a.loft(leg, [
      [s*x*.49,knee-.03,z*.72,r*.44,r*.42,dusk], [s*x*.56,knee,z*.79,r*.93,r*.94,mid],
      [s*x*.61,knee-.035,z*.81,r*.91,r*.84,edge], [s*x*.64,knee-.084,z*.84,r*.83,r*.8,shell],
      [s*x*.91,-.168,z*.95,r*.44,r*.43,mid], [s*x*.925,-.193,z*.96,r*.49,r*.47,edge],
      [s*x*.96,-.24,z*.977,r*.41,r*.38,dusk], [s*x,-.32,z,.004,.005,pitch],
    ], 9, .13)
    for (let j=0;j<2;j++) {
      const q = .57+j*.102
      a.spine(leg,[s*x*q,knee-j*(knee+.17)*.28,z*(.79+j*.056)],
        [s*(x*q+.034),knee+.06-j*(knee+.17)*.28,z*(.79+j*.056)],
        [s*(x*q+.063),knee+.11-j*(knee+.17)*.28,z*(.79+j*.056)],r*.32, mid, edge)
    }
  }
}

function spider(slug: string) {
  const wolf = slug === 'giant-wolf-spider'
  const a = animal(slug,.35,wolf ? '#78eebb' : '#ff2922', .12)
  const {body, oval, loft, spine} = a
  const p: Palette = wolf ? ['#48312b','#9c5935','#e7bd77'] : ['#231b38','#523458','#bc4351']
  const [shell,mid,edge] = p
  legs(a,p,4,wolf?.85:1.04,wolf?.23:.39,wolf?.103:.083)
  const h = wolf?.42:.617, w = wolf?.304:.455
  loft(body,[[0,h+.025,-1.03,.024,.036,pitch],[0,h,-.94,w*.6,w*.6,shell],
    [0,h,-.7,w,w,mid],[0,h,-.43,w*1.01,w*.94,shell],[0,.36,-.17,.23,.22,pitch]],16)
  const head = pivot(body,'head',[0,.36,.19])
  loft(head,[[0,0,-.52,.17,.13,pitch],[0,.046,-.24,.303,.246,shell],
    [0,.072,.054,.352,.26,mid],[0,.027,.275,.267,.194,shell],[0,-.01,.333,.167,.112,pitch]],14,.043)
  if (wolf) {
    loft(head, [[0,.105,-.431,.02,.027,mid],[0,.286,-.22,.064,.03,edge],
      [0,.317,.055,.048,.03,ivory],[0,.196,.24,.082,.04,edge]],9)
  } else {
    loft(body,[[0,h+.318,-.913,.156,.051,ruby],[0,h+.455,-.644,.048,.045,'#ff553b'],
      [0,h+.392,-.44,.168,.052,ruby],[0,h+.287,-.297,.067,.041,ruby]],10)
  }
  for(const s of sides) {
    for(let i=0;i<4;i++) {
      const z=-.81+i*.128, k=1-Math.abs(i-1.6)*.1
      if(wolf) {
        loft(body,[[0,h+w*.94*k,z-.053,.034,.028,shell],[s*w*.49,h+w*.85*k,z,.033,.036,edge],
          [s*w*.92*k,h+w*.354,z+.06,.006,.007,horn]],7)
      } else {
        spine(body,[s*.296*k,h+.292*k,z],[s*.413*k,h+.398*k,z-.061],[s*.472*k,h+.475*k,z-.15],.067,mid,ruby)
      }
    }
    for (let j=0;j<7;j++) {
      const y=.178-j*.042, z=.102-j*.064
      loft(head,[[s*(.22-j*.008),y,z,.052,.054,mid],[s*(.333-j*.009),y+.025,z-.05,.033,.042,j%2?edge:shell],
        [s*(.4-j*.015),y+.064,z-.142,.001,.001,edge]],6)
    }
    for(const [x,y,z,r] of [[.088,.103,.313,wolf?.078:.058],[.211,.059,.258,.049],[.17,.189,.218,.046],[.282,.107,.137,.039]]) {
      oval(head,[s*x,y,z],[r*1.23,r*1.17,r*.96],pitch)
      sculptEye(head,[s*(x+.009),y+.004,z+r*.75],r*.93,'ocellus',wolf?'#81d6bc':'#dc4844')
    }
    const fang = pivot(head,'fang-'+hand(s),[s*.13,-.054,.28])
    loft(fang,[[0,.049,-.04,.082,.072,pitch],[s*.033,-.018,.068,.106,.088,mid],
      [s*.047,-.117,.112,.081,.065,shell],[s*.044,-.139,.126,.055,.049,edge],
      [s*.013,-.225,.112,.034,.03,ivory],[-s*.076,-.277,.06,.001,.002,horn]],10,.13)
    loft(head,[[s*.147,-.058,.151,.074,.068,shell],[s*.316,-.077,.29,.082,.071,mid],
      [s*.331,-.12,.353,.068,.062,edge],[s*.26,-.193,.457,.019,.02,pitch]],9)
  }
  return a.finish(.84)
}

function beetle() {
  const a=animal('giant-fire-beetle',.35,'#ff7112',.26)
  const { body, oval, loft }=a
  legs(a,['#4a1623','#852822',amber],3,.682,.142,.077)
  oval(body,[0,.318,-.174],[.446,.272,.593],pitch)
  const head=pivot(body,'head',[0,.345,.328])
  loft(head,[[0,.054,-.252,.257,.16,dusk],[0,.084,-.062,.422,.284,ruby],[0,.055,.103,.347,.217,'#6d2023'],
    [0,.017,.192,.28,.198,dusk],[0,.003,.316,.242,.158,'#591e26'],[0,-.023,.39,.166,.095,pitch]],16,.11)
  loft(head,[[0,.03,.325,.105,.094,'#732126'],[0,.104,.451,.084,.085,'#a2381d'],
    [0,.26,.546,.061,.059,amber],[0,.405,.566,.033,.035,'#501e23']],10,.14)
  for(const s of sides) {
    loft(body, [[s*.041,.326,-.869,.037,.036,amber],[s*.156,.408,-.769,.153,.151,'#8e211d'],
      [s*.22,.454,-.576,.214,.267,'#cd3512'],[s*.242,.483,-.28,.231,.291,'#f46416'],
      [s*.203,.488,-.028,.197,.242,'#9b2518'],[s*.113,.451,.136,.11,.188,pitch]],14,.088)
    for(let i=0;i<4;i++) {
      const k=1-.12*Math.abs(i-1.5)
      oval(body,[s*.372*k,.295,-.647+i*.168],[.103*k,.073,.099],'eye')
      oval(body,[s*.278*k,.698-.037*(i-2)**2,-.646+i*.168],[.052,.062,.058],dusk)
    }
    oval(head,[s*.301,.172,.028],[.127,.124,.135],'eye')
    sculptEye(head,[s*.187,.067,.333],.054,'ocellus','#ff9e38')
    loft(head,[[0,.358,.562,.046,.037,dusk],[s*.056,.409,.562,.029,.028,horn],[s*.097,.478,.553,.001,.002,ivory]],8)
    loft(head,[[s*.176,-.081,.255,.085,.064,dusk],[s*.222,-.119,.411,.069,.061,'#892721'],
      [s*.174,-.095,.531,.036,.034,amber],[s*.067,-.076,.571,.002,.001,ivory]],10)
    const antenna=pivot(head,'antenna-'+hand(s),[s*.23,.048,.211])
    loft(antenna,[[0,0,0,.033,.031,dusk],[s*.192,.08,.136,.021,.022,horn],[s*.316,.216,.135,.015,.013,dusk]],7)
    oval(antenna,[s*.316,.216,.135],[.034,.047,.044],'eye')
  }
  return a.finish()
}

function scorpion(slug: string) {
  const giant=slug==='giant-scorpion'
  const a=animal(slug,.302,giant?'#ccff55':'#ff7112',.21)
  const {body, oval, loft, spine}=a
  const p: Palette = giant ? ['#182034','#254766','#74b1ac'] : ['#692d1b','#b95d22','#f6b952']
  const [shell,mid,edge]=p
  legs(a,p,4,.719,.147,giant?.079:.064)
  const head=pivot(body,'head',[0,.335,.245])
  for(let i=0;i<6;i++) {
    const z=-.581+i*.139, w=.224+.12*Math.sin(i*.47)
    loft(body,[[0,.312,z-.156,w*.66,.106,pitch],[0,.32,z-.064,w,.187,mid],
      [0,.322,z-.013,w*.95,.176,edge],[0,.321,z+.068,w*.87,.15,shell]],12,.21)
    if(giant)for(const s of sides) spine(body,[s*w*.61,.461,z],[s*w*.69,.51,z-.061],[s*w*.76,.552,z-.135],.044,mid,edge)
  }
  loft(head,[[0,0,-.196,.29,.135,pitch],[0,.033,.026,.316,.231,mid],
    [0,.018,.213,.283,.154,shell],[0,-.03,.333,.171,.089,edge]],12,.15)
  for(const s of sides) {
    for(let i=0;i<3;i++) {
      const x=.081+i*.071, z=.225-i*.021
      oval(head,[s*x,.126-i*.02,z],[.072,.061,.071],pitch)
      sculptEye(head,[s*x,.144-i*.02,z+.051],.04-.004*i,'ocellus',giant?'#aece72':'#fc992e')
    }
    spine(head,[s*.136,-.041,.261],[s*.14,-.121,.377],[s*.021,-.177,.401],.084,mid,ivory)
    const claw=pivot(body,'pincer-'+hand(s),[s*.212,.326,.219])
    const r=giant?.222:.154
    loft(claw,[[0,0,0,.1,.09,dusk],[s*.237,-.068,.17,.121,.113,mid],
      [s*.413,-.118,.231,.129,.117,shell],[s*.426,-.077,.395,.101,.098,edge],
      [s*.388,.024,.529,r*.94,r*.84,shell],[s*.317,.076,.664,r,r,mid],
      [s*.271,.06,.794,r*.56,r*.62,edge],[s*.238,-.011,.963,.073,.069,shell],
      [s*.157,-.029,1.092,.006,.007,ivory]],11,.15)
    const finger=pivot(claw,'finger-'+hand(s),[s*.25,.09,.65])
    loft(finger,[[0,0,0,.09,.11,shell],[-s*.119,.071,.11,.105,.094,mid],
      [-s*.23,.093,.231,.07,.067,edge],[-s*.224,.055,.34,.037,.039,horn],
      [-s*.143,.028,.432,.001,.001,ivory]],10,.08)
    for(let i=0;i<3;i++) spine(claw,[s*.382,.142,.54+i*.083],[s*.477,.193,.512+i*.083],[s*.507,.219,.463+i*.083],.041,mid,edge)
    // На каждой створке свой ряд бугорков. При сжимании они двигаются вместе с пальцами.
    for(let i=0;i<6;i++) {
      const t=i/5,z=.799+.208*t,x=.196-.058*t
      spine(claw,[s*x,.056-.061*t,z],[s*(x-.027),.064-.061*t,z+.012],
        [s*(x-.055),.077-.061*t,z+.014],.019,mid,ivory)
      spine(finger,[-s*(.121+.096*t),.072,.125+.219*t],[-s*(.097+.097*t),.055,.128+.22*t],
        [-s*(.066+.108*t),.038,.123+.218*t],.018,mid,ivory)
    }
    for(let i=0;i<3;i++){
      const x=.241+i*.064
      loft(claw,[[s*(x+.08),.073,.439,.017,.021,shell],[s*(x+.031),r+.028,.59,.019,.016,edge],
        [s*x,r+.038,.681,.016,.013,mid],[s*(x-.028),.161,.814,.002,.001,shell]],7)
    }
  }
  const sting=pivot(body,'sting',[0,.319,-.552])
  const curve: Point[]=giant?[[0,0,0],[.01,.102,-.27],[.078,.378,-.383],[.124,.706,-.391],[.141,.968,-.251],[.114,1.087,.002],[.051,1.049,.277]]
    :[[0,0,0],[0,.076,-.294],[-.022,.32,-.462],[-.093,.611,-.49],[-.204,.836,-.356],[-.287,.902,-.116],[-.314,.833,.116]]
  const r = giant?.143:.105
  for(let i=1;i<curve.length;i++) {
    const [x,y,z]=curve[i-1],[u,v,w]=curve[i]
    loft(sting,[[x,y,z,r*.72,r*.71,pitch],[x*.75+u*.25,y*.75+v*.25,z*.75+w*.25,r,r,mid],
      [x*.43+u*.57,y*.43+v*.57,z*.43+w*.57,r*1.05,r*1.04,shell],
      [x*.17+u*.83,y*.17+v*.83,z*.17+w*.83,r*.94,r*.96,edge],[u,v,w,r*.72,r*.71,dusk]],10,.12)
  }
  const [x,y,z]=curve.at(-1)!
  loft(sting,[[x,y,z-.076,r*.75,r*.74,shell],[x,y,z+.089,r*1.29,r*1.34,mid],
    [x,y-.091,z+.203,r,r,edge],[x,y-.163,z+.246,r*.56,r*.54,horn],
    [x,y-.269,z+.292,r*.32,r*.31,ivory],[x,y-.447,z+.263,.002,.001,pitch]],11,.16)
  for(const s of sides) {
    oval(sting,[x+s*r,y-.043,z+.135],[.03,.047,.067],edge)
    loft(sting,[[x+s*r*.69,y+.048,z+.092,.032,.031,mid],[x+s*r*.98,y-.013,z+.149,.026,.031,edge],
      [x+s*r*.63,y-.142,z+.229,.011,.014,horn],[x+s*r*.16,y-.224,z+.276,.002,.002,ivory]],8)
  }
  return a.finish(.84)
}

function centipede() {
  const a=animal('giant-centipede',.212,'#f2d947',.26)
  const {body, loft, oval, spine}=a
  let parent=body
  for(let i=0;i<12;i++) {
    const segment=pivot(parent,'segment-'+i,i?[0,0,-.218]:[0,.217,1.071])
    segment.rotation.y=.176*Math.sin(i*.62-.66)
    parent=segment
    const w=.217-.006*i
    loft(segment,[[0,0,-.193,w*.69,.094,dusk],[0,.032,-.122,w*1.01,.147,'#903023'],
      [0,.016,-.05,w,.142,'#481c28'],[0,0,.056,w*.83,.132,'#912f24'],[0,0,.107,w*.72,.106,gold]],10,.19)
    for (const s of sides) {
      spine(segment,[s*w*.56,.109,-.081],[s*w*.85,.155,-.118],[s*w,.168,-.222],.034,ruby,amber)
      const leg=pivot(segment,'leg-'+hand(s)+'-'+i,[s*w*.7,0,0])
      loft(leg,[[0,0,0,.047,.046,dusk],[s*.131,-.023,-.035,.053,.051,ruby],[s*.235,.022,-.102,.046,.039,amber],
        [s*.297,-.04,-.184,.031,.03,gold],[s*.352,-.217,-.246,.002,.001,dusk]],7)
      if(i===11) spine(segment,[s*.071,0,-.073],[s*.147,.087,-.303],[s*.29,.22,-.514],.064,ruby,amber)
    }
  }
  const head=pivot(body,'head',[0,.226,1.185])
  oval(head,[0,.02,.094],[.279,.19,.247],'#bf3522')
  for(const s of sides) {
    oval(head,[s*.148,.071,.266],[.08,.06,.066],pitch)
    sculptEye(head,[s*.151,.077,.308],.042,'ocellus','#f56f25')
    const feeler=pivot(head,'feeler-'+hand(s),[s*.154,.11,.167])
    loft(feeler,[[0,0,0,.036,.034,horn],[s*.114,.077,.169,.026,.023,amber],[s*.306,.147,.258,.019,.016,ruby],
      [s*.515,.122,.31,.009,.009,dusk]],7)
    loft(head,[[s*.139,-.04,.121,.112,.104,ruby],[s*.237,-.08,.259,.095,.086,amber],
      [s*.219,-.11,.393,.065,.057,horn],[s*.137,-.143,.482,.036,.031,ivory],[s*.039,-.118,.486,.001,.002,dusk]],9)
  }
  return a.finish(.72)
}

export function arthropod(slug: string) {
  if (slug==='giant-centipede') return centipede()
  if (slug==='giant-fire-beetle') return beetle()
  return slug.endsWith('spider') ? spider(slug) : scorpion(slug)
}
