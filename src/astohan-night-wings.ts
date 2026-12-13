import type { Group } from 'three'
import { anatomy, dusk, gold, hand, ivory, mount, pivot, sides, steel, type Anatomy, type Point } from './astohan-monster-anatomy'

/** Между пальцами перепонка провисает, её верхний край лежит на дуге предплечья. */
export function batWing(kit: Anatomy, body: Group, s: number, anchor: Point, size: number, bone: string, membrane: string) {
  const { loft, limb, tuft } = kit
  const wing=pivot(body,'wing-'+hand(s),anchor)
  wing.scale.setScalar(size)
  const knuckle: Point=[s*.428,.483,-.22]
  const outer: Point=[s*.805,.268,-.343]
  loft(wing, [[0,0,0,.071,.074,bone],[s*.202,.106,-.131,.053,.056,bone],
    [...knuckle,.049,.048,bone],[...outer,.039,.037,bone],
    [s*.992,-.108,-.471,.004,.004,ivory]],9,0,[0,0,1])
  tuft(wing,knuckle,[s*.481,.637,-.206],.038,bone,ivory,.027)
  const web: [number,number,number,number][] = [
    [.021,.015,-.154,-.03],[.18,.09,-.116,-.126],[.296,.261,-.302,-.163],
    [.391,.434,-.19,-.205],[.441,.477,-.187,-.224],[.587,.386,-.314,-.274],
    [.629,.364,-.241,-.294],[.731,.307,-.16,-.322],[.806,.264,-.206,-.352],
    [.891,.104,-.098,-.401],[.991,-.11,-.115,-.469],
  ]
  loft(wing,web.map(([x,high,low,z])=>[s*x,(high+low)/2,z,(high-low)/2,.022,membrane]),10,0,[0,1,0],[s,0,0])
  for(const j of [2,5,8]) {
    const [x,,y,z]=web[j]
    const end: Point=[s*x,y,z]
    limb(wing,knuckle,end,.026,.016,bone)
    tuft(wing,end,[s*(x+.021),y-.098,z-.022],.019,bone,ivory,0)
  }
  return wing
}

