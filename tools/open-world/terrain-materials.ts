import { fordTracks } from './willow-ground'
import { farmAtlas } from './mittlayd-fields'
import { wetness, precipitation } from './weather'
import { airColor } from './atmosphere'
import { seaMaterial } from './water'
import { breeze } from './vegetation-wind'
import { places } from './world'
import type { Building } from './buildings'
import { pavingAtlas } from './terrain-paving'
import * as THREE from 'three'
import { depth, tracks, width } from './terrain-grid'

function texture(data:Uint8Array,w:number,h:number,tile=false) {
  const tex=new THREE.DataTexture(data,w,h,data.length===w*h*2?THREE.RGFormat:THREE.RedFormat)
  tex.magFilter=THREE.LinearFilter
  tex.minFilter=tile ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
  tex.generateMipmaps=tile
  if (tile) tex.wrapS=tex.wrapT=THREE.RepeatWrapping
  tex.needsUpdate=true
  return tex
}

export function terrainMaterials(heights:Float32Array,stride:number,buildings:Building[]) {
  const distance=texture(Uint8Array.from(tracks,d=>Math.round(Math.min(1,d/8)*255)),width+1,depth+1)
  const bottom=texture(Uint8Array.from(heights,h=>Math.max(0,Math.min(255,32-24*h))),stride,heights.length/stride)
  let seed=53817
  const grain=texture(Uint8Array.from({length:256*256},()=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    return seed>>>24
  }),256,256,true)
  const clock={value:0}
  const farm=farmAtlas()
  const paving=pavingAtlas(buildings)
  const uniforms={uFarm:{value:texture(farm.pixels,farm.width,farm.height)},wetness,precipitation,wetSky:airColor,uPaving:{value:texture(paving.pixels,paving.size,paving.rows)},uTracks:{value:distance},uDepth:{value:bottom},uGrain:{value:grain},uTime:clock}

  function layer(name:string,fragment:string) {
    const mat=new THREE.MeshLambertMaterial({vertexColors:name==='land'})
    mat.customProgramCacheKey=()=>name
    mat.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,uniforms)
      shader.vertexShader='varying float landHeight; varying vec2 atlasXZ;\n'+shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\natlasXZ=uv;landHeight=position.y;')
      shader.fragmentShader=`
        varying float landHeight;
        varying vec2 atlasXZ;
        uniform sampler2D uTracks, uDepth, uGrain, uPaving, uFarm;
        uniform float uTime, wetness, precipitation;
        uniform vec3 wetSky;
        ${name==='land' ? breeze : ''}
        float grain(vec2 p){return texture2D(uGrain,p/256.).r;}
        float track(vec2 p){return texture2D(uTracks,(p+0.5)/vec2(${width+1}.,${depth+1}.)).r*8.;}
      `+shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        vec2 p=atlasXZ;
        ${fragment}
      `)
    }
    return mat
  }

  const capital=places.find(p=>p.id==='astohan-stormberg')!
  const land=layer('land',`
    float d=track(p);
    float fleck=grain(p*24.)-.5;
    float turf=grain(p*vec2(4.,2.))-.5;
    float mottling=grain(p*.43)-.5;
    float shoulder=d+.42*turf+.25*fleck+.52*mottling;
    float rut=1.-smoothstep(.07,.25,abs(d+.06*turf+.08*fleck+.11*mottling-.92));
    vec3 dust=mix(vec3(.32,.204,.102),vec3(.57,.424,.235),.58+mottling*.43-rut*.52);
    float verge=1.-smoothstep(3.,7.6,shoulder+1.7*mottling);
    float blades=grain(p*vec2(16.,13.)+vec2(turf,mottling)*.65)-.5;
    float gardens=1.-smoothstep(${capital.radius}.,${capital.radius+68}.,distance(p,vec2(${capital.x}.,${capital.z}.)));
    float growth=gardens*smoothstep(2.72,3.8,d)*smoothstep(.78,1.98,landHeight);
    float lush=.5 + .21*sin(p.x*.81+cos(p.y*.54)) + .16*cos(p.y*1.04-p.x*.42)+.11*sin((p.x+p.y)*.27);
    vec3 grass=mix(vec3(.066,.107,.035),vec3(.217,.25,.082),.76-.62*lush+.42*mottling+.28*(grain(p*.083)-.5));
    diffuseColor.rgb=mix(diffuseColor.rgb,grass,.89*growth);
    // В просветах между пучками виден низкий ворс. Мип-уровни приглушают
    // тонкие линии под острым углом, порыв совпадает с движением верхушек.
    float gust=breeze(p,uTime);
    vec2 nap=vec2(dot(p,vec2(.42,-.91)),dot(p,vec2(.91,.42)));
    // Два направления короткого ворса, без длинных параллельных борозд.
    nap+=vec2(.016*gust+.067*turf,.056*grain(p*1.9));
    float silk=grain(nap*vec2(54.,21.))-.5;
    float tufts=grain(vec2(nap.x*10.+nap.y*18.,nap.y*6.-nap.x*11.))-.5;
    diffuseColor.rgb*=1.+growth*(.034*gust+.29*silk+.24*tufts);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.37,.267,.105),verge*(.34+.20*turf));
    diffuseColor.rgb*=1.+turf*.19+mottling*.19+fleck*.24+blades*.23;
    diffuseColor.rgb=mix(diffuseColor.rgb,dust*(1.+fleck*.36+turf*.2),1.-smoothstep(1.86,2.93,shoulder));
    if(p.x>1032. && p.x<1080. && p.y>664. && p.y<760.){
      vec2 farm=texture2D(uFarm,(p-vec2(1032.,664.))/vec2(48.,96.)).rg;
      float edge=farm.r*4.+.31*turf+.22*fleck+.4*mottling;
      float lane=1.-smoothstep(.98,1.76,edge);
      float wheels=1.-smoothstep(.09,.27,abs(edge-.71));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.54,.363,.161)*(1.+.33*fleck+.23*turf-.25*wheels),lane);
      float row=cos(p.x*10.472+.18*turf)*(1.-smoothstep(.12,.48,fwidth(p.x)));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.45,.247,.043)*(1.+.19*row+.24*mottling+.2*fleck),farm.g);
    }
    vec2 offset;
    ${paving.code}
    ${fordTracks}
  `)
  const deck=layer('deck',`
    float d=track(p);

    vec2 g=vec2(track(p+vec2(.55,0))-track(p-vec2(.55,0)),track(p+vec2(0,.55))-track(p-vec2(0,.55)));
    float u=abs(g.x)>abs(g.y)?p.y:p.x;
    float seam=smoothstep(0.,.065,abs(fract(u*2.7)-.5));
    float joints=mix(seam,1.,smoothstep(.08,.51,fwidth(u)));
    vec3 wood=mix(vec3(.21,.105,.047),vec3(.41,.25,.115),grain(vec2(floor(u*2.7),d*.68)));
    diffuseColor.rgb=wood*(.55+.45*joints)*(.78+.36*grain(vec2(u*44.,d)))*(1.-.39*smoothstep(2.3,2.47,d));
  `)
  deck.side=THREE.DoubleSide
  const water=seaMaterial(bottom,grain,clock)
  return {land,water,deck,update:(time:number)=>{clock.value=time}}
}
