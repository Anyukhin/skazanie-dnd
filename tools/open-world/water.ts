import { projectSurface } from './terrain-projection'
import * as T from 'three'
import {airShader,airStart,airEnd,airColor,sunVector} from './atmosphere'
import {nightLight,amberLight} from './daylight'
import { moorings } from './harbor'
import { ships, wharf } from './harbor-plan'
import { width, depth } from './terrain-grid'

// Один раз записываем расстояние до ватерлинии и свай. Даже у самого
// причала фрагментный шейдер не перебирает все корпуса и опоры.
function dockMask() {
  const size=704, pixels=new Uint8Array(size*size).fill(255)
  function stamp(x:number,z:number,rx:number,rz:number,rounded:boolean) {
    const u=(x-1172)*6.4, v=(z-130)*6.4
    const a=rx*6.4, b=rz*6.4
    for(let i=Math.max(0,Math.floor(v-b-13));i<Math.min(size,v+b+13);i++) {
      for(let j=Math.max(0,Math.floor(u-a-13));j<Math.min(size,u+a+13);j++) {
        const dx=Math.abs(j+.5-u), dz=Math.abs(i+.5-v)
        const d=rounded ? (Math.hypot(dx/a,dz/b)-1)*Math.min(a,b) : Math.hypot(Math.max(0,dx-a),Math.max(0,dz-b))
        const k=i*size+j
        pixels[k]=Math.min(pixels[k],Math.max(0,Math.round(d*20)))
      }
    }
  }
  for(const [x,z,s,yaw] of moorings) {
    const cross=Math.abs(Math.sin(yaw))>.5
    stamp(x,z,s*(cross?1.84:.49),s*(cross ? .49 : 1.84),true)
  }
  for(const {x,z,length,beam} of ships)stamp(x,z,length*.485,beam*.46,true)
  for(const sign of [-1,1]) {
    for(const {x,z,cross} of wharf) {
      if(cross)stamp(x+1.64*sign,z,.28,.44,false)
      else stamp(x,z+1.64*sign,.44,.28,false)
    }
    for(let x=1192;x<=1212;x+=4) stamp(x,216+1.64*sign,.44,.28,false)
    for(let z=204;z<=228;z+=4) stamp(1216+1.64*sign,z,.28,.44,false)
  }
  const map=new T.DataTexture(pixels,size,size,T.RedFormat)
  map.minFilter=map.magFilter=T.LinearFilter
  map.needsUpdate=true
  return map
}

