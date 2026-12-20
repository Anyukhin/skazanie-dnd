import { paintMarket } from './mittlayd-paving'
import type { Building } from './buildings'
import { places } from './world'

const squares = [
  {id:'astohan-stormberg',radius:13.6,tint:'1.,1.,1.'},
  {id:'astohan-mittlayd',radius:0,tint:'.81,.88,.94'},
  {id:'astohan-redstone',radius:10.4,tint:'1.03,.72,.56'},
]
// Положительное расстояние внутри мощёной полосы, отрицательное снаружи.
// Боковые улицы огибают кварталы, две площади расширяют поперечный тракт.
function street(x:number,z:number) {
  const u=Math.abs(x)
  return Math.max(
    13.6-Math.hypot(x,z),
    Math.min(x+119,-58-x,2.1-Math.abs(z+33)),
    Math.min(z+94,-32-z,3.15-Math.abs(x+100)),
    Math.min(20-Math.abs(x+100),7.2-Math.abs(z+88)),
    Math.min(75-u,2.4-Math.abs(z)),
    Math.min(13-Math.abs(u-45),9.2-Math.abs(z)),
    Math.min(2.4-u,77-z,z+14),
    Math.min(2.1-u,z+49,-30-z),
    Math.min(32-u,1.7-Math.abs(z+13)),
    Math.min(60-u,1.8-Math.abs(z+33)),
    Math.min(32-u,1.45-Math.abs(z+49)),
    Math.min(60-u,1.95-Math.abs(z-29)),
    Math.min(60-u,1.6-Math.abs(z-53)),
    Math.min(1.75-Math.abs(u-32),z+50,54-z),
    Math.min(1.5-Math.abs(u-59),z+34,54-z)
  )
}

// Подъезды ограничены ближайшей улицей. Кэш строится после расстановки домов.
type Approach = {x:number,z:number,rx:number,rz:number}
let approaches: Approach[] = []
export function connectTownEntrances(buildings: Building[]) {
  const place=places.find(p=>p.id==='astohan-stormberg')!
  approaches=buildings.filter(b=>b.placeId===place.id).map(b=>{
    const s=Math.sin(b.yaw), c=Math.cos(b.yaw)
    const x=b.x-place.x+s*(b.depth/2-1), z=b.z-place.z+c*(b.depth/2-1)
    let length=0
    while(length<12 && street(x+s*length,z+c*length)<.5) length+=.25
    const dx=s*length/2, dz=c*length/2
    return {x:x+dx,z:z+dz,rx:Math.abs(dx)+1.2,rz:Math.abs(dz)+1.2}
  })
}
export function stormbergPaving(x:number,z:number) {
  let d=street(x,z)
  for(const a of approaches) {
    const dx=a.rx-Math.abs(x-a.x)
    if(dx>d) d=Math.max(d,Math.min(dx,a.rz-Math.abs(z-a.z)))
  }
  return d
}

