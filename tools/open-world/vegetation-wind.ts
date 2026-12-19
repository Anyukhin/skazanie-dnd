import { Vector2, type Material } from 'three'
import { gustStrength } from './weather'
import { amberLight, nightLight } from './daylight'

// Общая фаза для земли и растительности. Координаты в метрах, время в секундах.
export const breeze = `
  float breeze(vec2 p, float t) {
    float crest = sin(dot(p, vec2(.52, .23)) - 1.53*t + .74*sin(.37*p.y - .61*t));
    float ripple = sin(dot(p, vec2(1.16, .69)) - 2.45*t);
    return .74*crest + .26*ripple;
  }
`

// При наклоне камеры дальние планы остаются обращёнными к зрителю.
// Проекция строится от основания: на склоне корни не отрываются от земли.
function faceCamera(bottom: string, grass:boolean) {
  return `
  vec4 mvPosition = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.);
  float halfHeight = -instanceMatrix[1].y * (${bottom});
  mvPosition.y -= halfHeight * viewMatrix[1].y;
  mvPosition.z -= halfHeight * viewMatrix[1].z;
  mvPosition.xy += vec2(transformed.x * instanceMatrix[0].x,
                        transformed.y * instanceMatrix[1].y + halfHeight);
  ${grass ? `
    // Разворачиваем каждую полоску под своим углом к камере. Корни
    // лежат на земле по всей длине, а не на одной экранной горизонтали.
    vec2 side = vec2(viewMatrix[0].x,viewMatrix[2].x);
    vec2 across = normalize(side + vec2(-side.y,side.x)*1.1*sin(vGrassSeed));
    float extent = position.x*instanceMatrix[0].x;
    vec2 ground = across*extent;
    float tilt = dot(ground,instanceColor.rg*2.-1.);
    mvPosition.x -= extent;
    mvPosition.xyz += mat3(viewMatrix)*vec3(ground.x,tilt,ground.y);
  ` : ''}
  gl_Position = projectionMatrix * mvPosition;
`
}

// Разная высота стеблей без светлой обводки на краях прозрачного силуэта.
// Когда стебли становятся меньше пикселя, остаётся округлая форма куртины.
const fineGrass = `
  // Силуэт из той же трёхмерной дернины, что видна вблизи.
  vec2 st = vMapUv;
  if (vGrassSeed>3.141593) st.x=1.-st.x;
  st.x+=st.y*st.y*.046*sin(vGrassSeed+st.x*9.);
  st.y*=1.+.14*sin(st.x*14.+vGrassSeed);
  #ifdef ALPHA_TO_COVERAGE
    // Учитываем пятно пикселя до искривления стеблей, чтобы не было
    // скачков резкости на изгибах движущейся травы.
    diffuseColor.a=textureGrad(map,st,1.35*dFdx(vMapUv),1.35*dFdy(vMapUv)).a;
  #else
    diffuseColor.a=texture2D(map,st).a;
  #endif
`

