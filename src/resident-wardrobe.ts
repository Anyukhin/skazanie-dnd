import * as T from 'three'
import type { ActorModelInput } from './actor-models'
import { insignia, mantle, watchHelm } from './astohan-village-cloaks'
import { softSeed } from './soft-ground'
import { dressVillager } from './astohan-villagers'
import { bead, cord, panel, tailor, wrap, type Villager } from './astohan-village-tailor'

// Фаза и темп относятся к уже загруженному клипу. Маршрут и часы смены
// остаются общими с сервером, даже когда персонаж не попадает в кадр.
export function residentGait(id: string, role: string) {
  if (!id.startsWith('astohan-stormberg-')) return { pace: 1, phase: 0 }
  const seed = softSeed(id)
  const tempo = /гонец|посыльн|разнос|вестовая/u.test(role) ? 1.07
    : /носиль|грузчик|каменщик|кузнец|сеновоз/u.test(role) ? .94 : 1
  return { pace: tempo + ((seed >>> 16) / 65535 - .5) * .08, phase: (seed & 65535) / 65536 }
}

// Та же выкройка и скелет, что в деревне. Ни внутренний id, ни теги
// социальной анкеты для выбора одежды не нужны.
type Outfit = [key: string, cut: Villager, wool: string, hair: string, accessory?: 'kerchief' | 'straw' | 'apron' | 'mist', face?: Villager]
const costumes = new Map<string, Outfit>([
  ['городской писарь', ['scribe', 'marten', '#354364', '#493730', undefined, 'halvar']],
  ['городской купец', ['trader', 'marten', '#276154', '#994c2b']],
  ['старший моряк', ['skipper', 'lars', '#334768', '#978574', undefined, 'gedrik']],
  ['матрос порта', ['deckhand', 'lars', '#985035', '#4b2d23', undefined, 'halvar']],
  ['корабельный мастер', ['shipwright', 'toban', '#375958', '#754431', undefined, 'marten']],
  ['портовая работница', ['dockhand', 'elva', '#386484', '#593327', 'kerchief']],
  ['горожанка в бархате', ['velvet', 'ilara', '#853858', '#743f2e', undefined, 'elva']],
  ['городская писчица', ['copyist', 'elva', '#375748', '#ad6939']],
  ['возчик обоза', ['driver', 'torren', '#873f2a', '#513d34', undefined, 'watcher']],
  ['хозяин подворья', ['host', 'toban', '#87422e', '#614535', undefined, 'halvar']],
  ['городской лекарь', ['physician', 'lomar', '#28584e', '#595047', undefined, 'torren']],
  ['парусный мастер', ['miller', 'toban', '#657e86', '#985d3e']],
  ['мельничный мастер', ['miller', 'toban', '#c4bb86', '#985d3e']],
  ['весовщица зерновой площади', ['weigher', 'elva', '#8e4357', '#472c24']],
  ['водонос', ['water-carrier', 'lars', '#336981', '#352922']],
  ['кухарка постоялого двора', ['inn-cook', 'elva', '#845639', '#c0a184', 'apron']],
  ['деревенский кузнец', ['smith', 'toban', '#473d39', '#322419']],
  ['трактирщица', ['innkeeper', 'ilara', '#8a3128', '#372425', 'apron']],
  ['травница', ['herbalist', 'elva', '#32614f', '#b55b32', 'straw']],
  ['дозорный', ['sentry', 'halvar', '#445574', '#594533']],
  ['лагерная повариха', ['camp-cook', 'elva', '#6d4938', '#513326', 'kerchief']],
  ['озёрная рыбачка', ['fisherwoman', 'elva', '#23526c', '#d2ae78', 'kerchief']],
  ['призрачный хранитель клятв', ['oathkeeper', 'watcher', '#71b9bb', '#99cacd', 'mist']],
  ['грузчик у вагонетки', ['loader', 'lars', '#694839', '#663824']],
  ['горный проводник', ['mountain-guide', 'torren', '#475133', '#887761']],
  ['носильщик', ['porter', 'torren', '#655033', '#372920']],
  ['повариха', ['cook', 'elva', '#973f37', '#66342b', 'apron']],
  ['дозорная', ['female-guard', 'ilara', '#374c63', '#433533']],
  ['мастер по ремонту', ['repairer', 'toban', '#854832', '#824825']],
  ['учётчица грузов', ['clerk', 'elva', '#383f65', '#802f1a']],
  ['рыбак', ['fisherman', 'lars', '#356968', '#5a3a2a']],
  ['садовница', ['gardener', 'elva', '#6f7337', '#542b20', 'straw']],
  ['техник смены', ['technician', 'toban', '#455965', '#241e1d']],
  ['следопыт', ['tracker', 'torren', '#485336', '#633c25']],
  ['посыльная', ['courier', 'elva', '#597746', '#8e4225', 'kerchief']],
  ['проводница', ['guide', 'ilara', '#436451', '#704936']],
])

