import { BufferGeometry, Group, Mesh, MeshStandardMaterial, SkinnedMesh } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { ActorModelManifestEntry, ActorModelOptions, NormalizedActorModelInput } from './actor-models'
import { astohanHeroClass } from './astohan-hero-figures'
import { campaignEnemySlug } from './astohan-enemy-figures'
import { getBlenderReplacement, loadSharedModelBuffer, recordModelAssetParse } from './model-assets'

// Идентификатор берём из уже выбранного костюма. Имена игроков и внутренние
// профили NPC не участвуют ни в ключе кэша, ни в адресе запроса.
function outfitKey(root: Group, input: NormalizedActorModelInput, entry: ActorModelManifestEntry) {
  if (entry.profile === 'ghost-maid') return 'ghost-maid'
  if (root.userData.astohanNpcStyle) return 'npc-' + root.userData.astohanNpcStyle
  if (root.userData.residentCostume) return 'resident-' + root.userData.residentCostume
  const hero = astohanHeroClass(input)
  if (hero) return 'hero-' + hero
  const slug = input.modelKey ? input.modelKey.match(/^astohan-figure-(.+)$/)?.[1] : campaignEnemySlug(input)
  if (slug) return 'raider-' + slug
}

// Для исходной ткани меняются только координаты и оттенки. Отделка получает
// собственные веса на том же скелете и скрывается вместе с родительской деталью.
export function attachWardrobe(root: Group, layer: Group) {
  const pieces = new Map<string, Mesh[]>()
  root.traverse(node => {
    if (!(node instanceof Mesh)) return
    const list = pieces.get(node.name) ?? []
    list.push(node)
    pieces.set(node.name, list)
  })
  // Проверяем всю выкройку до первой замены. Например, у передника и головного
  // убора одно имя, а у призрачной служанки есть четыре одинаковых манжеты.
  const pending = layer.children.map(part => {
    if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial)) throw Error('Нет сетки костюма')
    const { target, count, number, skinned, extra } = part.userData
    const owner = pieces.get(target)?.[number]
    if (!owner || !(owner.material instanceof MeshStandardMaterial) || owner.geometry.attributes.position.count !== count
      || (owner instanceof SkinnedMesh) !== skinned) throw Error('Не совпала основа костюма ' + target)
    const geometry: BufferGeometry = part.geometry
    const { position, color, _bones, _weights } = geometry.attributes
    if (position?.itemSize !== 3 || color?.itemSize !== 3 || position.count !== color.count || !geometry.index) {
      throw Error('Неверные атрибуты костюма ' + target)
    }
    if (!extra) {
      const base = owner.geometry
      if (count !== position.count || (base.index?.count ?? count) !== geometry.index.count
        || !geometry.index.array.every((id, i) => id === (base.index?.array[i] ?? i))) throw Error('Изменилась выкройка ' + target)
    } else if (owner instanceof SkinnedMesh && (_bones?.itemSize !== 4 || _weights?.itemSize !== 4
      || _bones.count !== position.count || _weights.count !== position.count
      || !_bones.array.every(i => i < owner.skeleton.bones.length))) throw Error('Не совпали кости ' + target)
    return { owner, part, geometry, extra, source: owner.material, finish: part.material }
  })
  for (const { owner, part, geometry, extra, source, finish } of pending) {
    const { position, color, _bones, _weights } = geometry.attributes
    if (!extra) {
      const base = owner.geometry
      base.setAttribute('position', position)
      const original = base.attributes.color
      if (original?.itemSize === 4) {
        // Оставляем исходную прозрачность призрака.
        for (let i = 0; i < color.count; i++) original.setXYZ(i, color.getX(i), color.getY(i), color.getZ(i))
        original.needsUpdate = true
      } else base.setAttribute('color', color)
      base.computeVertexNormals()
      base.computeBoundingBox()
      base.computeBoundingSphere()
      if (owner instanceof SkinnedMesh) {
        if (owner.boundingBox) owner.computeBoundingBox()
        if (owner.boundingSphere) owner.computeBoundingSphere()
      }
      source.vertexColors = true
      continue
    }
    const material = finish.clone()
    if (source.transparent) {
      material.transparent = true
      material.opacity = source.opacity
      material.depthWrite = source.depthWrite
      material.emissive.copy(source.emissive)
    }
    let detail: Mesh
    if (owner instanceof SkinnedMesh) {
      geometry.setAttribute('skinIndex', _bones).deleteAttribute('_bones')
      geometry.setAttribute('skinWeight', _weights).deleteAttribute('_weights')
      const mesh = new SkinnedMesh(geometry, material)
      mesh.bind(owner.skeleton, owner.bindMatrix)
      detail = mesh
    } else detail = new Mesh(geometry, material)
    geometry.computeVertexNormals()
    detail.name = 'embroidery-' + owner.name
    detail.castShadow = owner.castShadow
    detail.receiveShadow = owner.receiveShadow
    detail.userData.board3dPickable = false
    owner.add(detail)
    part.removeFromParent()
    finish.dispose()
  }
}

export async function dressBlenderCharacter(root: Group, input: NormalizedActorModelInput,
  entry: ActorModelManifestEntry, options: ActorModelOptions, dispose: (group: Group) => void) {
  if (options.blender === false) return
  const key = outfitKey(root, input, entry)
  const url = key && getBlenderReplacement('wardrobe:' + key)
  if (!url) return
  const { signal, fetcher, maxGlbBytes, timeoutMs = 8000 } = options
  const limit = 2 * 1024 ** 2
  let layer: Group | undefined
  try {
    const buffer = await loadSharedModelBuffer(url, { signal, fetcher, timeoutMs, maxBytes: Math.min(maxGlbBytes ?? limit, limit) })
    signal?.throwIfAborted()
    recordModelAssetParse()
    layer = (await new GLTFLoader().parseAsync(buffer, '')).scene
    signal?.throwIfAborted()
    attachWardrobe(root, layer)
    root.userData.blenderWardrobe = key
  } catch {
    // Недоступный слой оставляет действующий костюм, отмену загрузки передаём владельцу фигуры.
    signal?.throwIfAborted()
  } finally {
    if (layer) dispose(layer)
  }
}
