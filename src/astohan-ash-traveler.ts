import { Group, Mesh, MeshStandardMaterial, TorusGeometry } from 'three'
import { addAstohanJoint } from './astohan-figure-rig'
import { mantle } from './astohan-legend-cloth'
import { sculpture, sides, type Point } from './astohan-creature-sculpt'

/** Видимые приметы путника. В глубине капюшона остаётся только тень. */
export function buildAshTraveler() {
  const root = new Group()
  root.name = 'ash-cloaked-traveler'
  const { loft, oval, limb } = sculpture('#bb9a63',.89,.025)
  const { oval: rivet, limb: pin } = sculpture('#ac853e',.51,.49)
  const soot='#171822', leather='#452a22', seam='#9a704c', bronze='#c29855'
  const torso=addAstohanJoint(root,'torso',[0,.83,0])
  const head=addAstohanJoint(torso,'head',[0,.565,0])
  const cloak=new Group()
  cloak.position.y=.424
  torso.add(cloak)
  const deep=new MeshStandardMaterial({color:'#09080f',roughness:1})
  const brass=new MeshStandardMaterial({color:bronze,metalness:.49,roughness:.51})
  function ring(parent:Group,at:Point,r:number) {
    const brooch=new Mesh(new TorusGeometry(r,.006,6,16),brass)
    brooch.position.set(...at)
    brooch.name='travel-clasp'
    parent.add(brooch)
  }
  for(const s of sides) {
    const leg=addAstohanJoint(root,s<0?'rightLeg':'leftLeg',[s*.09,.687,s*.033])
    loft(leg,[[0,-.657,.042,.083,.105,soot],[0,-.489,0,.066,.071,leather],
      [0,-.342,-.006,.082,.084,leather],[0,-.316,-.015,.084,.093,seam],[0,-.262,-.013,.071,.075,soot],[0,.044,0,.088,.099,soot]])
    loft(leg,[[0,-.61,-.086,.072,.062,leather],[0,-.606,.018,.081,.082,leather],
      [0,-.624,.13,.076,.057,'#52372c'],[0,-.637,.179,.046,.039,leather]])
    for(let i=0;i<3;i++)limb(leg,[0,-.409-.04*i,0],[0,-.433-.04*i,.002],.087-i*.002,.085-i*.002,i===1?seam:leather)
  }
  mantle(torso,'ash-tunic',[[.435,.128,.09,0,0],[.345,.224,.149,0,0],[.214,.196,.137,0,0],
    [.03,.163,.125,0,0],[-.17,.191,.157,-.012,0],[-.36,.231,.164,-.021,0],[-.382,.223,.171,-.02,0]],'#2a3339','#7b6250',.016)
  mantle(cloak,'ash-mantle',[[.041,.118,.098,0,.34],[-.039,.247,.165,0,.36],[-.12,.279,.194,-.022,.49],
    [-.297,.325,.206,-.033,.89],[-.53,.342,.256,-.064,.71],[-.81,.371,.275,-.107,.53],
    [-1.04,.403,.32,-.128,.59],[-1.126,.434,.329,-.144,.69],[-1.154,.438,.335,-.145,.74]],
    '#575b61','#8b7b63',.071,-.06)
  mantle(torso,'ash-belt',[[.077,.182,.153,0,0],[.046,.183,.156,0,0],[.018,.186,.158,0,0],[.008,.183,.154,0,0]],leather,seam)
  ring(torso,[0,.046,.163],.028)
  pin(torso,[-.021,.046,.17],[.029,.046,.17],.004,.005,bronze)
  for(let i=0;i<4;i++) {
    const y=.103+.052*i
    limb(torso,[-.064,y,.143],[.063,y+.019,.151],.005,.005,seam)
    rivet(torso,[.06,y+.019,.155],[.009,.01,.006],bronze)
  }
  for(const s of sides) {
    const arm=addAstohanJoint(torso,s<0?'rightArm':'leftArm',[s*.185,.326,.015])
    const hand: Point = [s*.079,-.498,.146]
    loft(arm,[[0,.03,0,.083,.089,'#515359'],[s*.061,-.14,.043,.082,.1,'#464853'],
      [s*.089,-.252,.057,.075,.09,'#353342'],[s*.081,-.32,.109,.086,.084,'#4e4c4a'],
      [s*.079,-.38,.128,.084,.074,'#252531'],[s*.077,-.432,.141,.064,.06,leather]])
    for(let i=0;i<3;i++) {
      const y=-.315-.047*i, z=.102+.018*i
      limb(arm,[s*.08,y,z],[s*.08,y-.033,z+.01],.094-.006*i,.094-.006*i,i===0?seam:leather)
      rivet(arm,[s*.08,y-.012,z+.096-.006*i],[.009,.01,.006],bronze)
    }
    oval(arm,hand,[.051,.083,.044],leather)
    oval(arm,[s*.04,-.487,.171],[.023,.048,.021],leather).rotation.z=-s*.41
    for(let i=-1;i<=1;i++) oval(arm,[s*.076+i*.022,-.534,.176],[.014,.042,.013],'#644231')
    for(let i=0;i<3;i++) rivet(torso,[.055*s+i*s*.031,.048,.15-i*.013],[.009,.01,.009],bronze)
  }
  loft(torso,[[.139,-.159,.146,.069,.038,leather],[.138,-.121,.153,.081,.056,'#6d422a'],
    [.138,-.039,.166,.074,.047,leather],[.133,.033,.146,.059,.02,seam]],10)
  oval(torso,[.136,-.041,.197],[.07,.049,.022],'#8a5737')
  rivet(torso,[.137,-.06,.22],[.015,.016,.009],bronze)
  mantle(torso,'ash-capelet',[[.467,.153,.137,0,.19],[.403,.258,.18,0,.23],[.322,.319,.214,0,.33],
    [.232,.352,.225,0,.41],[.205,.359,.231,0,.47],[.182,.36,.226,0,.48]],'#696861','#ad9677',.033,.016)
  for (let i=0;i<3;i++) {
    const y=.44-i*.055
    mantle(torso,'ash-cowl',[[y+.064,.162+i*.036,.145+i*.009,0,0],[y+.008,.211+i*.04,.178+i*.026,0,0],
      [y-.015,.215+i*.044,.187+i*.024,0,0],[y-.042,.211+i*.044,.178+i*.025,0,0]],
      i===1?'#554f4e':'#414044',i===2?'#8f795c':'#716458',.019,.011)
  }
  oval(torso,[-.076,.328,.221],[.063,.059,.015],leather)
  ring(torso,[-.076,.328,.238],.048)
  pin(torso,[-.123,.351,.245],[-.026,.298,.245],.008,.003,bronze)
  for(let i=0;i<9;i++){
    const t=i/8
    ring(torso,[-.032+.205*t,.305-.067*Math.sin(t*3.14)+t*.017,.236-.047*t],.013)
  }
  mantle(head,'ash-hood',[[.328,.017,.024,-.143,0],[.293,.103,.119,-.107,.16],[.24,.15,.189,-.056,.29],
    [.163,.184,.236,-.038,.53],[.087,.189,.246,-.038,.696],[-.017,.189,.231,-.028,.617],
    [-.142,.178,.208,-.008,.53],[-.187,.191,.194,0,.43],[-.21,.205,.18,0,.44]],
    '#686965','#b29d7e',.009,-.008)
  const shade=oval(head,[0,.041,-.021],[.157,.217,.151],soot)
  shade.material=deep
  for (const s of sides) {
    const rim: Point[]=[[s*.048,.242,.126],[s*.102,.159,.165],[s*.128,.086,.158],
      [s*.115,-.02,.16],[s*.095,-.125,.173],[s*.072,-.176,.181]]
    for(let i=1;i<rim.length;i++) limb(head,rim[i-1],rim[i],.011,.012,'#917c61')
  }
  return root
}
