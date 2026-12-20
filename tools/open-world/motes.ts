import * as T from 'three'
import { amberLight, nightLight } from './daylight'
import { blocked, inside } from './buildings'
import { bridgeAt, heightAt, roadDistance, waterAt } from './terrain'
import { stormbergPaving } from './terrain-paving'
import { places } from './world'
import { toAtlas, toWorld } from './world-space'

const town=places.find(p=>p.id==='astohan-stormberg')!
const step=2.35, radius=10

// Опушки определяем по уже расставленным деревьям. Берём один примитив
// каждой породы, чтобы листья и ствол не считались разными деревьями.
function nearbyTrees(scene:T.Scene,x:number,z:number) {
  const seen=new Set<string>()
  const trees:{x:number;z:number}[]=[]
  for(const mesh of scene.children) {
    if(!(mesh instanceof T.InstancedMesh) || !mesh.visible || seen.has(mesh.name) ||
       !/^vegetation\/(oakB?|crownB?|pineB?|elder)$/.test(mesh.name)) continue
    seen.add(mesh.name)
    const m=mesh.instanceMatrix.array
    for(let i=0;i<mesh.count*16;i+=16) {
      const u=m[i+12],v=m[i+14]
      if((x-u)**2+(z-v)**2<32**2) trees.push({x:u,z:v})
    }
  }
  return trees
}

export function createMotes(scene:T.Scene) {
  const geometry=new T.BufferGeometry()
  const capacity=(2*radius+1)**2
  const position=new T.BufferAttribute(new Float32Array(3*capacity),3).setUsage(T.DynamicDrawUsage)
  const seeds=new T.BufferAttribute(new Float32Array(3*capacity),3).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('position',position)
  geometry.setAttribute('seeds',seeds)
  const time={value:0}, walker={value:new T.Vector2()}, viewport={value:new T.Vector2()}
  const material=new T.ShaderMaterial({
    transparent:true,depthTest:true,depthWrite:false,blending:T.AdditiveBlending,
    uniforms:{time,walker,viewport,night:nightLight,amber:amberLight},
    vertexShader:`
      attribute vec3 seeds;
      uniform float time,night,amber;
      uniform vec2 walker,viewport;
      varying vec3 tint;
      varying float strength,glow;
      void main(){
        float phase=seeds.x*6.283185;
        float t=time*(.53+.44*seeds.y)+phase;
        float insect=1.-step(.18,seeds.z);
        glow=insect*night;
        vec3 p=position;
        p.xz+=vec2(.52*sin(.71*t)+.18*sin(1.71*t+phase),.42*cos(.63*t+phase));
        p.y+=mix(.6+2.6*seeds.y,.44+1.07*seeds.y,glow)+.21*sin(t)+.14*sin(2.23*t+phase);
        vec4 mv=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*mv;
        float d=length(mv.xyz);
        float fade=(1.-smoothstep(11.,19.,distance(position.xz,walker)))*smoothstep(1.6,4.,d);
        float gleam=.5+.5*sin(t*1.72+phase);
        float blink=pow(.5+.5*sin(t*2.83+phase*4.),3.);
        vec3 ray=normalize(p-cameraPosition);
        float sun=max(0.,dot(ray,normalize(vec3(-42.,55.,30.))));
        float pollen=(.12+.19*gleam*gleam)*(.81+.55*sun+.34*amber);
        strength=fade*(pollen*(1.-night)+glow*(.09+.78*blink));
        tint=mix(mix(vec3(1.,.88,.59),vec3(1.,.64,.27),amber),vec3(.82,1.,.34),glow);
        float size=mix(.036+.021*seeds.z,.185,glow);
        gl_PointSize=clamp(size*viewport.y*projectionMatrix[1][1]/(2.*max(d,1.)),2.,mix(6.,21.,glow));
      }`,
    fragmentShader:`
      varying vec3 tint;
      varying float strength,glow;
      void main(){
        float r=length(gl_PointCoord*2.-1.);
        float mote=1.-smoothstep(.06,.97,r);
        float bug=(1.-smoothstep(.08,.27,r))+.38*pow(max(0.,1.-r),2.);
        gl_FragColor=vec4(tint,strength*mix(mote,bug,glow));
      }`,
  })
  const cloud=new T.Points(geometry,material)
  cloud.name='Пыльца и светлячки'
  cloud.visible=false
  cloud.frustumCulled=false
  cloud.onBeforeRender=renderer=>{renderer.getDrawingBufferSize(viewport.value)}
  scene.add(cloud)

  // Соседние клетки используют одни и те же мировые координаты и фазы.
  // Буфер меняется только при переходе границы, движение считает GPU.
  let lastX=NaN,lastZ=NaN,count=0
  return (atlasX:number,atlasZ:number,elapsed:number,hidden:boolean)=>{
    if(hidden) { cloud.visible=false;return }
    const [x,z]=toWorld(atlasX,atlasZ)
    time.value=elapsed
    walker.value.set(x,z)
    const ix=Math.floor(x/step),iz=Math.floor(z/step)
    if(ix!==lastX || iz!==lastZ) {
      lastX=ix;lastZ=iz;count=0
      const trees=nearbyTrees(scene,x,z)
      if(trees.length) for(let j=iz-radius;j<=iz+radius;j++) for(let i=ix-radius;i<=ix+radius;i++) {
        let seed=Math.imul(i,73856093)^Math.imul(j,19349663)
        const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
        const u=(i+rand())*step,v=(j+rand())*step
        if((u-x)**2+(v-z)**2>23**2) continue
        let n=0
        for(const tree of trees) if((u-tree.x)**2+(v-tree.z)**2<8**2) n++
        if(!n || n>7) continue
        const [a,b]=toAtlas(u,v)
        if(roadDistance(a,b)<3.1 || waterAt(a,b) || bridgeAt(a,b)) continue
        if(stormbergPaving(a-town.x,b-town.z)>-1 || inside(a,b) || blocked(a,b,1.25)) continue
        const base=heightAt(a,b)
        if(base<.65 || base>40) continue
        position.setXYZ(count,u,base,v)
        seeds.setXYZ(count,rand(),rand(),rand())
        count++
      }
      geometry.setDrawRange(0,count)
      position.needsUpdate=seeds.needsUpdate=true
    }
    cloud.visible=count>0
  }
}