export function meadowWind() {
  const clock = { value: 0 }, center = { value: new Vector2() }, trail={value:new Vector2()}, reach = { value: 1 }
  const smoothing = {value:true},grassReach={value:1},bladeBand={value:new Vector2(24,32)}
  let previousTime=-1
  function apply(material: Material, base: number, height: number, grass: boolean, view: boolean) {
    if (grass && view) material.alphaTest = .39
    const h = height.toFixed(7), bottom = base.toFixed(7)
    material.customProgramCacheKey = () => `meadow/${base}/${height}/${grass}/${view}`
    material.onBeforeCompile = shader => {
      if (view) shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', faceCamera(bottom,grass))
      Object.assign(shader.uniforms, { uWindTime: clock, uGustStrength: gustStrength, uWalker: center, uTrail:trail, uBladeBand:bladeBand, uReach: grass?grassReach:reach })
      shader.vertexShader = `
        uniform float uWindTime, uReach, uGustStrength;
        uniform vec2 uWalker,uTrail,uBladeBand;
        varying float vSheen;
        ${grass ? 'varying float vMoisture,vTip,vGust;' : ''}
        ${breeze}
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vec2 root = instanceMatrix[3].xz;
        float wave = breeze(root, uWindTime);
        float blade = clamp((position.y - (${bottom})) / ${h}, 0., 1.);
        float bend = blade * blade;
        vec2 wind = vec2(.91, .42) * (.36 + wave + uGustStrength * (.47 + .19 * wave));
        ${grass ? `
          vMoisture = instanceColor.b;
          vTip=blade;
          vGust=wave;
          // Пока ноги приминают стебли, их корни остаются на месте.
          // След тянется за путником и распрямляется после остановки.
          vec2 stride=uTrail-uWalker;
          float t=clamp(dot(root-uWalker,stride)/max(.0001,dot(stride,stride)),0.,1.);
          vec2 delta=root-(uWalker+t*stride);
          float press=(1.-smoothstep(.15,1.08,length(delta)))*(1.-.52*t);
          wind=mix(wind,delta/max(.09,length(delta))*1.68,press);
          transformed.y-=press*blade*${h}*.69;
          wind += vec2(-.42,.91)*(.17*sin(dot(root,vec2(.31,.52))-uWindTime*.81));
        ` : ''}
        vec2 axis = instanceMatrix[0].xz;
        vec2 localWind = ${view
          ? 'vec2(dot(vec2(viewMatrix[0].x,viewMatrix[2].x),wind)/axis.x,0.)'
          : 'vec2(dot(axis,wind),dot(instanceMatrix[2].xz,wind))/max(dot(axis,axis),.0000001)'};
        float rise = length(instanceMatrix[1].xyz) * ${h};
        transformed.xz += localWind * rise * bend * ${grass ? '.35' : '.13'};
        transformed.y -= bend * dot(wind, wind) * ${h} * ${grass ? '.048' : '.012'};
        ${view && !grass ? 'transformed.y -= blade * '+h+' * smoothstep(.62, .96, distance(root, uWalker)/uReach);' : ''}
        ${grass ? `
          // Смещение по корню разбивает линию смены детализации.
          float distanceToHero=distance(root,uWalker);
          float seed=fract(dot(root,vec2(.377,.811)));
          float band=max(.01,uBladeBand.y-uBladeBand.x);
          float bladeProgress=(distanceToHero-uBladeBand.x)/band;
          float mixIn=smoothstep(.15*seed,.76+.24*seed,bladeProgress);
          float show=${view ? '1.-(1.-mixIn)*(1.-mixIn)' : '1.-mixIn*mixIn'};
          ${view ? 'show*=1.-smoothstep(max(.62*uReach,uBladeBand.y),max(.96*uReach,uBladeBand.y+.01),distanceToHero);' : ''}
          transformed.y -= (blade+.12)*${h}*(1.-show);
        ` : ''}
        vSheen = mix(.74, 1.18 + .16 * wave, blade);
        ${grass && !view ? `
          float spread = clamp(1.0 / max(.1,rise),1.0,1.82);
          transformed.xz += position.xz*(spread-1.);
          vec2 offsetXZ = (instanceMatrix * vec4(position,0.)).xz*spread;
          transformed.y += dot(offsetXZ,instanceColor.rg*2.-1.)/max(instanceMatrix[1].y,.0001);
        ` : ''}
      `)
      if (grass && view) {
        // Фаза не зависит от освещения, цвета и положения камеры.
        const phase = 'varying float vGrassSeed;\n'
        shader.vertexShader = phase + shader.vertexShader.replace('#include <begin_vertex>', `
          #include <begin_vertex>
          vGrassSeed = 6.283185 * fract(dot(instanceMatrix[3].xz, vec2(.781,.391)));
        `)
        shader.fragmentShader = phase + shader.fragmentShader.replace('#include <map_fragment>', fineGrass)
      }
      // Ближние стебли и дальние куртины одинаково принимают тень кроны.
      if (grass) {
        Object.assign(shader.uniforms, { uNight: nightLight, uAmber: amberLight })
        shader.fragmentShader = 'uniform float uNight, uAmber; varying float vMoisture,vTip,vGust;\n' + shader.fragmentShader
          .replace('#include <shadowmap_pars_fragment>','#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>')
          .replace('#include <opaque_fragment>', `
          float sunlit=getShadowMask();
          float tip=smoothstep(.03,1.,vTip);
          vec3 rootColor=mix(vec3(.055,.105,.019),vec3(.013,.079,.031),vMoisture);
          vec3 seed=mix(vec3(.50,.668,.148),vec3(.205,.505,.108),vMoisture);
          vec3 pigment=mix(rootColor,seed,tip)*(.88+.21*vGust);
          vec3 direct=mix(vec3(1.,.98,.83),vec3(1.09,.61,.34),uAmber);
          vec3 shade=mix(vec3(.16,.33,.32),vec3(.13,.21,.31),uAmber);
          vec3 light=mix(shade,direct,sunlit);
          outgoingLight=pigment*mix(light,vec3(.078,.132,.326),uNight);
          outgoingLight+=vec3(.071,.074,.021)*sunlit*tip*tip*(1.-uNight);
          #include <opaque_fragment>
        `)
      }
      // Дальняя листва снята в дневном свете, в сумерках ей нужна та же поправка.
      if(view && !grass) {
        Object.assign(shader.uniforms,{uNight:nightLight,uAmber:amberLight})
        shader.fragmentShader='uniform float uNight, uAmber;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
          outgoingLight *= mix(mix(vec3(1.),vec3(.88,.61,.41),uAmber),vec3(.12,.19,.52),uNight);
          #include <opaque_fragment>
        `)
      }
      if (!view && !material.alphaTest) {
        // У сплошных трёхмерных стеблей нет маски текстуры. В буфере
        // сцены отмечаем их в свободном канале альфы для сглаживания краёв.
        shader.uniforms.uBladeAA=smoothing
        shader.fragmentShader='uniform bool uBladeAA;\n'+shader.fragmentShader.replace(
          '#include <opaque_fragment>', '#include <opaque_fragment>\nif(uBladeAA)gl_FragColor.a=0.;')
      }
      shader.fragmentShader = 'varying float vSheen;\n' + shader.fragmentShader.replace(
        '#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vSheen;')
    }
  }
  return {
    apply,
    update(x: number, z: number, time: number, radius: number, aa=true, grassRadius=radius, bladeStart=24, bladeEnd=32) {
      smoothing.value=aa
      clock.value = time
      center.value.set(x,z)
      if(previousTime<0||center.value.distanceToSquared(trail.value)>12)trail.value.copy(center.value)
      else trail.value.lerp(center.value,1-Math.exp(-4.2*Math.max(0,time-previousTime)))
      previousTime=time
      reach.value = radius
      grassReach.value=grassRadius
      bladeBand.value.set(bladeStart,bladeEnd)
    },
  }
}