const size=504
export function pavingAtlas(buildings:Building[]) {
  // R — камень, G — тень у цоколя в столице или переулки в Митглайде. Расчёт один раз при загрузке.
  const pixels=new Uint8Array(size*size*squares.length*2)
  const code=squares.map(({id,radius,tint},index)=>{
    const place=places.find(p=>p.id===id)!
    const town=id==='astohan-stormberg'
    const market=id==='astohan-mittlayd'
    const span=town ? 288 : 104
    const entrances=town || market ? [] : buildings.filter(b=>b.placeId===id).map(b=>({
      dx:b.x-place.x,dz:b.z-place.z,c:Math.cos(b.yaw),s:Math.sin(b.yaw),depth:b.depth/2
    }))
    if(market) paintMarket(pixels.subarray(2*index*size*size,2*(index+1)*size*size),size,span,buildings)
    else for(let i=0;i<size;i++) for(let j=0;j<size;j++) {
      const x=((j+.5)/size-.5)*span, z=((i+.5)/size-.5)*span
      const r=Math.sqrt(x*x+z*z)
      let d=town ? stormbergPaving(x,z) : radius-r
      for(const door of entrances) {
        const a=x-door.dx, b=z-door.dz
        const local=a*door.s+b*door.c
        const wide=1.46+Math.max(0,local-door.depth)*.055
        d=Math.max(d,Math.min(wide-Math.abs(a*door.c-b*door.s),local-door.depth+1.3,-x*door.s-z*door.c))
      }
      pixels[2*((index*size+i)*size+j)]=Math.min(255,Math.max(0,128+d*90))
    }
    if(town)for(const b of buildings){
      if(b.placeId!==id)continue
      const scale=size/span,c=Math.abs(Math.cos(b.yaw)),s=Math.abs(Math.sin(b.yaw))
      const x=(b.x-place.x+span/2)*scale,z=(b.z-place.z+span/2)*scale
      const w=(b.width*c+b.depth*s)*scale/2,d=(b.depth*c+b.width*s)*scale/2
      for(let j=Math.max(0,Math.floor(x-w-10));j<Math.min(size,x+w+10);j++)
        for(let i=Math.max(0,Math.floor(z-d-10));i<Math.min(size,z+d+10);i++){
          const gap=Math.hypot(Math.max(0,Math.abs(j+.5-x)-w),Math.max(0,Math.abs(i+.5-z)-d))/scale
          const at=2*((index*size+i)*size+j)+1
          pixels[at]=Math.max(pixels[at],Math.round(255*Math.exp(-1.72*gap)))
        }
    }
    return `
      offset=p-vec2(${place.x}.,${place.z}.);
      if(max(abs(offset.x),abs(offset.y))<${span/2-1}.){
        float r=length(offset);
        vec2 pavingSample=texture2D(uPaving,(offset+vec2(${span/2}.,${span/2+span*index}.))/vec2(${span}.,${span*squares.length}.)).rg;
        float mask=pavingSample.r;
        ${market?`
        // У ворот камни постепенно редеют. На торгу глина заполняет стыки
        // под колёсами, а на задворках переходит в утоптанные переулки.
        float alley=pavingSample.g+.13*turf+.09*fleck+.19*mottling;
        float grit=grain(p*7.7)-.5;
        float clay=max(smoothstep(.22,.65,alley),smoothstep(.08,.38,mask+.15*turf));
        vec3 earth=vec3(.314,.199,.104)*(1.+.26*turf+.33*mottling+.32*fleck+.22*grit-.18*rut);
        // Обочины у въездов сходят на нет вдоль колеи.
        earth=mix(earth,dust*(1.+fleck*.36+turf*.2),smoothstep(27.,35.,r)*(1.-smoothstep(1.6,4.6,d)));
        diffuseColor.rgb=mix(diffuseColor.rgb,earth,clay);
        float gate=1.-smoothstep(14.,31.,r+3.*mottling);
        float sideRoad=gate*(1.-smoothstep(1.72,2.52,shoulder));
        float apron=max(sideRoad,smoothstep(.35,.68,mask+.14*turf+.13*fleck+.21*mottling));
        `:`
        float gate=1.-smoothstep(${place.radius-8}.,${place.radius+2}.,r);
        float sideRoad=gate*(1.-smoothstep(1.70,2.38,shoulder));
        float apron=max(sideRoad,smoothstep(.33,.64,mask+.08*turf+.11*fleck));
        `}
        if(apron>0.) {
          vec2 tc=offset+vec2(.014*turf,.011*fleck);
          vec2 tile=tc/vec2(.63,.39);
          tile.x+=.5*mod(floor(tile.y),2.);
          float hue=grain(floor(tile)+.5);
          vec2 rim=abs(fract(tile)-.5);
          float seam=max(rim.x,rim.y);
          float detail=1.-smoothstep(.06,.35,fwidth(r));
          float mortar=smoothstep(.414,.50,seam)*detail;
          float bevel=(smoothstep(.34,.45,seam)-smoothstep(.45,.5,seam))*detail;
          vec3 stone=mix(vec3(.216,.195,.174),vec3(.415,.36,.282),hue);
          ${market?`
          // Ряд за рядом брусчатка стирается по-разному. Сохраняем
          // общее направление кладки на пересечениях проездов.
          float wear=smoothstep(.13,.48,.65*mottling+.28*turf+.24*grit+.18*rut+.19*(.5-hue));
          apron*=1.-.72*wear;
          stone*=1.-.13*rut;
          `:`
          float band=max(1.-smoothstep(.18,.22,abs(r-${radius-.49})),1.-smoothstep(.16,.19,abs(r-3.4)));
          stone=mix(stone,vec3(.162,.143,.126),band*.8);
          if(r<3.21) {
            float angle=atan(offset.y,offset.x);
            float ray=pow(max(0.,1.-abs(fract(angle*1.27323954+.5)-.5)*2.),2.3);
            float star=1.-smoothstep(.0,.08,r-(.92+ray*(1.71+.38*cos(4.*angle))));
            stone=mix(stone,vec3(.108,.105,.098),star*.83);
            float disc=1.-smoothstep(.52,.63,r);
            stone=mix(stone,vec3(.49,.298,.112),disc);
          }
          `}
          stone*=vec3(${tint});
          ${town?`
          // Мокрый сланец у рыбы и тёплая охра у хлебных рядов.
          float east=smoothstep(23.,46.,offset.x);
          float west=smoothstep(23.,46.,-offset.x);
          stone*=mix(vec3(1.),vec3(.69,.86,.98),east*.76);
          stone*=mix(vec3(1.),vec3(1.09,.90,.77),west*.86);
          float edge=abs(max(abs(abs(offset.x)-45.)-11.9,abs(offset.y)-8.1));
          float trim=1.-smoothstep(.12,.23,edge);
          stone=mix(stone,vec3(.115,.106,.08)*(1.+hue*.56),.84*trim);
          float worn=1.-smoothstep(.04,.28,abs(abs(offset.y+.04*turf)-.94));
          stone*=1.-.14*worn*smoothstep(15.,26.,abs(offset.x));
          `:''}

          stone*=1.+.21*fleck+.13*turf+.12*mottling-.54*mortar+.16*bevel;
          if(wetness>0.){
            // Тёмные швы и отражение неба под скользящим углом. На ближних
            // плитах в углублениях расходятся круги от отдельных капель.
            float pool=smoothstep(.04,.30,mottling+.29*turf+.16*fleck+.22*(.5-hue));
            float viewHeight=abs(cameraPosition.y-landHeight);
            float grazing=1.-viewHeight/max(.01,length(vec3(cameraPosition.xz-p,viewHeight)));
            float shine=(.08+.61*pool+.13*hue)*(.15+.85*grazing*grazing);
            vec2 cell=p*2.;
            float phase=fract(uTime*1.9+grain(floor(cell)+.5)*13.);
            float ring=abs(length(fract(cell)-.5)-phase*.42);
            float ripple=(1.-smoothstep(.0,.047,ring))*(1.-phase)*detail*pool*precipitation;
            stone*=1.-wetness*(.35+.23*pool);
            totalEmissiveRadiance+=wetSky*wetness*apron*(1.-mortar)*(.15*ripple+shine);
          }
          diffuseColor.rgb=mix(diffuseColor.rgb,stone,apron);
        }
        ${market?'':'diffuseColor.rgb*=1.-pavingSample.g*.47;'}
      }`
  }).join('\n')
  return {pixels,code,size,rows:size*squares.length}
}
