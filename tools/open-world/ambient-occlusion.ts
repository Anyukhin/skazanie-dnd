import {cloudCover} from './weather'
import * as T from 'three'
import {FullScreenQuad} from 'three/addons/postprocessing/Pass.js'
import {amberLight,nightLight} from './daylight'

// Цвет и глубина берутся из одного прохода. Это сохраняет просветы травы,
// смещение волн и деформацию моделей без второго рендера всех объектов.
const vertexShader=`
varying vec2 vUv;
void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}
`
const depthCode=`
varying vec2 vUv;
uniform sampler2D zMap;
uniform vec2 pixel;
uniform vec2 clipPlanes;
uniform vec2 extent;
float distanceAt(vec2 uv){
  float z=textureLod(zMap,uv,0.).r;
  return clipPlanes.x/(1.-z*(1.-clipPlanes.x/clipPlanes.y));
}
vec3 surface(vec2 uv){
  return vec3((uv*2.-1.)*extent,-1.)*distanceAt(uv);
}`
const sampleShader=depthCode+`
#ifdef NO_SUN_MAP
float sunbeam(vec3 surfacePoint,float noise){return 0.;}
#else
uniform highp sampler2DShadow sunlightMap;
uniform mat4 viewToLight;
uniform vec3 sunDirection;
uniform float haze;
// Для направленного света преобразование в карту теней аффинно.
// Идём от камеры до ближайшей поверхности, не захватывая воздух за ней.
float sunbeam(vec3 surfacePoint,float noise){
  if(haze<=.001)return 0.;
  float reach=min(length(surfacePoint)-.16,32.);
  if(reach<=5.)return 0.;
  vec3 ray=normalize(surfacePoint);
  float forward=max(0.,dot(ray,sunDirection));
  float scatter=.06+.42*forward*forward+.52*pow(forward,12.);
  vec3 origin=viewToLight[3].xyz;
  vec3 stepLight=mat3(viewToLight)*ray*(reach/20.);
  vec3 pos=origin+stepLight*noise;
  float sum=0.;
  float edge,fade;
  #pragma unroll_loop_start
  for(int i=0;i<20;i++){
    edge=max(abs(pos.x-.5),abs(pos.y-.5));
    fade=(1.-smoothstep(.38,.5,edge))*step(0.,pos.z)*step(pos.z,1.);
    sum+=textureLod(sunlightMap,pos,0.)*fade;
    pos+=stepLight;
  }
  #pragma unroll_loop_end
  return haze*scatter*(sum/20.)*smoothstep(5.,12.,reach)*(1.-exp(-.065*reach));
}
#endif
// Выбираем производную с меньшим скачком глубины на границе силуэта.
vec3 slope(vec2 d,vec3 p){
  vec3 a=surface(vUv+d)-p,b=p-surface(vUv-d);
  return abs(a.z)<abs(b.z)?a:b;
}
void main(){
  vec3 p=surface(vUv);
  float z=-p.z;
  float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  float rays=sunbeam(p,jitter);
  if(z>310.){gl_FragColor=vec4(0.,rays,0.,1.);return;}
  vec3 n=normalize(cross(slope(vec2(pixel.x,0.),p),slope(vec2(0.,pixel.y),p)));
  float worldRadius=clamp(.76+z*.015,.76,3.8);
  float span=min(118.,.5*worldRadius/(z*extent.y*pixel.y));
  float bias=clamp(.010+.00037*z,.01,.09);
  float occ=0.;
  float twist=jitter*6.2831853;
  vec2 dir=vec2(cos(twist),sin(twist));
  const mat2 stepAngle=mat2(-.73737,.67549,-.67549,-.73737);
  for(int i=0;i<16;++i){
    float t=(float(i)+.5)/16.;
    vec2 uv=vUv+dir*pixel*max(1.5,span*t*t);
    dir=stepAngle*dir;
    vec3 delta=surface(uv)-p;
    float len2=max(dot(delta,delta),.000001);
    float falloff=max(0.,1.-len2/(worldRadius*worldRadius));
    float cone=max(0.,(dot(n,delta)-bias)*inversesqrt(len2)-.045);
    occ+=cone*falloff;
  }
  gl_FragColor=vec4(min(.79,occ*.213)*(1.-smoothstep(165.,310.,z)),rays,0.,1.);
}`
const blendShader=depthCode+`
uniform sampler2D diffuse;
uniform sampler2D shadow;
uniform float strength;
uniform vec2 stepAO;
// Снижаем контраст одиночных субпиксельных бликов на стеблях.
// Непрозрачный герой, земля и здания в фильтр не попадают.
vec3 foliageColor(vec4 center) {
  if(center.a>.85)return center.rgb;
  vec4 a=textureLod(diffuse,vUv+vec2(pixel.x,0.),0.);
  vec4 b=textureLod(diffuse,vUv-vec2(pixel.x,0.),0.);
  vec4 c=textureLod(diffuse,vUv+vec2(0.,pixel.y),0.);
  vec4 d=textureLod(diffuse,vUv-vec2(0.,pixel.y),0.);
  vec4 w=1.-vec4(a.a,b.a,c.a,d.a);
  vec3 average=(a.rgb*w.x+b.rgb*w.y+c.rgb*w.z+d.rgb*w.w+center.rgb)/(1.+dot(w,vec4(1.)));
  float contrast=abs(center.g-average.g)/(.025+max(center.g,average.g));
  return mix(center.rgb,average,.74*smoothstep(.015,.2,contrast));
}
void main(){
  vec3 color=foliageColor(texture2D(diffuse,vUv));
  float z=distanceAt(vUv);
  vec2 light=vec2(0.);
  float total=0.;
  if(z<clipPlanes.y*.999){
    vec2 origin=floor(vUv/stepAO)*stepAO+.5*stepAO;
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
      vec2 uv=origin+vec2(float(x),float(y))*stepAO;
      vec2 r=(uv-vUv)/stepAO;
      float gap=abs(distanceAt(uv)-z)/(.025+z*.009);
      float w=exp2(-dot(r,r)*.73-gap*gap);
      light+=w*textureLod(shadow,uv,0.).rg;
      total+=w;
    }
  }
  light/=max(.001,total);
  float occlusion=clamp(strength*light.r,0.,.77);
  gl_FragColor=vec4(color*(1.-occlusion*vec3(.95,.99,1.))+light.g*vec3(.27,.135,.044),1.);
  if(z<clipPlanes.y*.999){
    #include <tonemapping_fragment>
  }
  #include <colorspace_fragment>
}`

