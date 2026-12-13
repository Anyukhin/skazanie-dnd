import * as T from 'three'
import type { ActorModelInput } from './actor-models'
import { dressVillager } from './astohan-villagers'
import { bead, cord, panel, tailor, wrap, type Villager } from './astohan-village-tailor'

// Та же выкройка и скелет, что в деревне. Ни внутренний id, ни теги
// социальной анкеты для выбора одежды не нужны.
type Outfit = [key: string, cut: Villager, wool: string, hair: string, accessory?: 'kerchief' | 'straw' | 'apron' | 'mist']
const costumes = new Map<string, Outfit>([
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

function outfit(role?: string) {
  return costumes.get(role?.trim().toLowerCase() ?? '')
}

export function residentModelKey(actor: ActorModelInput) {
  if (actor.appearance && !['warrior', 'mage', 'rogue'].includes(actor.appearance.profile)) return
  const match = actor.kind === 'neutral' && outfit(actor.archetype)
  if (match) return match[1] === 'ilara' || match[1] === 'elva' ? 'hero-female' : 'hero-male'
}

export function dressResident(root: T.Object3D, actor: ActorModelInput, procedural: boolean) {
  const role = actor.archetype?.trim().toLowerCase()
  const costume = outfit(role)
  if (!costume) return false
  // Персональная одежда Дины не заменяет штатный передник других трактирщиц.
  if (role === 'трактирщица' && actor.label.toLowerCase() !== 'дина шу') return false
  const [key, cut, wool, hair, extra] = costume
  if (!procedural) root.userData.residentCostume = key
  dressVillager(root, cut, procedural)
  const clerk = /учётчица|весовщица/u.test(role ?? '')
  root.traverse(node => {
    if (!(node instanceof T.Mesh) || !node.visible) return
    const name = node.name
    if ((!clerk && /elva-(keys|spectacles|ledger)/u.test(name))
      || (cut === 'lars' && role !== 'рыбак' && name.endsWith('mooring-rope'))
      || /ilara-(guild-chain|copper-circlet)|gedrik-scar/u.test(name)
      || (cut === 'toban' && !role?.includes('мельничный') && name.endsWith('miller-cap'))) node.visible = false
    if (extra === 'mist' && node.material instanceof T.MeshStandardMaterial) {
      node.material.transparent = true
      node.material.depthWrite = false
      node.material.opacity = .58
      node.material.emissive.set('#336b74')
    }
    const pigment = /-(hair|chignon)$/u.test(name) ? hair
      : /-(gown|coat|river-vest|shirt|sleeve|cuff|headscarf)$/u.test(name) ? wool
        : name.endsWith('miller-apron') && !role?.includes('мельничный') ? '#553528' : null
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
      const hem = cut === 'ilara' ? .295 : cut === 'elva' ? .448 : .837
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
