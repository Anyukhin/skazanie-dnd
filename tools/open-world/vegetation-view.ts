import * as THREE from 'three'

const canvasCoverage = new WeakMap<THREE.WebGLRenderer,boolean>()
// При включённом затенении сцена рисуется в отдельный буфер. Его число
// выборок не обязано совпадать с параметрами основного холста.
export function coverageSupported(renderer:THREE.WebGLRenderer) {
  const target=renderer.getRenderTarget()
  if(target) return target.samples>1
  let msaa=canvasCoverage.get(renderer)
  if(msaa===undefined) {
    msaa=renderer.getContext().getContextAttributes()?.antialias===true
    canvasCoverage.set(renderer,msaa)
  }
  return msaa
}

// Сохраняем площадь тонкой листвы при переходе на мелкие уровни текстуры.
// У ближнего листа ширина мягкой кромки равна примерно одному пикселю.
// У мелких веточек альфа уже является долей заполнения пикселя.
export function softenFoliage(material:THREE.Material, enabled:()=>boolean, fadeCrown=false) {
  const compile=material.onBeforeCompile
  const key=material.customProgramCacheKey()
  material.customProgramCacheKey=()=>key+'/foliage-coverage'+(fadeCrown?'/near-crown':'')
  material.onBeforeRender=renderer=>{
    const active=enabled() && coverageSupported(renderer)
    if(active===material.alphaToCoverage)return
    material.alphaToCoverage=active
    material.needsUpdate=true
  }
  material.onBeforeCompile=function(shader,renderer){
    compile.call(this,shader,renderer)
    // В перспективе 1/w даёт глубину перед камерой. Убираем только хвою
    // и листья перед героем. Стволы и тени остаются на месте.
    const fade=fadeCrown ? `
      if (!isOrthographic && gl_FragCoord.w > 1. / 6.5) {
        float visibility = smoothstep(4.5, 6.5, 1. / gl_FragCoord.w);
        #ifdef ALPHA_TO_COVERAGE
          diffuseColor.a *= visibility;
          if (diffuseColor.a <= .001) discard;
        #else
          // Без MSAA распределяем покрытие по пикселям без мерцания во времени.
          float threshold = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
          if (visibility <= threshold) discard;
        #endif
      }
    ` : ''
    shader.fragmentShader=shader.fragmentShader.replace('#include <alphatest_fragment>',`
      #ifdef ALPHA_TO_COVERAGE
      {
        float coverage = diffuseColor.a;
        float edge = clamp(fwidth(coverage)*.65,.055,min(.49,alphaTest));
        float cutout = smoothstep(alphaTest-edge,alphaTest+edge,coverage);
        vec2 texels = vMapUv*vec2(textureSize(map,0));
        float footprint = max(length(dFdx(texels)),length(dFdy(texels)));
        float filtered = clamp(coverage*1.35,0.,1.);
        diffuseColor.a = mix(cutout,filtered,smoothstep(1.25,4.,footprint));
        if(diffuseColor.a<=.001) discard;
      }
      #else
        #include <alphatest_fragment>
      #endif
      ${fade}
    `)
  }
}

// Восемь ракурсов по высоте. Каждый кадр имеет один масштаб и центр,
// поэтому при наклоне камеры ствол остаётся на месте.
const columns = 4, rows = 2, frames = columns * rows, resolution=192