export function createOcclusion(renderer:T.WebGLRenderer, scene:T.Scene, camera:T.PerspectiveCamera,key?:T.DirectionalLight){
  const size=new T.Vector2()
  let target:T.WebGLRenderTarget|undefined
  let mask:T.WebGLRenderTarget|undefined
  const uniforms={
    zMap:{value:null as T.DepthTexture|null},pixel:{value:new T.Vector2()},
    clipPlanes:{value:new T.Vector2()},extent:{value:new T.Vector2()},
    diffuse:{value:null as T.Texture|null},shadow:{value:null as T.Texture|null},
    stepAO:{value:new T.Vector2()},strength:{value:1},
    sunlightMap:{value:null as T.DepthTexture|null},viewToLight:{value:new T.Matrix4()},
    sunDirection:{value:new T.Vector3()},haze:{value:0},
  }
  function quad(fragmentShader:string){
    return new FullScreenQuad(new T.ShaderMaterial({vertexShader,fragmentShader,uniforms,
      depthWrite:false,depthTest:false,blending:T.NoBlending}))
  }
  const sample=quad(sampleShader),shadeOnly=quad('#define NO_SUN_MAP\n'+sampleShader),blend=quad(blendShader)
  function release(){
    target?.dispose();mask?.dispose()
    target=mask=undefined
    uniforms.zMap.value=uniforms.diffuse.value=uniforms.shadow.value=null
  }
  let failed=false
  function render(strength:number,overview:boolean){
    if(!strength||failed||overview){
      if(!strength&&target)release()
      renderer.render(scene,camera)
      return
    }
    renderer.getDrawingBufferSize(size)
    const w=size.x,h=size.y
    if(!w||!h)return
    const ratio=Math.min(.67,1440/w,900/h)
    const u=Math.max(1,Math.round(w*ratio)),v=Math.max(1,Math.round(h*ratio))
    const prev=renderer.getRenderTarget()
    try{
      if(!target||!mask||target.width!==w||target.height!==h){
        release()
        const floating=renderer.extensions.has('EXT_color_buffer_float')
        const gl=renderer.getContext() as WebGL2RenderingContext
        const samples=gl.getInternalformatParameter(gl.RENDERBUFFER,floating?gl.RGBA16F:gl.RGBA8,gl.SAMPLES) as Int32Array
        target=new T.WebGLRenderTarget(w,h,{depthTexture:new T.DepthTexture(w,h,T.UnsignedIntType),
          samples:[...samples].filter(n=>n<=4)[0]??0,type:floating?T.HalfFloatType:T.UnsignedByteType})
        mask=new T.WebGLRenderTarget(u,v,{format:T.RGFormat,depthBuffer:false,
          minFilter:T.NearestFilter,magFilter:T.NearestFilter})
        uniforms.zMap.value=target.depthTexture
        uniforms.diffuse.value=target.texture
        uniforms.shadow.value=mask.texture
        uniforms.stepAO.value.set(1/u,1/v)
        uniforms.pixel.value.set(1/w,1/h)
      }
      uniforms.clipPlanes.value.set(camera.near,camera.far)
      uniforms.extent.value.set(1/camera.projectionMatrix.elements[0],1/camera.projectionMatrix.elements[5])
      uniforms.strength.value=strength
      renderer.setRenderTarget(target);renderer.render(scene,camera)
      const depth=key?.shadow.map?.depthTexture
      uniforms.haze.value=0
      uniforms.sunlightMap.value=null
      if(key?.castShadow&&renderer.shadowMap.enabled&&depth?.compareFunction===T.LessEqualCompare){
        uniforms.sunlightMap.value=depth
        uniforms.viewToLight.value.multiplyMatrices(key.shadow.matrix,camera.matrixWorld)
        uniforms.sunDirection.value.subVectors(key.position,key.target.position).transformDirection(camera.matrixWorldInverse)
        uniforms.haze.value=(.18+.82*amberLight.value)*(1-nightLight.value)*(1-cloudCover.value)
      }
      renderer.setRenderTarget(mask)
      if(uniforms.sunlightMap.value)sample.render(renderer)
      else shadeOnly.render(renderer)
      renderer.setRenderTarget(prev);blend.render(renderer)
    }catch(error){
      failed=true
      renderer.setRenderTarget(prev);release()
      console.warn('Затенение отключено. Продолжаем без него.',error)
      renderer.render(scene,camera)
    }
  }
  return {render,dispose(){
    release();sample.material.dispose();shadeOnly.material.dispose();blend.material.dispose();sample.dispose();shadeOnly.dispose();blend.dispose()
  }}
}
