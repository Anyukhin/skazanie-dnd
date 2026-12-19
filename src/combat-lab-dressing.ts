import { Box3, Group, Mesh, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { batchEnvironmentMeshes } from './board3d-batching'
import type { SeeThrough } from './board3d-see-through'
import { registerCspSafeEmbeddedTextureLoader } from './model-assets'
import { disposePropModelAssets } from './prop-model-assets'
import { createStyleMaterialBinder } from './board3d-style'
import { loadGraphicsStylePack } from './board3d-style-pack'
import { createWaterMaterial, createWaterSurfaceGeometry } from './board3d-landscape'
import { cellAt, tacticalMapFromCells } from './tactical-map-client'
import type { TacticalMap } from './types'

// Используем только уже поставляемые с игрой модели. Размеры в клетках,
// угол в градусах. Внутри поля объёмные предметы занимают закрытые клетки,
// на проходимых клетках лежат только плоские детали грунта.
type Placement = [model: string, x: number, z: number, width: number, height: number, depth: number, yaw?: number, level?: number]
const library: Record<string, string> = {
  ship: new URL('../tools/open-world/city-props/merchant-dawn.glb', import.meta.url).href,
  deck: new URL('../tools/open-world/harbor-props/deck.glb', import.meta.url).href,
  oak: new URL('../tools/open-world/northern-trees/oak-a-mid.glb', import.meta.url).href,
  pine: new URL('../tools/open-world/northern-trees/pine-b-mid.glb', import.meta.url).href,
  birch: new URL('../tools/open-world/northern-trees/birch-a-mid.glb', import.meta.url).href,
  ash: new URL('../tools/open-world/northern-trees/elder.glb', import.meta.url).href,
  panel: new URL('../tools/open-world/copper-anchor/copper_wall.glb', import.meta.url).href,
  door: new URL('../tools/open-world/copper-anchor/copper_door.glb', import.meta.url).href,
  capital: new URL('../tools/open-world/town-hall/column.glb', import.meta.url).href,
}

function quay(): Placement[] {
  const cargo: Placement[] = [
    ['ship', 9.7, -1.08, 7.8, 4.25, 2.45, -5, -.61],
    ['detail_rowboat', 9.2, 3.99, 2.92, .54, 1.11, -6, -.07],
    ['detail_rowboat', 10.1, 11.96, 3.3, .61, 1.3, 10, -.085],
    ['extra_dock_crane', 2, -.82, 2.9, 3.62, 1.53, -11],
    ['extra_dock_crane', 18.5, -.86, 2.3, 2.9, 1.54, 28],
    ['detail_market_awning', 1.59, -.29, 3.25, 1.91, 1.9],
    ['detail_market_awning', 18.45, -.22, 3.12, 1.88, 1.86],
    ['extra_anchor', 7.59, 11.46, .72, .44, .83, 12, -.16],
    ['detail_sail_bundle', 16.52, 9.42, .73, .41, .83, 12],
    ['extra_chain_coil', 5.37, 10.32, .82, .33, .77, 12],
    ['detail_cargo_net', 4.63, 10.6, .84, .56, .8, 11, .38],
    ['detail_fish_rack', 15.46, 9.55, .91, 1.14, .42, -7],
    ['extra_rope_coils', 16.58, 9.24, .73, .3, .56, -10, .45],
  ]
  for (const [x,z] of [[6.2,.87],[13.84,.85],[6.36,3.2],[13.61,3.23],[7.54,4.82],[12.35,4.8],[8.95,9.23],[11.12,9.22],[7,11.02],[14.08,11.06],[4.05,12.58],[15.89,12.62]]) {
    cargo.push(['detail_mooring_post',x,z,.39,.83,.4,27,-.15], ['extra_rope_coils',x,z,.52,.24,.53,5,.22])
  }
  for (const x of [-.88,20.88]) {
    const turn = x < 0 ? 90 : -90
    cargo.push(['deck',x,6.35,1.8,.31,13.2,0,-.31])
    for (const z of [1.32,4.77,8.4,11.78]) {
      cargo.push(['panel',x, z, 3.36, 1.52, .23,turn], ['detail_market_awning',x,z,3.34,1.92,1.68,turn])
      cargo.push(['detail_wall_chains',x+Math.sign(turn)*.23,z,.89,1.12,.13,turn,.28])
      cargo.push(['grain_sacks',x,z-.81,1.28,.86,1.04,turn], ['crate_stack_goods',x,z+.62,1.42,1.16,1.18,turn])
    }
  }
  return cargo
}

function cloister(): Placement[] {
  const ruins: Placement[] = [
    ['detail_stone_steps',9, -.52,4,.78,1.25,180,-.12],
    ['extra_ruin_wall_arch',9,-.88,4.2,3.52,.83,0,.4],
    ['extra_forest_plant',7.29,-.23,1.05,.82,.77,23], ['extra_forest_plant',10.68,-.21,.96,.85,.82,13],
    ['detail_broken_obelisk',1.22,.47,.9,2.1,.84,19,.68],
    ['kenney_statue_head',16.72,.4,1.15,1.07,.91,-9,.71],
    ['extra_ruin_corner_brick',.33,15.28,1.88,1.4,1.83,-90],
    ['extra_ruin_corner_brick',17.71,15.56,2,1.24,1.76,180],
  ]
  for (const x of [1.66,4.95,13.05,16.35]) {
    ruins.push(['rock_cluster',x,-.38,3.32,.7,1.18,0,-.43], ['extra_ruin_wall_arch',x,-.4,3.26,x<3?2.16:2.86,.8],['extra_forest_plant',x-.78,-.16,.82,.76,.83,19])
  }
  for (const x of [-.38,18.38]) {
    for (let i=0;i<5;i++) {
      const z=1.6+i*3.2
      ruins.push(['extra_ruin_wall_arch',x,z,3.25,2.25+(i%3)*.32,.82,90], ['rock_cluster',x,z,1.13,.6,3.42,0,-.38])
      ruins.push(['extra_forest_plant',x,z-1.1,1.24,1.33,1.04,-90*i,.03],['rock_cluster',x,z+.15,.88,.4,1.74,4*i])
    }
  }
  for (const x of [6.4,11.6]) for (const z of [5.43,10.43]) {
    ruins.push(['extra_forest_plant',x+.19,z+.26,.63,.89,.53,5,.13],['extra_forest_plant',x-.19,z-.28,.81,.41,.8,43])
  }
  for (const [x,z] of [[6.66,6.39],[10.78,9.67],[9.53,5.51]]) {
    ruins.push(['kenney_statue_column',x,z,1.06,.39,.76,26,-.11],['rock_cluster',x+.31,z-.22,.76,.35,.72,17,-.13])
  }
  return ruins
}

function ford(): Placement[] {
  const wood: Placement[] = []
  for (let i=0;i<20;i++) {
    const side = i%2===0 ? -1 : 1
    const x = side<0 ? -.38:22.4
    const z = .61+Math.floor(i/2)*1.41
    wood.push(['cliff_medium',x,z,1.36,.62+(i%4)*.26,1.64,i*23,-.42])
    wood.push([['oak','birch','pine'][i%3],x,z,2.26,2.4+i%4*.45,2.08,i*58])
  }
  for (let i=0;i<16;i++) {
    const x=i*1.41+.34
    if (x>8.3&&x<12.5) continue
    wood.push(['rock_cluster',x,-.27,1.94,.97,1.24,i*73,-.36], [i%3?'pine':'ash',x,-.39,2.67,3.34+i%3*.56,2.36,i*59])
  }
  for (const [x,z] of [[9.34,1.28],[11.72,1.45],[10.43,4.48],[12.61,5.29],[14.43,6.51],[8.7,12.57],[7.42,13.4]]) {
    wood.push(['rock_cluster',x,z,.79,.51,.73,19,-.17],['extra_forest_plant',x-.13,z+.09,.66,.54,.67,47])
  }
  return wood
}

function vault(): Placement[] {
  const decor: Placement[] = [
    ['door',8,-.25,2.55,2.71,.56], ['extra_ruin_wall_arch',8,-.65,3.62,3.22,.92],
    ['extra_banner_variant',5.81,-.02,.86,1.85,.24,0,.91],
    ['extra_banner_variant',10.19,-.02,.86,1.85,.24,0,.91],
  ]
  for (const x of [1.6,4.8,11.2,14.4]) {
    decor.push(['panel',x,-.26,3.29,2.84,.58],['extra_arch_shelf',x,-.03,2.56,2.36,.72])
  }
  for (const x of [-.47,16.47]) {
    const turn=x<0?90:-90
    for (let i=0;i<4;i++) {
      const z=i*3+1.5
      decor.push(['panel',x,z,3.04,2.29,.56,turn],['capital',x,z-1.48,.69,2.52,.71])
      decor.push([i%2?'extra_arch_shelf':'detail_scroll_rack',x+.16*Math.sign(turn),z,2.06,1.83,.68,turn])
    }
  }
  for (const [x,z] of [[3.5,3.5],[10.5,3.5],[4.5,10.5],[9.5,10.5]]) {
    decor.push(['capital',x,z,.91,2.61,.91], ['extra_banner_variant',x,z+.42,.68,1.16,.19,0,1.18])
  }
  return decor
}

const settings: Record<string, () => Placement[]> = {
  'combat-lab:salt-wharf': quay, 'combat-lab:sunken-cloister': cloister,
  'combat-lab:alder-ford': ford, 'combat-lab:guild-vault': vault,
}

export function mountArenaDressing(parent: Group, map: TacticalMap, windows: SeeThrough, redraw?: () => void) {
  const plan = map.generator?.id === 'combat-lab-library' && Object.hasOwn(settings, map.locationId) && settings[map.locationId]
  if (!plan || typeof window === 'undefined') return
  const items = plan().filter(([,x,z]) => !cellAt(map,Math.floor(x),Math.floor(z))?.passable)
  for (let z=0;z<map.height;z++) for (let x=0;x<map.width;x++) {
    const cell = cellAt(map,x,z)
    if (cell?.passable && cell.surface==='water') items.push(['extra_rock_path_round',x+.5,z+.5,.72,.10,.65,47*x+31*z,-.053])
  }
  const group = new Group()
  group.name = 'arena-dressing'
  const loader = new GLTFLoader()
  registerCspSafeEmbeddedTextureLoader(loader)
  const models = new Map<string,Group>()
  if (map.theme === 'harbor') {
    // Продолжение бухты за северной кромкой под пришвартованным судном.
    const basin = tacticalMapFromCells(Array.from({ length: 12*3 }, (_, i) =>
      ({ x:i%12, y:Math.floor(i/12), type:'water', revealed:true })))
    const water = basin && createWaterSurfaceGeometry(basin)
    if (water) {
      const sea = new Mesh(water,createWaterMaterial('#328c8e'))
      sea.position.set(4,-.01,-3)
      const bay = new Group().add(sea)
      group.add(bay)
      models.set('sea',bay)
    }
  }
  let disposed = false
  let batch: ReturnType<typeof batchEnvironmentMeshes> | undefined
  void Promise.all([...new Set(items.map(item=>item[0]))].map(async key=>{
    const url = library[key] ?? '/assets/styles/stylized/props/'+key+'.glb'
    try {
      const { scene } = await loader.loadAsync(url)
      if (disposed) { disposePropModelAssets(new Map([[key,scene]])); return }
      if (key === 'extra_ruin_wall_arch' && map.theme === 'temple') {
        scene.traverse(child => {
          if (child instanceof Mesh) for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
            material.name = 'skz:wall-ashlar'
          }
        })
      }
      models.set(key,scene)
    } catch { /* При недоступной модели карта остаётся играбельной. */ }
  })).then(async ()=>{
    const style=await loadGraphicsStylePack()
    if (disposed) return
    if (style) {
      const materials=createStyleMaterialBinder(style)
      for (const model of models.values()) materials.bind(model)
      await materials.ready()
    }
    if (disposed) return
    for (const [key,x,z,w,h,d,yaw=0,y=0] of items) {
      const source=models.get(key)
      if (!source) continue
      const model=source.clone(true)
      const bounds=new Box3().setFromObject(model)
      const size=bounds.getSize(new Vector3())
      if (Math.min(size.x,size.y,size.z)<.00001) continue
      const anchor=new Group()
      anchor.position.set(x,y,z)
      anchor.rotation.y=yaw*Math.PI/180
      anchor.scale.set(w/size.x,h/size.y,d/size.z)
      model.position.sub(bounds.getCenter(new Vector3()).setY(bounds.min.y))
      model.traverse(node=>{
        if (!(node instanceof Mesh)) return
        node.castShadow = h>.18
        node.receiveShadow = true
        for (const material of Array.isArray(node.material)?node.material:[node.material]) windows.wall(material)
      })
      anchor.add(model)
      group.add(anchor)
    }
    batch=batchEnvironmentMeshes(group)
    parent.add(group)
    redraw?.()
  })
  return { dispose() {
    disposed=true
    group.removeFromParent()
    batch?.dispose()
    disposePropModelAssets(models)
  } }
}