// Парадная форма Штормберга использует кирасу командира и плащ городской стражи.
// У каждого поста свои перевязь, отделка и портрет на той же человеческой основе.
type Uniform = [face: Villager, plate: string, sash: string, trim: string, helmet: boolean]
const uniforms = new Map<string,Uniform>([
  ['капитан крепости', ['gedrik','#254e72','#f5e1af','#ffbe44',false]],
  ['караул ворот', ['halvar','#809caa','#155280','#edbf69',true]],
  ['дозор ворот', ['ilara','#53808d','#195e79','#e7c478',false]],
  ['старший караула', ['torren','#456679','#1f8d86','#f7b755',false]],
  ['дозор подъёма', ['elva','#93aeba','#195781','#c1d9e3',true]],
  ['караул подъёма', ['marten','#688299','#126e77','#d7e8ee',true]],
])

function dressWatch(root:T.Object3D, procedural:boolean, uniform:Uniform) {
  const [face,plate,sash,trim,helmet] = uniform
  dressVillager(root,'gedrik',procedural,face)
  const kit = tailor(root,procedural)
  // Плащ с ровным подолом и знаком порта не привязываем к коленям как юбку.
  mantle(kit,false,true)
  if (face === 'gedrik' || face === 'torren') insignia(kit,true)
  if (helmet) watchHelm(face === 'elva' ? tailor(root,procedural,true) : kit)
  const metal = new T.Color(plate), silk = new T.Color(sash), braid = new T.Color(trim)
  const ink = new T.Color('#142942'), tint = new T.Color()
  root.traverse(node => {
    if (!(node instanceof T.Mesh)) return
    const name = node.name
    if (name.endsWith('gedrik-scar')) node.visible = false
    const steel = /-(cuirass|pauldron|greave|vambrace|field-cuff|kettle-helm)$/.test(name)
    const collar = name.endsWith('halvar-collar')
    const band = name.endsWith('ochre-sash')
    const stud = name.endsWith('gedrik-rivets') || name.endsWith('halvar-badge')
    if (!collar && !steel && !band && !stud && !/-(sleeve|turnback)$/.test(name)) return
    const attr = node.geometry.getAttribute('color')
    if (!attr) return
    for (let i=0;i<attr.count;i++) {
      const r=attr.getX(i), g=attr.getY(i), b=attr.getZ(i)
      if (collar) tint.copy(r>.32 ? braid : metal).multiplyScalar(.55+g*1.5)
      else if (band) tint.copy(g>.25 ? braid : silk).multiplyScalar(.7+r*.6)
      else if (stud || (steel && (r>1.5*b || g>.4))) tint.copy(braid).multiplyScalar(.55+r)
      else if (steel) tint.copy(metal).multiplyScalar(.45+g*1.9)
      else tint.copy(ink).multiplyScalar(.8+g)
      attr.setXYZ(i,tint.r,tint.g,tint.b)
    }
  })
}

function outfit(role?: string) {
  return costumes.get(role?.trim().toLowerCase() ?? '')
}

export function residentModelKey(actor: ActorModelInput) {
  if (actor.appearance && !['warrior', 'mage', 'rogue'].includes(actor.appearance.profile)) return
  const uniform = actor.kind === 'neutral' && uniforms.get(actor.archetype ?? '')
  if (uniform) return uniform[0] === 'ilara' || uniform[0] === 'elva' ? 'hero-female' : 'hero-male'
  const match = actor.kind === 'neutral' && outfit(actor.archetype)
  if (match) return match[1] === 'ilara' || match[1] === 'elva' ? 'hero-female' : 'hero-male'
}

