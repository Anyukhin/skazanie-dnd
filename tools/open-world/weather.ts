import * as T from 'three'

const conditions=['clear','overcast','rain','storm','fog'] as const
const modes=['auto',...conditions] as const
const labels={auto:'Погода меняется сама',clear:'Ясно',overcast:'Пасмурно',rain:'Дождь',storm:'Гроза',fog:'Туман'}
const cycle=['clear','overcast','rain','storm','rain','fog'] as const
export const gustStrength={value:0},thunder={value:0}
export const cloudCover={value:0},wetness={value:0},precipitation={value:0}

// Одна отрисовка для всего дождя. Капли движутся в мировых координатах,
// за пределами видимости возвращаются на противоположную сторону камеры.
function rainField(){
  const count=9200
  const seeds=new Float32Array(count*6)
  let seed=372
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
  for(let i=0;i<seeds.length;i+=6){
    for(let k=0;k<3;k++)seeds[i+k]=seeds[i+3+k]=random()
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.BufferAttribute(seeds,3))
  const uniforms={seconds:{value:0},drift:{value:0},wind:{value:0},density:{value:0},light:{value:1}}
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms,
    vertexShader:`
      uniform float seconds,drift,wind,density;
      varying float opacity;
      void main(){
        float tail=float(gl_VertexID%2);
        float speed=10.+6.*fract(37.*position.z+position.x*11.);
        vec3 span=vec3(32.,18.,32.);
        vec3 offset=position*span+vec3(.91*drift,-seconds*speed,.42*drift);
        vec3 local=mod(offset-cameraPosition+span*.5,span)-span*.5;
        float range=length(local);
        local+=tail*.023*vec3(-.91*wind,speed,-.42*wind);
        gl_Position=projectionMatrix*viewMatrix*vec4(cameraPosition+local,1.);
        opacity=(.15+.23*position.z)*(1.-tail*.86)*density*
          smoothstep(.7,2.4,range)*(1.-smoothstep(8.,16.,range))*
          (1.-smoothstep(8.,8.9,abs(local.y)));
      }`,
    fragmentShader:`
      uniform float light;
      varying float opacity;
      void main(){
        gl_FragColor=vec4(vec3(.58,.73,.92)*light,opacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
  const drops=new T.LineSegments(geometry,material)
  drops.frustumCulled=false
  drops.visible=false
  return {drops,uniforms}
}

export function createWeather(scene:T.Scene,sky:T.ShaderMaterial,fog:T.Fog,key:T.DirectionalLight,
  fill:T.HemisphereLight,party:boolean,requested:string|null){
  let mode=modes.find(value=>!party&&value===requested)??'auto'
  let condition:typeof conditions[number]='clear'
  const {drops,uniforms}=rainField()
  scene.add(drops)
  const lightning={value:0},cloudDrift={value:0}
  Object.assign(sky.uniforms,{cloudCover,lightning,cloudDrift})
  const skyTint=new T.Color(0x9caec2),keyTint=new T.Color(0xbfd9fc)
  const motion=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
  let first=true,age=0,stormTime=0,mist=0,gale=0
  return {
    next(){
      if(party)return labels[condition]
      mode=modes[(modes.indexOf(mode)+1)%modes.length]
      age=0
      return labels[mode]+' · Y — сменить погоду'
    },
    mode:()=>condition,
    raining:()=>precipitation.value>.03,
    // Освещение и дальность тумана на входе уже рассчитаны по времени и высоте камеры.
    update(dt:number,server:string|undefined|null,eye:T.Vector3,inside:boolean,overhead:number,night:number){
      age+=dt
      condition=party ? conditions.find(id=>id===server)??'clear'
        : mode==='auto' ? cycle[Math.floor(age/90)%cycle.length] : mode
      const storm=condition==='storm',rain=storm||condition==='rain'
      const approach=(current:number,goal:number,rate:number)=>{
        const delta=(current-goal)*Math.exp(-dt*rate)
        return first||Math.abs(delta)<.001?goal:goal+delta
      }
      cloudCover.value=approach(cloudCover.value,condition==='clear'?0:rain?1:.86,.85)
      precipitation.value=approach(precipitation.value,storm?1:rain?.64:0,1.3)
      wetness.value=approach(wetness.value,rain?1:0,rain?.5:.045)
      mist=approach(mist,condition==='fog'?1:0,.75)
      gale=approach(gale,storm?1:0,1)
      first=false
      stormTime=storm?stormTime+dt:0
      const t=uniforms.seconds.value+=dt
      // Редкая зарница с плавным спадом. Без вспышек в режиме уменьшенного движения.
      const pulse=stormTime%14.7-3.1
      const reduced=motion?.matches
      // Звук приходит через полторы секунды, затем отражается от дальних стен.
      const delay=pulse-1.5
      thunder.value=delay<0?0:gale*(Math.exp(-delay*1.35)+.36*Math.exp(-Math.abs(delay-1.32)*2.1))
      lightning.value=reduced||inside?0:gale*Math.exp(-Math.abs(pulse)*6)*(1-overhead)
      const wind=(1.8+5.1*gale)*(.92+.24*Math.sin(t*1.52)+.17*Math.sin(t*.73))
      gustStrength.value=reduced?0:wind*.11*cloudCover.value
      cloudDrift.value+=dt*.17*gustStrength.value
      uniforms.wind.value=wind
      uniforms.drift.value+=dt*wind
      uniforms.density.value=inside?0:(reduced?.3:1)*precipitation.value*(1-T.MathUtils.smoothstep(overhead,0,.24))
      uniforms.light.value=1-.7*night+lightning.value
      drops.visible=uniforms.density.value>.005
      drops.position.copy(eye)
      const cover=cloudCover.value,flash=lightning.value
      const veil=(1-overhead)*Math.max(mist,.65*precipitation.value)
      fog.near*=1-veil
      fog.far=1/T.MathUtils.lerp(1/fog.far,1/Math.min(fog.far,48),veil)
      fog.color.lerp(skyTint,cover*(1-night)).multiplyScalar(1-.32*gale+.65*flash)
      key.color.lerp(keyTint,cover)
      key.intensity=key.intensity*(1-.82*cover)+1.4*flash
      fill.color.lerp(keyTint,.54*cover)
      fill.intensity=fill.intensity*(1-.16*gale)+.58*flash
    }
  }
}