export function familiar(imp: boolean) {
  const kit=anatomy(imp?'imp':'homunculus',imp?'#ffe128':'#48ffe3')
  const {root,oval,loft,limb,iris,fang,tuft,rock,ring,pawLeg,arm}=kit
  const skin=imp?'#bf382c':'#38848b', dark=imp?'#52152b':'#1a4156'
  const pale=imp?'#fc8f43':'#91c7ac', trim=imp?'#912333':'#b27535'
  root.userData.floating=true
  const body=pivot(root,'torso',[0,.382,0])
  loft(body, [[0,-.091,0,.115,.139,dark],[0,.043,0,.163,.147,skin],
    [0,.163,.011,imp?.139:.186,.152,skin],[0,.316,.003,.195,.134,skin],[0,.422,.033,.098,.103,dark]],14)
  oval(body,[0,.145,.096],[.131,.188,.076],pale)
  const head=pivot(body,'head',[0,.461,.103])
  if(!imp)head.scale.setScalar(1.134)
  oval(head,[0,.091,0],[.252,.257,.244],skin)
  const jaw=pivot(head,'jaw',[0,-.061,.051])
  oval(jaw,[0,-.044,.109],[.155,.076,.114],pale)
  oval(jaw,[0,-.011,.137],[.152,.044,.094],dusk)
  for(const s of sides) {
    const wing=batWing(kit,body,s,[s*.127,.307,-.063],imp?.749:.564,dark,imp?'#8f2032':'#cd763d')
    wing.rotation.y=s*(imp?.081:.372)
    const leg=pawLeg(s,[s*.079,.376,0],.581,skin,skin,dark)
    leg.rotation.x=s<0?.488:-.211
    const parts=arm(body,s,[s*.16,.306,.009],imp?.651:.566,skin,imp?skin:trim,skin)
    parts.arm.rotation.z=s*(imp?.694:.216)
    parts.fore.rotation.x=s>0?-.583:-.192
    loft(head, [[s*.164,.109,-.041,.071,.061,dark],[s*.302,.104,-.057,.106,.067,skin],
      [s*.428,.182,-.104,.061,.041,pale],[s*.526,.281,-.139,.001,.002,skin]],10,0,[0,1,0])
    tuft(head,[s*.251,.091,.005],[s*.478,.23,-.086],.063,imp?'#ec784b':'#c68959',pale,.011)
    if(imp) {
      loft(head, [[s*.124,.241,-.021,.096,.088,dark],[s*.211,.337,-.031,.076,.069,'#8e472a'],
        [s*.241,.475,-.096,.045,.041,'#eba055'],[s*.174,.605,-.076,.002,.003,ivory]],10,.089)
      iris(head,s*.118,.083,.213,.058,'infernal')
      tuft(head,[s*.027,.109,.232],[s*.252,.241,.124],.048,dark,skin,.019)
      tuft(head,[s*.173,.037,.144],[s*.319,-.009,.095],.052,skin,pale)
      for(let i=0;i<3;i++) fang(head,s*(.041+i*.043),-.034,.231-i*.011,i===2?-.103:-.056,.022)
    } else {
      oval(head,[s*.129,.097,.171],[.123,.133,.086],dark)
      oval(head,[s*.127,.103,.219],[.095,.098,.061],'eye')
      oval(head,[s*.127,.103,.254],[.045,.074,.035],dusk)
      ring(head,[s*.127,.102,.236],.113,.016)
      limb(head,[s*.212,.127,.167],[s*.244,.153,-.088],.028,.028,gold)
      fang(jaw,s*.077,-.063,.232,.078,.018)
      rock(body,[s*.067,.187,.161],[.031,.03,.021],gold)
    }
  }
  if(imp) {
    tuft(head,[0,-.092,.157],[0,-.278,.207],.078,dark,skin)
    tuft(head,[0,.063,.21],[0,-.029,.312],.048,skin,pale)
    for(let i=0;i<3;i++) tuft(head,[0,.261,.063-i*.081],[0,.44-i*.034,-.037-i*.134],.061,dark,pale)
    const tail=pivot(body,'tail',[0,-.061,-.096])
    loft(tail, [[0,0,0,.043,.041,dark],[.101,-.127,-.144,.038,.033,skin],
      [.284,-.162,-.157,.032,.031,skin],[.475,-.11,-.117,.027,.028,skin],
      [.596,.015,-.083,.022,.023,skin],[.637,.168,-.046,.018,.019,pale]],10)
    loft(tail, [[.628,.094,-.047,.096,.03,dark],[.643,.184,-.039,.061,.024,skin],
      [.607,.338,-.014,.003,.004,ivory]],7,.21)
  } else {
    loft(head, [[0,.238,-.04,.218,.221,trim],[0,.273,-.041,.216,.209,gold],
      [0,.357,-.031,.157,.148,steel],[0,.407,-.03,.057,.063,gold]],14)
    limb(head,[0,.395,-.036],[0,.474,-.026],.032,.024,trim,gold)
    oval(head,[0,.492,-.026],[.041,.041,.041],'eye')
    limb(body,[0,.26,.013],[0,.312,.019],.199,.186,dark,gold)
    ring(body,[0,.232,.176],.049)
    limb(head,[-.031,.11,.235],[.031,.11,.235],.014,.014,gold)
    rock(head,[0,.002,.237],[.042,.042,.032],pale)
  }
  return root
}