function canopyProjection(material: THREE.MeshBasicMaterial, diameter: number) {
  material.alphaTest = .25
  material.customProgramCacheKey = () => 'canopy/' + diameter
  material.onBeforeCompile = shader => {
    const varyings = 'varying vec4 vFrames; varying float vBlend;\n'
    shader.vertexShader = varyings + shader.vertexShader.replace('#include <project_vertex>', `
      vec3 center = instanceMatrix[3].xyz;
      vec3 eye = normalize(cameraPosition - center);
      float horizontal = length(eye.xz);
      float width = length(instanceMatrix[0].xz);
      // У широкого дерева угол наблюдения в координатах модели круче.
      vec2 projected = vec2(horizontal * instanceMatrix[1].y, abs(eye.y) * width);
      float frame = atan(eye.y < 0. ? 0. : projected.y, projected.x) * ${(2*(frames-1)/Math.PI).toFixed(8)};
      vec2 indices = min(floor(frame) + vec2(0., 1.), vec2(${frames-1}.));
      vFrames = vec4(mod(indices, ${columns}.), floor(indices / ${columns}.)).xzyw;
      vBlend = smoothstep(.1, .9, fract(frame));

      vec3 right = horizontal > .0001 ? vec3(eye.z, 0., -eye.x) / horizontal
        : vec3(viewMatrix[0].x, viewMatrix[1].x, viewMatrix[2].x);
      vec3 up = cross(eye, right);
      vec3 offset = right * position.x * width + up * position.y * length(projected) * ${diameter.toFixed(8)};
      vec4 mvPosition = viewMatrix * vec4(center + offset, 1.);
      gl_Position = projectionMatrix * mvPosition;
    `)
    shader.fragmentShader = varyings + shader.fragmentShader.replace('#include <map_fragment>', `
      vec2 grid = vec2(${columns}., ${rows}.);
      // На общем плане в один пиксель укладываются десятки текселей.
      // Ограничиваем фильтр границами кадра, чтобы не захватить соседний.
      vec2 footprint = fwidth(vMapUv);
      float lod = clamp(log2(max(footprint.x, footprint.y) * ${resolution}. * .75), 0., 5.);
      float edge = .5 * exp2(ceil(lod)) / ${resolution}.;
      vec2 local = clamp(vMapUv, edge, 1. - edge);
      vec4 lower = textureLod(map, (local + vFrames.xy) / grid, lod);
      vec4 upper = textureLod(map, (local + vFrames.zw) / grid, lod);
      vec4 foliage = mix(lower, upper, vBlend);
      // В mip-уровнях цвет уже умножен на покрытие прозрачного фона.
      // Вторичное затемнение превращало тонкие ветви в чёрную бахрому.
      foliage.rgb /= max(foliage.a, .001);
      diffuseColor *= foliage;
    `)
  }
}

export function foliageView(renderer: THREE.WebGLRenderer, source: THREE.Group, canopy: boolean) {
  const stage = new THREE.Scene()
  const plant = source.clone()
  const bounds = new THREE.Box3().setFromObject(plant)
  const h = bounds.max.y - bounds.min.y
  const w = Math.max(Math.abs(bounds.min.x), Math.abs(bounds.max.x), Math.abs(bounds.min.z), Math.abs(bounds.max.z)) * 2.04
  const diameter = canopy ? Math.hypot(w, h) * 1.04 : h
  const half = diameter / 2
  const span = canopy ? Math.max(w, h * .45) : w
  const camera = new THREE.OrthographicCamera(-span/2, span/2, half, -half, .01, 6*diameter)
  plant.position.y -= (bounds.max.y + bounds.min.y) / 2
  const key = new THREE.DirectionalLight(0xffe2b2, 2.4)
  key.position.set(-42, 55, 30)
  stage.add(plant, key, new THREE.HemisphereLight(0xfff5e4, 0xd19b79, 1.43))
  const size = canopy ? resolution : 128
  const target = new THREE.WebGLRenderTarget(canopy ? columns*size : size, canopy ? rows*size : size, {
    depthBuffer: true,
    samples: canopy ? 0 : Math.min(4,renderer.capabilities.maxSamples),
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
    colorSpace: THREE.SRGBColorSpace,
  })
  if (!canopy) target.texture.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy())
  const background = renderer.getClearColor(new THREE.Color())
  const alpha = renderer.getClearAlpha(), previous = renderer.getRenderTarget()
  try {
    renderer.setClearColor(0, 0)
    const count = canopy ? frames : 1
    target.scissorTest = true
    for (let i=0; i<count; i++) {
      const tilt = i * Math.PI / (2*(frames-1))
      camera.position.set(0,Math.sin(tilt),Math.cos(tilt)).multiplyScalar(3*diameter)
      camera.up.set(0,Math.cos(tilt),-Math.sin(tilt))
      camera.lookAt(0,0,0)
      target.viewport.set(i%columns*size, Math.floor(i/columns)*size, size, size)
      target.scissor.copy(target.viewport)
      renderer.setRenderTarget(target)
      target.texture.generateMipmaps = i === count-1
      renderer.render(stage, camera)
    }
  } finally {
    renderer.setRenderTarget(previous)
    renderer.setClearColor(background, alpha)
  }
  const card = new THREE.Group()
  const material = new THREE.MeshBasicMaterial({ map: target.texture, alphaTest: .31, side: THREE.DoubleSide })
  if (canopy) canopyProjection(material, diameter/h)
  card.add(new THREE.Mesh(new THREE.PlaneGeometry(span, h), material))
  return card
}
