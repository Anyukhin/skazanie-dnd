import { toWorld } from './world-space'
import { sceneSlope } from './terrain-projection'
import { fordGrassClearing } from './willow-ground'
import { farmClearing } from './mittlayd-fields'
import * as T from 'three'
import { amberLight, nightLight } from './daylight'
import { blocked, inside } from './buildings'
import { heightAt, bridgeAt, roadDistance } from './terrain'
import { depth, width } from './terrain-grid'
import { stormbergPaving } from './terrain-paving'
import { places } from './world'
import { breeze } from './vegetation-wind'
import { coverageSupported } from './vegetation-view'

// Кольца состоят из квадратов по 16×16 куртин. Радиус каждого кольца
// равен трём квадратам. Ещё полквадрата есть на подготовку при движении.
const grid=16, size=grid*grid, slots=8
const town=places.find(p=>p.id==='astohan-stormberg')!

const vertexShader=`
  attribute vec4 origin, shape;
  uniform vec2 walker,band;
  uniform float seconds,limit,amount;
  varying vec2 tex;
  varying float tip,moisture,wave,opacity,across,overhead;
  #include <fog_pars_vertex>
  ${breeze}
  void main(){
    float d=distance(origin.xz,walker);
    float farEdge=min(limit,band.y);
    float rise=smoothstep(band.x*.59,band.x*.93,d);
    float fade=1.-smoothstep(farEdge*.82,farEdge,d);
    float growth=rise*fade*smoothstep(0.,.26,seconds-shape.w);
    if(origin.w<=0. || growth<.01 || amount<=0.){
      gl_Position=vec4(2.,2.,2.,1.);
      return;
    }
    vec2 side=vec2(viewMatrix[0].x,viewMatrix[2].x);
    float seed=fract(dot(origin.xz,vec2(.237,.479)));
    side=normalize(side+vec2(-side.y,side.x)*(seed-.5)*1.12);
    // С высоты вместо вертикального среза виден полог травы. Он
    // следует уклону рельефа и мягко сливается с цветом подстилки.
    vec3 eye=cameraPosition-origin.xyz;
    overhead=smoothstep(.12,.58,eye.y/max(length(eye),.01));
    across=position.x*2.;
    vec2 shift=side*position.x*origin.w+vec2(-side.y,side.x)*position.y*origin.w*.64*overhead;
    vec3 p=origin.xyz;
    p.xz+=shift;
    p.y+=dot(shift,shape.xy);
    tip=uv.y;
    moisture=shape.z;
    wave=breeze(p.xz,seconds);
    float coast=smoothstep(3.,6.6,origin.y);
    float h=(.76+.27*moisture+.31*seed)*growth*amount*coast;
    opacity=growth*coast*mix(.94,.44,overhead)*(1.-.6*smoothstep(80.,660.,d));
    p.y+=mix(tip-.16,.23,overhead)*h;
    p.xz+=vec2(.91,.42)*h*(.12+.31*wave)*tip;
    tex=vec2(uv.x*max(1.,origin.w*.68)+seed,uv.y);
    vec4 mvPosition=modelViewMatrix*vec4(p,1.);
    gl_Position=projectionMatrix*mvPosition;
    #include <fog_vertex>
  }
`
const fragmentShader=`
  uniform sampler2D blades;
  uniform float night,amber;
  uniform bool smoothEdges,coverage;
  varying vec2 tex;
  varying float tip,moisture,wave,opacity,across,overhead;
  #include <fog_pars_fragment>
  void main(){
    // Производные берём до fract: на стыках силуэтов не скачет mip-уровень.
    vec2 st=vec2(fract(tex.x),tex.y);
    st.y*=.99+.12*sin(14.*tex.x+moisture*6.28);
    float a=textureGrad(blades,st,dFdx(tex),dFdy(tex)).a;
    float aa=clamp(fwidth(a)*.56,.13,.34);
    float mask=smoothEdges?mix(smoothstep(.33-aa,.33+aa,a),a,.62):step(.32,a);
    float edge=1.-smoothstep(.2,1.,abs(across));
    float oval=1.-smoothstep(.03,1.,across*across+pow(abs(2.*tip-1.),2.));
    mask=mix(mask*edge*smoothstep(.1,.45,tip),oval,overhead)*opacity;
    if(mask<.012) discard;
    vec3 root=mix(vec3(.055,.105,.019),vec3(.013,.079,.031),moisture);
    vec3 top=mix(vec3(.50,.668,.148),vec3(.205,.505,.108),moisture);
    vec3 field=mix(vec3(.23,.218,.088),vec3(.118,.181,.074),moisture);
    vec3 tone=mix(mix(root,top,smoothstep(.03,1.,tip)),field,.53+.47*overhead)*(.94+.095*wave);
    vec3 sun=mix(vec3(1.,.98,.83),vec3(1.09,.61,.34),amber);
    gl_FragColor=vec4(tone*mix(sun,vec3(.078,.132,.326),night),coverage?sqrt(mask):mask);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

// Высота и влажность берутся в мировых координатах. Возле дорог, воды,
// обрывов и зданий уменьшаем ширину или пропускаем целую куртину.
function seedTile(data:Float32Array,start:number,u:number,v:number,tile:number,time:number) {
  let bits=Math.imul(u+1,73856093)^Math.imul(v+1,19349663)^Math.imul(tile,83492791)
  const rand=()=>((bits=(Math.imul(bits,1664525)+1013904223)>>>0)/4294967296)
  const step=tile/grid
  let k=start
  for(let j=0;j<grid;j++) for(let i=0;i<grid;i++) {
    const q=j*grid+i
    const x=(u*grid+((q*.754877666*grid+.72*rand())%grid))*step
    const z=(v*grid+((q*.569840291*grid+.72*rand())%grid))*step
    const span=step*(1.95+.97*rand())
    if(x>=width||z>=depth||x<640&&z>622+.53*x+35*Math.sin(x*.014)) continue
    const y=heightAt(x,z)
    if(y<3.05 || y>40 || bridgeAt(x,z)) continue
    const half=Math.min(span/2,roadDistance(x,z)-3.4,16)
    if(half<.72)continue
    const margin=half+.65
    if(farmClearing(x,z,margin)||fordGrassClearing(x,z,margin))continue
    if(places.some(p=>(x-p.x)**2+(z-p.z)**2<(p.radius+margin)**2))continue
    if(x>950&&x<1220&&z>60&&z<320&&
      (stormbergPaving(x-town.x,z-town.z)>-margin||inside(x,z)||blocked(x,z,margin))) continue
    const west=heightAt(x-half,z),east=heightAt(x+half,z)
    const north=heightAt(x,z-half),south=heightAt(x,z+half)
    const dx=(east-west)/(2*half),dz=(south-north)/(2*half)
    if(Math.min(west,east,north,south)<2.4||dx*dx+dz*dz>.68)continue
    const wet=.51+.26*Math.sin(x*.175+Math.sin(z*.149))+.18*Math.cos(z*.28-x*.13)+.14*dz
    const [a,b]=toWorld(x-half,z), [c,d]=toWorld(x+half,z)
    const [e,f]=toWorld(x,z-half), [g,h]=toWorld(x,z+half)
    const [sx,sz]=sceneSlope(c-a,d-b,g-e,h-f,east-west,south-north)
    const [px,pz]=toWorld(x,z)
    data[k++]=px
    data[k++]=y
    data[k++]=pz
    data[k++]=2*half
    data[k++]=sx
    data[k++]=sz
    data[k++]=Math.min(1,Math.max(0,wet))
    data[k++]=time
  }
  data.fill(0,k,start+size*8)
}

export function distantMeadow(scene:T.Scene,map:T.Texture) {
  const walker={value:new T.Vector2()},seconds={value:0},limit={value:160},amount={value:1},smoothEdges={value:true}
  const plane=new T.PlaneGeometry(1,1)
  const rings=[32,64,128,256,512,1024].map(tile=>{
    const columns=Math.min(slots,Math.ceil(width/tile)),rows=Math.min(slots,Math.ceil(depth/tile))
    const data=new T.InstancedInterleavedBuffer(new Float32Array(columns*rows*size*8),8).setUsage(T.DynamicDrawUsage)
    const geo=new T.InstancedBufferGeometry()
    geo.index=plane.index
    geo.setAttribute('position',plane.attributes.position)
    geo.setAttribute('uv',plane.attributes.uv)
    geo.setAttribute('origin',new T.InterleavedBufferAttribute(data,4,0))
    geo.setAttribute('shape',new T.InterleavedBufferAttribute(data,4,4))
    geo.instanceCount=0
    const band={value:new T.Vector2(tile*1.5,tile*3)},coverage={value:false}
    const material=new T.ShaderMaterial({
      vertexShader,fragmentShader,fog:true,side:T.DoubleSide,
      transparent:true,depthWrite:false,forceSinglePass:true,
      uniforms:{...T.UniformsUtils.clone(T.UniformsLib.fog),blades:{value:map},walker,seconds,band,
        limit,amount,night:nightLight,amber:amberLight,smoothEdges,coverage},
    })
    const mesh=new T.Mesh(geo,material)
    mesh.name='vegetation/meadow/'+tile
    mesh.frustumCulled=false
    mesh.visible=false
    mesh.onBeforeRender=renderer=>{
      const use=smoothEdges.value&&coverageSupported(renderer)
      if(use!==coverage.value){
        material.alphaToCoverage=coverage.value=use
        material.needsUpdate=true
      }
    }
    scene.add(mesh)
    const keys=new Int32Array(columns*rows).fill(-1)
    return {tile,columns,rows,keys,data,band,mesh,ix:-1,iz:-1,extent:-1}
  })
  type Job={ring:typeof rings[number];u:number;v:number;slot:number;key:number;distance:number}
  let pending:Job[]=[]

  return (x:number,z:number,time:number,overview:boolean,near:number,range:number,density:number,aa:boolean)=>{
    walker.value.set(...toWorld(x,z))
    seconds.value=time
    limit.value=range
    amount.value=Math.min(1,Math.sqrt(Math.max(0,density)))
    smoothEdges.value=aa
    rings[0].band.value.x=near
    for(const ring of rings){
      const {mesh,tile,columns,rows,keys}=ring
      mesh.visible=!overview&&density>0&&range>ring.band.value.x*.59
      if(!mesh.visible){ring.extent=-1;continue}
      const ix=Math.round(x/tile),iz=Math.round(z/tile),extent=Math.min(range,tile*3)
      if(ix===ring.ix&&iz===ring.iz&&extent===ring.extent)continue
      ring.ix=ix;ring.iz=iz;ring.extent=extent
      pending=pending.filter(job=>job.ring!==ring)
      for(let v=Math.max(0,iz-4);v<iz+4&&v*tile<depth;v++)for(let u=Math.max(0,ix-4);u<ix+4&&u*tile<width;u++){
        const slot=(v%rows)*columns+u%columns,key=v*64+u
        if(keys[slot]===key) continue
        const distance=Math.hypot(u+.5-ix,v+.5-iz)*tile
        if(distance<extent+tile*1.5)pending.push({ring,u,v,slot,key,distance})
      }
      pending.sort((a,b)=>b.distance-a.distance)
    }
    if(overview||!pending.length)return
    const deadline=performance.now()+.75
    do{
      const {ring,u,v,slot,key}=pending.pop()!
      if(!ring.mesh.visible)continue
      const offset=slot*size*8
      seedTile(ring.data.array as Float32Array,offset,u,v,ring.tile,time)
      ring.keys[slot]=key
      ring.mesh.geometry.instanceCount=Math.max(ring.mesh.geometry.instanceCount,(slot+1)*size)
      ring.data.addUpdateRange(offset,size*8)
      ring.data.needsUpdate=true
    }while(pending.length&&performance.now()<deadline)
  }
}
