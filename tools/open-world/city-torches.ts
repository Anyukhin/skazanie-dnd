import { toWorld } from './world-space'
import { fordId } from './willow-ground'
import * as T from 'three'
import { buildings, inside } from './buildings'
import { heightAt } from './terrain'
import { worldLoader } from './world-loader'

// Ось +Z смотрит от стены. Начало модели в центре крепёжной пластины.
function placements() {
  const fixtures: {matrix:T.Matrix4; edge:number; ground:number; owner?:string}[]=[]
  function mount(x:number,y:number,z:number,yaw:number,side:number,front:number,size:number,owner?:string,inset=0) {
    const matrix=new T.Matrix4().makeRotationY(yaw)
    const [wx,wz]=toWorld(x,z)
    matrix.setPosition(wx+side*Math.cos(yaw)+front*Math.sin(yaw),y,wz-side*Math.sin(yaw)+front*Math.cos(yaw))
    matrix.scale(new T.Vector3(size,size,size))
    fixtures.push({matrix,owner,edge:Math.sign(side)*inset/(1.55*size),ground:heightAt(x,z)+.035})
  }
  for(const b of buildings) {
    if(b.placeId!=='astohan-stormberg' && b.placeId!==fordId) continue
    // Средние стойки уже заняты фонарями. На жилом доме — один факел,
    // на каменных фасадах и у общественных зданий отмечаем оба угла.
    const stone=['Crown','Iron','Law','Abbey','Watch'].includes(b.model)
    const inset=b.model==='Crown' ? 3.5 : stone ? .52 : .16
    const front=b.depth/2+(b.model==='Crown' ? .08 : stone ? .30 : b.kind==='forge' ? .22 : .12)
    const sides=b.kind==='house' ? [(b.x+b.z)%2 ? 1 : -1] : [-1,1]
    for(const s of sides) mount(b.x,b.y+(stone?2.16:1.98),b.z,b.yaw,
      s*(b.width/2-inset),front,stone?1:.76,b.id,inset)
  }
  for(const [x,z,yaw] of [[1004,138,0],[1024,215,-Math.PI/2],[1104,292,0]]) {
    const base=heightAt(x,z)
    for(const face of [yaw,yaw+Math.PI]) for(const s of [-1,1]) {
      mount(x,base+2.42,z,face,s*4.29,3.025,1.22)
    }
  }
  const base=heightAt(1004,108)
  for(const s of [-1,1]) mount(1004,base+2.36,108,0,s*2.52,12.99,1.14,'astohan-stormberg-keep')
  return fixtures
}

// Один проход на все языки огня, один на отсветы стен и один на землю.
// Фаза привязана к креплению, поэтому при смене набора ближних домов
// пламя продолжает колебаться без скачков.
function firelight(layer:'flame'|'wall'|'paving',uniforms:{time:{value:number};night:{value:number}}) {
  const vertex=layer==='flame' ? `
    vec4 wick=modelViewMatrix*instanceMatrix*vec4(0.,.56,.45,1.);
    wick.xy+=position.xy*size*2.35;
    gl_Position=projectionMatrix*wick;`
    :layer==='wall' ? `
    vec3 surface=vec3(position.x*3.1,.58+position.y*3.6,.035);
    gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(surface,1.);`
    :`
    vec3 surface=vec3(position.x*3.6,0.,1.93-position.y*3.7);
    vec4 point=instanceMatrix*vec4(surface,1.);
    point.y=instanceColor.g;
    gl_Position=projectionMatrix*modelViewMatrix*point;`
  return new T.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,blending:T.AdditiveBlending,
    vertexShader:`
      uniform float time,night;
      varying vec2 at;
      varying float strength,drift,phase,edge;
      void main(){
        float size=length(instanceMatrix[1].xyz);
        vec3 root=instanceMatrix[3].xyz;
        phase=dot(root.xz,vec2(1.34,2.77));
        drift=sin(5.2*time+phase)+.42*sin(11.9*time+phase*.57);
        float pulse=.91+.083*sin(8.7*time+phase)+.057*sin(17.6*time+phase*.83);
        strength=night*pulse*(1.-smoothstep(50.,85.,distance(cameraPosition,root)));
        edge=instanceColor.r;
        at=position.xy*2.;
        ${vertex}
      }`,
    fragmentShader:`
      uniform float time;
      varying vec2 at;
      varying float strength,drift,phase,edge;
      void main(){
        float radius=dot(at,at);
        if(radius>=1. || strength<.001) discard;
        ${layer==='flame' ? `
          float y=(at.y+.03)/(.36+.032*drift);
          float u=clamp(y,0.,1.);
          float bend=u*u*(.055*drift+.024*sin(phase+time*8.+u*5.));
          float x=abs(at.x-bend);
          float w=.087*(1.-pow(u,1.4))*(.53+.47*smoothstep(-.05,.21,y));
          float fire=(1.-smoothstep(w*.48,w+.012,x))*smoothstep(-.1,.07,y)*(1.-smoothstep(.76,1.,y));
          float core=(1.-smoothstep(.006,.061,x))*(1.-smoothstep(.12,.7,y));
          float glow=pow(1.-sqrt(radius),3.)*.52;
          vec3 color=mix(vec3(1.,.34,.036),vec3(1.,.93,.54),core);
          gl_FragColor=vec4(color*fire+vec3(1.,.48,.085)*glow,strength);` : `
          float spread=pow(1.-sqrt(radius),2.);
          ${layer==='wall' ? `
            // Отсвет не выступает в воздух за внешним углом дома.
            float limit=abs(edge)>.01 ? 1.-smoothstep(.02,abs(edge),at.x*sign(edge)) : 1.;
            spread*=limit*.57;` : 'spread*=.25;'}
          gl_FragColor=vec4(1.,.51,.13,spread*strength);
        `}
      }`,
  })
}