export function vrock() {
  const {root,oval,loft,tuft,iris,limb,pawLeg,arm}=anatomy('vrock','#ffbc39')
  const quill='#322541', plume='#51447b', blue='#537ba2', skin='#bd513e', beak='#efa74a'
  const body=pivot(root,'torso',[0,.843,0])
  loft(body, [[0,-.134,0,.188,.154,quill],[0,.12,-.039,.241,.204,plume],
    [0,.386,-.044,.409,.288,blue],[0,.58,-.021,.384,.263,quill],
    [0,.766,.056,.241,.192,plume],[0,.814,.181,.159,.144,skin]],14)
  const head=pivot(body,'head',[0,.737,.245])
  loft(head, [[0,-.065,-.151,.13,.118,skin],[0,.133,-.064,.128,.116,'#e28a5d'],
    [0,.21,.128,.17,.148,skin],[0,.159,.229,.152,.142,skin]],14)
  loft(head, [[0,.165,.191,.132,.122,'#ac5934'],[0,.134,.31,.141,.109,beak],
    [0,.102,.431,.097,.076,beak],[0,.037,.493,.058,.049,'#a45233'],
    [0,-.074,.503,.023,.023,dusk],[0,-.113,.458,.003,.004,dusk]],12)
  const jaw=pivot(head,'jaw',[0,.091,.194])
  loft(jaw, [[0,0,0,.113,.056,skin],[0,-.062,.137,.107,.041,'#86442c'],
    [0,-.053,.256,.013,.009,beak]],11)
  const tail=pivot(body,'tail',[0,-.029,-.112])
  for(let n=-3;n<=3;n++) tuft(tail,[n*.038,0,0],[n*.103,-.369+.043*Math.abs(n),-.535],.079,plume,blue,-.029)
  for(const s of sides) {
    iris(head,s*.119,.203,.226,.05,'raptor')
    tuft(head,[s*.063,.236,.297],[s*.211,.312,.07],.053,plume,blue)
    oval(head,[s*.098,.153,.379],[.018,.017,.041],dusk)
    tuft(head,[s*.116,.138,.141],[s*.103,-.111,.182],.048,skin,beak)
    for(let j=0;j<5;j++){
      tuft(body,[s*(.113+j*.043),.622,.179-j*.021],
        [s*(.217+j*.071),.843-j*.039,.224-j*.053],.093,j%2?'#e7ccae':'#c89f87',ivory)
      tuft(body,[s*.141,.532-j*.087,.173-j*.021],[s*.026,.293-j*.071,.238-j*.026],.101,j%2?plume:blue,quill)
    }
    const leg=pawLeg(s,[s*.135,.834,0],.956,plume,beak,'#bd6e32')
    for(let j=0;j<3;j++) {
      const y=-.661-j*.058
      limb(leg,[s*.144,y,-.089+j*.031],[s*.145,y-.029,-.073+j*.031],.078,.074,beak,'#87512e')
      tuft(leg,[s*.139,-.086-j*.06,.015],[s*.211,-.301-j*.05,-.072],.081,plume,blue)
    }
    const wing=pivot(body,'wing-'+hand(s),[s*.226,.561,-.132])
    loft(wing, [[0,0,0,.154,.124,quill],[s*.288,.203,-.166,.149,.106,plume],
      [s*.533,.293,-.274,.17,.111,blue],[s*.784,.241,-.391,.109,.089,plume],
      [s*1.019,.067,-.483,.035,.038,quill]],12,0,[0,1,0])
    for(let i=0;i<11;i++) {
      const t=i/10,x=.149+t*.729,y=.083+.201*Math.sin(t*2.83),z=-.094-t*.348
      const length=.691+.154*Math.cos(t*2.83)
      loft(wing, [[s*x,y,z,.089,.059,plume],[s*(x+.089),y-.171,z-.088,.119,.062,blue],
        [s*(x+.161+t*.124),y-length*.708,z-.191,.086,.041,i%2?quill:plume],
        [s*(x+.189+t*.261),y-length,z-.316,.005,.009,quill]],8,.174)
      tuft(wing,[s*x,y+.037,z+.044],[s*(x+.137),y-.279,z+.017],.085,i%2?plume:blue,'#9cc8d4')
    }
    const parts=arm(body,s,[s*.317,.445,.087],1.041,plume,blue,'#b57644')
    parts.arm.rotation.z=s*.491
    parts.fore.rotation.x=-.381
    for(let j=0;j<3;j++)tuft(parts.arm,[s*.121,-.061-j*.067,0],[s*.246,-.191-j*.066,-.129],.07,blue,quill)
  }
  return root
}
