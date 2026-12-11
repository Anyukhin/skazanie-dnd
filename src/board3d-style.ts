/**
 * Рисованный стиль 3D-доски: пол, общие материалы и модели предметов из пакета
 * `public/assets/styles/stylized/`. Меняет только вид — игровые данные,
 * правила и то, что видит другой игрок, от него не зависят.
 *
 * Модели пакета не несут своих текстур: материалы с именем `skz:<ключ>`
 * заменяются общими материалами пакета (рисованные фактуры Quaternius), а
 * оттенок детали задают цвета вершин. Так сотня моделей делит десяток текстур.
 */
import * as THREE from 'three'
import { bleedCutoutTexture } from './board3d-cutout'
import type { GraphicsStylePack } from './board3d-style-pack'

export * from './board3d-style-pack'

export type StyleMaterialBinder = {
  /** Заменяет материалы `skz:*` в модели; возвращает число замен. */
  bind: (root: THREE.Object3D) => number
  /** Все текстуры, запрошенные до сих пор, загружены (или не загрузились). */
  ready: () => Promise<void>
}

/**
 * Подстановка общих материалов пакета вместо `skz:<ключ>`. Один экземпляр
 * на загрузку моделей сцены: материал и его текстуры создаются один раз и
 * освобождаются вместе с моделями. Неизвестный ключ оставляет материал файла.
 * `loadTexture` внедряется в тестах: возвращает текстуру и вызывает `done`, когда картинка пришла.
 */
export function createStyleMaterialBinder(
  stylePack: GraphicsStylePack,
  loadTexture: (url: string, done: () => void) => THREE.Texture = (url, done) => new THREE.TextureLoader().load(url, done, undefined, done),
): StyleMaterialBinder {
  const textures = new Map<string, THREE.Texture>()
  const pending: Promise<void>[] = []
  const materials = new Map<string, THREE.MeshStandardMaterial>()
  const texture = (url: string, color: boolean, cutout = false) => {
    let map = textures.get(url)
    if (!map) {
      let done = () => {}
      pending.push(new Promise<void>((resolve) => { done = resolve }))
      // Листва: пустые пиксели получают цвет листа до первой отрисовки
      // (`bleedCutoutTexture`), иначе дальние кроны чернеют в мипмапах.
      const loaded: THREE.Texture = loadTexture(url, () => { if (cutout) bleedCutoutTexture(loaded); done() })
      map = loaded
      // UV моделей glTF: начало в верхнем левом углу картинки.
      map.flipY = false
      map.wrapS = map.wrapT = THREE.RepeatWrapping
      map.anisotropy = 4
      if (color) map.colorSpace = THREE.SRGBColorSpace
      textures.set(url, map)
    }
    return map
  }
  const material = (key: string, vertexColors: boolean) => {
    const spec = stylePack.materials[key]
    if (!spec) return null
    const id = `${key}:${vertexColors}`
    let result = materials.get(id)
    if (!result) {
      const orm = spec.orm ? texture(spec.orm, false) : null
      result = new THREE.MeshStandardMaterial({
        name: `skz:${key}`, vertexColors,
        map: texture(spec.color, true, (spec.alphaTest ?? 0) > 0), normalMap: spec.normal ? texture(spec.normal, false) : null,
        roughnessMap: orm, metalnessMap: orm, aoMap: orm, aoMapIntensity: .8,
        roughness: spec.roughness, metalness: orm ? spec.metalness : 0, alphaTest: spec.alphaTest ?? 0,
        // Край выреза сглаживается MSAA, как у листвы моделей (`prepareCutoutMaterials`).
        alphaToCoverage: (spec.alphaTest ?? 0) > 0,
        side: spec.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      })
      materials.set(id, result)
    }
    return result
  }
  const bind = (root: THREE.Object3D) => {
    let bound = 0
    root.traverse((object) => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh) return
      const replace = (current: THREE.Material) => {
        if (!current.name.startsWith('skz:')) return current
        const shared = material(current.name.slice(4), Boolean(mesh.geometry.getAttribute('color')))
        if (!shared) return current
        current.dispose()
        bound += 1
        return shared
      }
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(replace) : replace(mesh.material)
    })
    return bound
  }
  return { bind, ready: () => Promise.all(pending).then(() => undefined) }
}