export function dressResident(root: T.Object3D, actor: ActorModelInput, procedural: boolean) {
  const role = actor.archetype?.trim().toLowerCase()
  const uniform = uniforms.get(role ?? '')
  if (uniform) {
    dressWatch(root,procedural,uniform)
    return true
  }
  const costume = outfit(role)
  if (!costume) return false
  // Персональная одежда Дины не заменяет штатный передник других трактирщиц.
  if (role === 'трактирщица' && actor.label.toLowerCase() !== 'дина шу') return false
  const [key, cut, wool, hair, extra, face = cut] = costume
  if (!procedural) root.userData.residentCostume = key
  dressVillager(root, cut, procedural, face)
  const clerk = /учётчица|весовщица|писчица/u.test(role ?? '')
  root.traverse(node => {
    if (!(node instanceof T.Mesh) || !node.visible) return
    const name = node.name
    if ((key === 'scribe' && /marten-(felt-hat|purse)/u.test(name))
      || (!clerk && /elva-(keys|spectacles|ledger)/u.test(name))
      || (cut === 'lars' && role !== 'рыбак' && name.endsWith('mooring-rope'))
      || /ilara-(guild-chain|copper-circlet)|gedrik-scar/u.test(name)
      || (cut === 'toban' && !role?.includes('мельничный') && name.endsWith('miller-cap'))) node.visible = false
    if (extra === 'mist' && node.material instanceof T.MeshStandardMaterial) {
      node.material.transparent = true
      node.material.depthWrite = false
      node.material.opacity = .58
      node.material.emissive.set('#336b74')
    }
    // Купец и певчая носят узорную ткань гильдии с исходной вышивкой.
    if ((key === 'trader' || key === 'velvet') && !name.endsWith('-hair')) return
    const pigment = /-(hair|chignon)$/u.test(name) ? hair
      : /-(gown|coat|river-vest|shirt|sleeve|cuff|headscarf)$/u.test(name) ? wool
        : name.endsWith('miller-apron') && key !== 'host' && !role?.includes('мельничный') ? '#553528' : null
    if (!pigment) return
    const color = new T.Color(pigment)
    const attr = node.geometry.getAttribute('color')
    if (!attr) return
    for (let i = 0; i < attr.count; i++) {
      const gain = .78 + .45 * attr.getY(i)
      attr.setXYZ(i, color.r * gain, color.g * gain, color.b * gain)
    }
    if (name.endsWith('-gown') || name.endsWith('-coat')) {
      // Белая ткань с узором уже окрашена на текстуре исходной выкройки.
      // Оставляем здесь орнамент из складок и контрастную кайму.
      const mat = node.material
      if (mat.map) { mat.map.dispose(); mat.map = null }
      const pos = node.geometry.getAttribute('position')
      const trim = new T.Color('#be9960')
      const hem = cut === 'ilara' ? .295 : cut === 'elva' ? .448 : cut === 'marten' ? .766 : .837
      for (let i = 0; i < attr.count; i++) {
        if (Math.abs(pos.getY(i) - hem) < .008) attr.setXYZ(i, trim.r, trim.g, trim.b)
      }
    }
  })
  if (!extra || extra === 'mist') return true
  const { head, cloth, torso } = tailor(root, procedural, true)
  const straw = extra === 'straw'
  const linen = straw ? '#cfa362' : extra === 'apron' ? '#e5d6b7' : '#a3593a'
  head('work-' + extra, cloth, wrap([
    [1.894, .003, .003, -.036, linen], [1.87, .094, .111, -.042, linen],
    [1.818, .12, .124, -.022, linen], [1.79, .123, .13, -.022, wool],
    [1.765, .124, .131, -.022, wool], [1.762, .13, .14, -.022, linen],
    [1.745, straw ? .265 : .125, straw ? .252 : .139, -.022, linen],
  ], straw ? .002 : .005), bead([0, 1.73, -.161], [.059, .048, .032], wool))
  if (extra === 'apron') {
    torso('work-apron', cloth, panel(18, 8, (u, i) => {
      const a = (u - .5) * 1.58
      const r = [.17, .18, .16, .168, .225, .235, .245, .261, .264][i]
      return [r * Math.sin(a), 1.385 - i * .103, r * Math.cos(a) + .005,
        i === 7 ? '#b29368' : linen, .96 + .05 * Math.cos(37 * u)]
    }), ...[-1, 1].map(s => cord([[.07*s, 1.52, .035], [.082*s, 1.451, .1], [.085*s, 1.375, .157]], .015, linen)))
  }
  return true
}