// Все участки, включая внешнее море, вычисляют одну фазу в мировых
// координатах. Вдали ослабляем короткие волны раньше, чем они начнут рябить.
const shared = `
  uniform float uTime, uHorizon, uNight, uAmber;
  uniform sampler2D uDepth;
  varying vec2 vAtlas;
  varying vec3 vSurface;
  varying vec4 vWave;
  float bed(vec2 p) {
    float depth=(texture2D(uDepth,(p+1.)/vec2(${width+2}.,${depth+2}.)).r*255.-32.)/24.;
    float edge=max(-p.y,p.x-${width}.);
    return mix(depth,8.,smoothstep(0.,24.,edge));
  }
`
const vertexShader = shared + `
  void main(){
    vAtlas=uv;
    vec2 p=uv;
    float ocean=smoothstep(-32.,35.,.626*(p.x-880.)-p.y+22.);
    float fishDock=length(max(abs(p-vec2(1209.,216.))-vec2(17.,17.),0.));
    float wharves=length(max(abs(p-vec2(1226.,171.))-vec2(48.,32.),0.));
    float shelter=1.-smoothstep(0.,20.,min(fishDock,wharves));
    float dist=length(vec3(cameraPosition.xz-position.xz,cameraPosition.y));
    float roll=mix(.055,1.,ocean)*(1.-shelter*.995)*smoothstep(.0,4.2,bed(p));
    vec4 x=vec4(.155,.31,-.27,.64);
    vec4 z=vec4(-.18,-.087,.39,.27);
    vec4 phase=x*position.x+z*position.z+uTime*vec4(1.47,1.81,-2.14,2.52);
    vec2 warp=sin(p*vec2(.078,.093)+p.yx*vec2(.064,-.048)+uTime*vec2(.32,-.27));
    phase+=vec4(warp.x*1.12,warp.y*1.66,warp.x-warp.y,warp.y*.62);
    vec4 amp=vec4(.52,.36,.225,.093)*roll;
    amp.xy*=vec2(.97+.21*warp.y,.95-.25*warp.x);
    amp.zw*=1.-smoothstep(95.,230.,dist);
    amp*=1.-smoothstep(.38*uHorizon,.7*uHorizon,dist);
    vec4 s=sin(phase), c=cos(phase);
    vec4 tangent=amp*c*(1.+.42*s);
    float h=dot(amp,s+.21*s*s-.105);
    vSurface=vec3(position.x,h,position.z);
    vWave=vec4(dot(tangent,x),dot(tangent,z),ocean,shelter);
    gl_Position=projectionMatrix*viewMatrix*vec4(vSurface,1.);
  }
`
const fragmentShader = shared + airShader + `
  uniform float airStart,airEnd;
  uniform vec3 airColor,skySun;
  uniform sampler2D uGrain, uDock;
  float grain(vec2 p){return texture2D(uGrain,p/256.).r;}
  void main(){
    vec2 p=vSurface.xz;
    vec3 eye=cameraPosition-vSurface;
    float dist=length(eye);
    vec3 V=eye/max(.001,dist);
    vec3 L=skySun;
    float sea=vWave.z, shelter=vWave.w;
    float depth=max(.0,bed(vAtlas)+vSurface.y);
    float farView=smoothstep(220.,650.,cameraPosition.y);
    float footprint=max(length(dFdx(p)),length(dFdy(p)));
    float detail=1.-smoothstep(.052,.7,footprint);
    vec2 drift=vec2(.64,-.39)*uTime;
    vec2 q=vec2(dot(p,vec2(.87,.49)),dot(p,vec2(-.49,.87)));
    float swell=(grain(p*.068+drift*.14)-.5)*(1.-.86*farView);
    float ripple=grain(q*vec2(.54,1.63)+drift*.59+2.1*swell)-.5;
    float crossWind=grain(q.yx*vec2(.82,2.89)-drift*.85+1.34*ripple)-.5;
    float spray=grain(q*vec2(3.21,7.8)+drift*1.83+crossWind)-.5;
    float flecks=grain(p*vec2(14.,21.)+vec2(ripple,crossWind)*2.1+drift*2.)-.5;
    vec2 chop=vec2(ripple+.41*spray,crossWind-.34*spray)+flecks*vec2(.14,-.11);
    vec2 gradient=vWave.xy+chop*mix(.18,.48,sea)*(.26+.74*detail)*(1.-.39*shelter);
    vec3 N=normalize(vec3(-gradient.x,1.,-gradient.y));
    float slope=dot(N,L);
    float face=clamp(dot(N,V),0.,1.);
    float glancing=pow(1.-face,4.);
    float crest=smoothstep(.15,.95,vSurface.y+.38*swell+.14*ripple)*sea;
    float shallow=1.-smoothstep(.38,7.6,depth+1.15*swell);
    float light=smoothstep(.49,.96,slope);
    vec3 deep=mix(vec3(.006,.092,.121),vec3(.001,.043,.083),sea);
    vec3 color=mix(deep,vec3(.027,.37,.31),shallow);
    color*=.67+light*.61+.37*swell+.21*ripple;
    color+=vec3(.004,.098,.093)*smoothstep(-.4,.58,vSurface.y+swell+.39*ripple);
    // Рассеяние сквозь воду с тыльной стороны гребня и отблеск неба.
    float through=crest*(.56+.44*max(0.,dot(-L,V))+.47*(1.-light));
    color+=vec3(.012,.45,.32)*through;
    vec3 sky=mix(vec3(.30,.57,.65),vec3(.07,.31,.52),smoothstep(.0,.68,reflect(-V,N).y));
    color=mix(color,sky,.055+.38*glancing);
    vec3 H=normalize(V+L);
    float shine=max(dot(H,N),0.);
    float spark=pow(shine,170.)*.65+pow(shine,720.)*1.7;
    color+=mix(vec3(1.,.85,.58),vec3(1.,.63,.24),uAmber)*spark*(.3+.7*detail)*(1.+uAmber);
    float nearDock=0.;
    if (shelter>.01) {
      vec2 uv=(vAtlas-vec2(1172.,130.))/110.;
      float clearance=texture2D(uDock,uv).r*2.;
      float brokenWave=clearance+.21*ripple+.22*crossWind+.18*spray+.19*flecks;
      nearDock=1.-smoothstep(.014,.34,brokenWave);
      nearDock+=.48*(1.-smoothstep(.02,.115,abs(brokenWave-.39)));
      color*=.72+.28*smoothstep(0.,1.4,clearance);
    }
    float broken=ripple*.34+crossWind*.33+spray*.25+.16*flecks;
    float swash=depth+broken+.13*sin(1.8*uTime+swell*8.+depth*3.);
    float rim=1.-smoothstep(.08,.58,swash);
    float lace=(1.-smoothstep(.04,.17,abs(swash-.78)))*smoothstep(-.18,.16,ripple+spray);
    float curl=smoothstep(.73,1.08,vSurface.y+broken)*smoothstep(.04,.35,ripple+crossWind+.08)*sea;
    float froth=clamp(max(rim+.56*lace,nearDock*.87)+curl,0.,1.);
    froth*=smoothstep(-.37,.17,spray+crossWind+.8*flecks+.08)*(.53+.47*detail);
    color=mix(color,vec3(.76,.97,.9),froth);
    // В туман у горизонта переходим в том же линейном пространстве,
    // что и небосвод. На верхней карте сохраняем контраст русел.
    float haze=(1.-farView)*cityMist(-(viewMatrix*vec4(vSurface,1.)).z,airStart,airEnd);
    float alpha=mix(.69,1.,smoothstep(.0,2.4,depth))-.09*through;
    color=mix(color,color*vec3(1.,.52,.38)+vec3(.11,.028,.012),uAmber);
    color=mix(color,color*vec3(.094,.16,.25)+vec3(.003,.007,.02),uNight);
    gl_FragColor=vec4(mix(color,airColor,haze),mix(alpha,1.,max(froth,haze)));
    #include <colorspace_fragment>
  }
`

