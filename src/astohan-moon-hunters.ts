import { anatomy, dusk, gold, ivory, leather, mount, pivot, sides, steel } from './astohan-monster-anatomy'

/** Три разных профиля звериной головы. У гиены — гребень и пятна, у крысы — резцы и вибриссы. */
export function moonHunter(name: 'werewolf'|'wererat'|'gnoll-warrior') {
  const rat = name==='wererat', wolf = name==='werewolf'
  const { root, oval, loft, limb, iris, fang, rock, tuft, ring, arm, girdle, pawLeg } =
    anatomy(name,rat?'#ff4461':wolf?'#80efff':'#ffc442')
  const coat = rat?'#96766a':wolf?'#455978':'#cd803c'
  const paws = rat?'#ce8372':wolf?'#283250':'#60352b'
  const pale = rat?'#f0c699':wolf?'#adc4d2':'#ffe19a'
  const mane = rat?'#573848':wolf?'#1f263d':'#572733'
  const vest = rat?'#274259':wolf?coat:'#883735', trim = wolf?steel:gold
  const shoulder = rat?.217:wolf?.371:.313
  const pelvis = rat?.59:wolf?.823:.871
  const body = pivot(root,'torso',[0,pelvis,0])
  loft(body, [[0,-.116,0,.199,.149,dusk],[0,.042,-.01,.184,.146,vest],
    [0,.247,-.058,shoulder*.81,.187,vest],[0,.497,-.01,shoulder*1.12,shoulder*.68,vest],
    [0,.626,.015,shoulder,.187,coat],[0,.766,.121,shoulder*.58,.141,mane]],16)
  girdle(body,rat?.202:.224,.184,trim,rat?'#87354c':wolf?'#6a3b46':'#e09239',rat?.172:.242)
  if (rat) {
    for(let i=0;i<4;i++) {
      const y = .123+i*.092
      limb(body,[-.09,y,.092],[.084,y+.034,.112],.016,.016,leather)
      oval(body,[.078,y+.032,.114],[.023,.024,.021],gold)
    }
    for (let i=0;i<3;i++) oval(body,[0,.492+i*.041,0],[.294-i*.016,.062,.243],i===1?'#bd5341':'#8b3041')
  } else {
    for(let j=0;j<4;j++) tuft(body,[0,.531-j*.096,.162-j*.012],[0,.29-j*.075,.194-j*.022],.121-j*.014,pale,coat)
    for(let j=0;j<7;j++){
      const y = .223+j*.072
      tuft(body,[0,y,-.178+.035*(j-3)**2/5],[0,y+(wolf?.125:.224),-.344+j*.013],.101,mane,wolf?coat:'#a84827',-.052)
    }
    if(!wolf) {
      limb(body,[-.256,.578,.132],[.136,.069,.167],.048,.036,leather)
      for(let j=0;j<4;j++) fang(body,-.185+j*.077,.51-j*.098,.196,-.124,.033,.026)
    }
  }
  const tail = pivot(body,'tail',[0,-.064,-.127])
  if(rat) {
    loft(tail, [[0,0,0,.062,.064,mane],[.042,-.164,-.168,.049,.047,paws],
      [.169,-.346,-.314,.036,.035,paws],[.283,-.411,-.371,.031,.033,paws],
      [.408,-.439,-.413,.028,.03,paws],[.523,-.424,-.462,.025,.026,paws],
      [.617,-.377,-.532,.022,.021,'#a94e57'],[.698,-.308,-.59,.019,.018,paws],
      [.729,-.222,-.623,.015,.013,paws],[.714,-.142,-.638,.012,.011,paws],
      [.645,-.084,-.636,.006,.007,pale]],10)
  } else {
    loft(tail, [[0,0,0,.074,.071,mane],[.081,-.171,-.175,.113,.11,coat],
      [.196,-.277,-.347,.133,.125,coat],[.324,-.338,-.554,.073,.098,wolf?pale:mane],
      [.446,-.279,-.692,.008,.006,wolf?pale:mane]],12)
    if(!wolf)tail.scale.setScalar(.68)
    for(let i=0;i<3;i++) tuft(tail,[.128+i*.09,-.26,-.266-i*.102],[.199+i*.11,-.428,-.359-i*.121],.071,coat,wolf?pale:mane)
  }
  const head = pivot(body,'head',[0,rat?.604:.643,rat?.154:.22])
  if(rat) head.scale.setScalar(1.09)
  oval(head,[0,.039,.013],[.223,.232,.214],coat)
  const nose = rat?.373:wolf?.397:.336
  loft(head, [[0,.023,.05,.195,.141,coat],[0,-.011,.168,.161,.103,coat],
    [0,-.031,nose-.068,rat?.075:.119,.072,pale],[0,-.037,nose,.072,.054,paws]],14)
  oval(head,[0,-.014,nose],[rat?.052:.094,.057,.046],rat?'#bc5b69':dusk)
  const jaw = pivot(head,'jaw',[0,-.063,.094])
  oval(jaw,[0,-.097,.087],[.134,.064,nose*.39],pale)
  oval(jaw,[0,-.071,.117],[.124,.046,nose*.38],'#49192c')
  for(const s of sides) {
    if(rat) {
      const ear = mount(head,[s*.207,.19,-.05])
      ear.rotation.y = s*.5
      oval(ear,[0,0,0],[.128,.145,.045],mane)
      oval(ear,[0,0,.014],[.099,.12,.046],paws)
      oval(ear,[.012*s,.004,.03],[.067,.089,.039],'#8b4756')
      ring(ear,[s*.074,-.105,.023],.038,.009)
      oval(head,[s*.085,-.071,.269],[.077,.064,.071],pale)
      limb(head,[s*.032,-.082,.319],[s*.028,-.183,.325],.032,.023,ivory,'#d7a658',6)
      for(let i=-1;i<=1;i++) limb(head,[s*.123,-.053+i*.021,.292],[s*.337,-.105+i*.083,.331-i*.042],.006,.002,mane,pale,6)
    } else {
      const ear = mount(head,[s*.145,.159,-.04])
      ear.rotation.z = -s*(wolf?.308:.63)
      loft(ear, [[0,0,0,.083,.061,mane],[0,.112,-.022,.094,.056,coat],
        [0,wolf?.276:.176,-.04,wolf?.012:.067,.033,mane],[0,wolf?.292:.209,-.054,.003,.003,mane]],10)
      tuft(ear,[0,.079,.041],[0,wolf?.231:.164,.009],.057,'#af6253',pale,.011)
      for(let n=0;n<3;n++) fang(head,s*(.064+n*.031),-.064,nose-.049-n*.056,n===1?-.118:-.071,.024)
      fang(jaw,s*.078,-.119,.171,.082,.022)
      for(let i=0;i<4;i++) {
        const y = .084-i*.082
        tuft(head,[s*.157,y,.074],[s*(.342-i*.018),y-.113-i*.024,-.009],.087,i>1?pale:coat,mane)
        tuft(body,[s*.207,.585-.042*i,.109],[s*(.317-.029*i),.434-.073*i,.197],.087,wolf?coat:mane,pale)
      }
    }
    iris(head,s*.122,.047,.19,rat?.039:.052,rat?'rodent':'hound')
    tuft(head,[s*.036,.083,.216],[s*.243,.156,.101],.047,mane,coat)
    const leg = pawLeg(s,[s*.126,pelvis,0],rat?.78:wolf?1.09:1,rat?vest:coat,paws,paws)
    if(!rat) for(let j=0;j<3;j++) tuft(leg,[s*.141,-.125-j*.062,.031],[s*.238,-.242-j*.079,-.121],.064,coat,paws,-.033)
    const parts = arm(body,s,[s*shoulder*.911,.515,.016],rat?.866:wolf?1.205:1.04,coat,wolf?coat:leather,paws,!wolf&&s<0)
    parts.arm.rotation.z = s*(wolf?.314:rat?.17:.224)
    parts.fore.rotation.x = s>0?-.283:.019
    if(wolf) {
      for(let n=0;n<4;n++) {
        tuft(parts.arm,[s*.08,.042-n*.048,.006],[s*(.271+n*.021),-.045-n*.071,-.069],.082,mane,coat)
        tuft(parts.fore,[s*.072,-.018-n*.044,n*.038],[s*.168,-.149-n*.025,-.104+n*.039],.041,coat,pale)
      }
      for(let n=0;n<3;n++) tuft(body,[s*(.126+n*.063),.62,.125],[s*(.081+n*.061),.34,.235],.082,coat,pale)
    } else if(rat) {
      oval(parts.arm,[s*.033,-.062,0],[.167,.191,.17],vest)
      limb(parts.arm,[s*.06,-.134,0],[s*.077,-.186,0],.156,.144,leather,gold)
    } else {
      for(let i=0;i<7;i++) {
        const x = .109+(i%3)*.035, y = -.056-i*.035
        oval(parts.arm,[s*x,y,.078-(i%3)*.028],[.026,.035,.028],mane)
        oval(leg,[s*(.113+(i%3)*.032),y,.156-(i%3)*.028],[.026,.031,.023],mane)
      }
      if(s>0) {
        rock(parts.arm,[s*.036,.037,0],[.196,.148,.194],steel)
        for(let i=-1;i<=1;i++) tuft(parts.arm,[s*.103,.131,i*.083],[s*.212,.318-.062*Math.abs(i),i*.152],.042,leather,ivory)
      }
    }
    if(!wolf&&s<0) {
      const blade = mount(parts.fist,[0,0,.053])
      blade.rotation.set(rat?.983:.19,-.3,rat?.334:.231)
      const h = rat?.492:1.039
      limb(blade,[0,rat?-.179:-.502,0],[0,h-.031,0],.027,.023,leather,gold)
      if(rat) limb(blade,[-.127,.151,0],[.127,.151,0],.027,.027,gold)
      else for(let j=0;j<3;j++) tuft(blade,[0,h-.065,0],[.066+j*.047,h-.186-j*.062,-.067],.042,'#ad2832',gold)
      loft(blade, [[0,rat?.146:h-.017,0,.046,.027,steel],[0,h+.033,0,.082,.024,steel],
        [rat?-.071:0,h+.247,0,.003,.003,ivory]],6,.46)
      limb(blade,[0,h-.036,0],[0,h,0],.051,.045,gold)
    }
  }
  if(!rat) for(let i=-2;i<=2;i++) tuft(head,[i*.058,.209,0],[i*.094,wolf?.275:.392,-.148],.068,mane,coat,-.025)
  return root
}