export async function createTorches(scene:T.Scene) {
  const source=(await worldLoader().loadAsync(new URL('./city-props/wall-torch.glb',import.meta.url).href)).scene
  source.updateMatrixWorld(true)
  const list=placements()
  const uniforms={time:{value:0},night:{value:0}}
  const mounts:{mesh:T.InstancedMesh;local:T.Matrix4}[]=[]
  const group=new T.Group()
  group.name='Настенные факелы Штормберга'
  source.traverse(part=>{
    if(!(part instanceof T.Mesh)) return
    const mesh=new T.InstancedMesh(part.geometry,part.material,list.length)
    mounts.push({mesh,local:part.matrixWorld})
    group.add(mesh)
  })
  const plane=new T.PlaneGeometry()
  const effects=(['wall','paving','flame'] as const).map(layer=>{
    const mesh=new T.InstancedMesh(plane,firelight(layer,uniforms),list.length)
    mesh.name='torch/'+layer
    mesh.setColorAt(0,new T.Color())
    group.add(mesh)
    return mesh
  })
  scene.add(group)
  const matrix=new T.Matrix4(),color=new T.Color()
  const batches=[...mounts.map(m=>m.mesh),...effects]
  let lastX=Infinity,lastZ=Infinity,lastRoom:string|undefined
  return (x:number,z:number,elapsed:number,night:number)=>{
    group.visible=(x>880&&x<1280&&z>32&&z<388)||(x>520&&x<710&&z>887)
    if(!group.visible) return
    uniforms.time.value=elapsed
    uniforms.night.value=night
    for(const mesh of effects) mesh.visible=night>.002
    const room=inside(x,z)?.id
    if(room===lastRoom && (x-lastX)**2+(z-lastZ)**2<9) return
    lastRoom=room;lastX=x;lastZ=z
    const [wx,wz]=toWorld(x,z)
    let count=0
    for(const fixture of list) {
      const m=fixture.matrix,e=m.elements
      if((room && room===fixture.owner) || (wx-e[12])**2+(wz-e[14])**2>92**2) continue
      for(const {mesh,local} of mounts) mesh.setMatrixAt(count,matrix.multiplyMatrices(m,local))
      color.setRGB(fixture.edge,fixture.ground,0)
      for(const mesh of effects) {
        mesh.setMatrixAt(count,m)
        mesh.setColorAt(count,color)
      }
      count++
    }
    for(const mesh of batches) {
      mesh.count=count
      mesh.instanceMatrix.needsUpdate=true
      if(mesh.instanceColor) mesh.instanceColor.needsUpdate=true
      mesh.boundingSphere=null
    }
  }
}