export function seaMaterial(bottom:T.Texture,grain:T.Texture,clock:{value:number}) {
  return new T.ShaderMaterial({
    uniforms:{skySun:{value:sunVector},airStart,airEnd,airColor,uNight:nightLight,uAmber:amberLight,uHorizon:{value:720},uDepth:{value:bottom},uGrain:{value:grain},uTime:clock,uDock:{value:dockMask()}},
    vertexShader,fragmentShader,transparent:true,depthWrite:true,
  })
}

export function waterPatch(material:T.ShaderMaterial,x:number,z:number,w:number,h:number,ground?:(x:number,z:number)=>number,step=2,world=!!ground) {
  // Первые 64 м за рамкой сохраняют шаг 2 м. Далее сетка
  // разрежается по нормали к рамке одинаково для всех соседних участков.
  const extendX=!ground && x===width && w===512
  const extendZ=!ground && z===-512 && step<=2
  const geometry=new T.PlaneGeometry(w,h,extendX ? 96 : Math.ceil(w/step),extendZ ? 96 : Math.ceil(h/step))
  geometry.rotateX(-Math.PI/2).translate(x+w/2,0,z+h/2)
  if(extendX || extendZ) {
    const p=geometry.attributes.position
    const stretch=(i:number)=>i<=32 ? i*2 : i<=64 ? 64+(i-32)*4 : i<=88 ? 192+(i-64)*8 : 384+(i-88)*16
    for(let i=0;i<p.count;i++) {
      if(extendX)p.setX(i,width+stretch(Math.round((p.getX(i)-width)*96/512)))
      if(extendZ)p.setZ(i,-stretch(Math.round(-p.getZ(i)*96/512)))
    }
  }
  // Большая часть речного сектора — суша. Оставляем только треугольники
  // с мокрыми вершинами; диагонали совпадают с сеткой рельефа.
  if(ground) {
    const p=geometry.attributes.position, t=geometry.index!
    const wet=Uint8Array.from({length:p.count},(_,i)=>Number(ground(p.getX(i),p.getZ(i))<=0))
    let used=0
    for(let i=0;i<t.count;i+=3) {
      const a=t.getX(i),b=t.getX(i+1),c=t.getX(i+2)
      if(wet[a]||wet[b]||wet[c]) { t.setX(used++,a); t.setX(used++,b); t.setX(used++,c) }
    }
    geometry.setDrawRange(0,used)
  }
  geometry.deleteAttribute('normal')
  const linear=projectSurface(geometry,world)
  const mesh=new T.Mesh(geometry,material)
  // За последней волной поверхность плоская. Там и на общем плане
  // рисуем только два треугольника, оставляя тот же расчёт глубины.
  // У деформированного сектора даже вдалеке сохраняем изогнутый край.
  if(step<=2 && linear) {
    geometry.computeBoundingBox()
    const cols=geometry.parameters.widthSegments+1
    const n=geometry.attributes.position.count, corner=n-cols
    const count=Math.min(geometry.drawRange.count,geometry.index!.count)
    const indices=new Uint16Array(count+6)
    indices.set(geometry.index!.array.subarray(0,count))
    indices.set([0,corner,cols-1,corner,n-1,cols-1],count)
    geometry.setIndex(new T.BufferAttribute(indices,1))
    mesh.onBeforeRender=(_renderer,_scene,camera)=>{
      const eye=camera.position
      const far=geometry.boundingBox!.distanceToPoint(eye)>material.uniforms.uHorizon.value*.7
      geometry.setDrawRange(far ? count : 0,far ? 6 : count)
    }
  }
  return mesh
}

// Продолжаем оба открытых края без перекрывающихся поверхностей. Рядом
// с картой шаг тот же, что у рельефа; за туманом хватает двух треугольников.
export function outerSea(material:T.ShaderMaterial) {
  const group=new T.Group()
  const ocean=(x:number,z:number,w:number,h:number,step=2)=>waterPatch(material,x,z,w,h,undefined,step,true)
  for(let x=768;x<width;x+=128) group.add(ocean(x,-512,Math.min(128,width-x),512))
  group.add(ocean(width,-512,512,512))
  for(let z=0;z<512;z+=128) group.add(ocean(width,z,512,128))
  group.add(ocean(-800,-512,1568,512,1568))
  group.add(ocean(-800,-2000,width+3200,1488,4800))
  group.add(ocean(width+512,-512,1888,1800,2000))
  return group
}
