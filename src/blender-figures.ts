import { Box3, Group, Matrix4, Mesh, Object3D, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { loadSharedModelBuffer, recordModelAssetParse, registerCspSafeEmbeddedTextureLoader } from './model-assets'
import type { ActorModel, ActorModelOptions } from './actor-models'

type Export = readonly [sha256: string, bytes: number]
declare const __SKAZANIE_FIGURES__: Record<string, Export>

// Синхронный путь в тестах и сторонние стенды не требуют Vite или библиотеки.
const library = typeof __SKAZANIE_FIGURES__ === 'undefined' ? {} : __SKAZANIE_FIGURES__

function joints(root: Object3D) {
  const result = new Map<string, Object3D>()
  const names = new Set<string>()
  let index = 0
  root.traverse(node => {
    if (node instanceof Mesh) return
    // При экспорте одноимённые узлы получали порядковый номер среди всех
    // узлов без сетки. Контроллеры движения продолжают видеть прежние имена.
    let name = node.name
    if (!name || names.has(name)) name = (name || 'anchor') + '-' + index
    names.add(name)
    index++
    if (name.startsWith('rig-')) result.set(name, node)
  })
  return result
}

function bindPose(figure: Group) {
  figure.updateWorldMatrix(true, true)
  const inverse = figure.parent!.matrixWorld.clone().invert()
  const targets = joints(figure)
  const bind = new Map<string, Matrix4>()
  for (const [name, node] of targets) bind.set(name, inverse.clone().multiply(node.matrixWorld))
  const size = new Box3().setFromObject(figure, true).getSize(new Vector3())
    .divide(figure.parent!.getWorldScale(new Vector3()))
  return (scene: Group) => {
    const root = scene.children[0]
    if (!root || scene.children.length !== 1 || !targets.size) throw Error('Нет корня или суставов фигуры')
    scene.updateMatrixWorld(true)
    const nodes = joints(root)
    if (nodes.size !== targets.size) throw Error('Изменился набор суставов')
    for (const [name, matrix] of bind) {
      const joint = nodes.get(name)
      if (!joint || !matrix.elements.every((v, i) => Math.abs(v - joint.matrixWorld.elements[i]) <= .002)) {
        throw Error('Смещена точка вращения ' + name)
      }
    }
    const extent = new Box3().setFromObject(root, true).getSize(new Vector3()).divide(size)
    if (!(extent.y > .8 && extent.y < 1.2 && [extent.x, extent.z].every(n => n > .65 && n < 1.4))) {
      throw Error('Размеры экспорта не соответствуют фигуре')
    }
    const pending: [Mesh, Object3D][] = []
    root.traverse(mesh => {
      if (!(mesh instanceof Mesh)) return
      if ('isSkinnedMesh' in mesh || 'isInstancedMesh' in mesh || mesh.children.length) throw Error('Нужны жёсткие сетки')
      let pivot = mesh.parent!
      while (pivot !== root && !targets.has(pivot.name)) pivot = pivot.parent!
      const destination = pivot === root ? figure : targets.get(pivot.name)!
      const local = pivot.matrixWorld.clone().invert().multiply(mesh.matrixWorld)
      local.decompose(mesh.position, mesh.quaternion, mesh.scale)
      mesh.castShadow = mesh.receiveShadow = true
      mesh.userData.board3dPickable = false
      pending.push([mesh, destination])
    })
    if (!pending.length) throw Error('Пустой экспорт Blender')
    // До этой точки действующая фигура не меняется. Не сбрасываем текущую
    // анимацию, даже если сеть ответила посреди шага или удара.
    const previous: Mesh[] = []
    figure.traverse(node => { if (node instanceof Mesh) previous.push(node) })
    const retired = new Group()
    for (const mesh of previous) retired.add(mesh)
    for (const [mesh, destination] of pending) destination.add(mesh)
    return retired
  }
}

/** Вызывается до первой позы. Запрос начнёт только владелец видимой фигуры. */
export function prepareBlenderFigure(model: ActorModel, figure: Group, id: string, dispose: (root: Group) => void) {
  const asset = library[id]
  if (!asset) return
  const [hash, bytes] = asset
  const attach = bindPose(figure)
  model.loadBlenderFigure = async (options: ActorModelOptions) => {
    const { signal, fetcher, maxGlbBytes, timeoutMs = 8000 } = options
    const url = '/assets/models/blender/' + hash + '.glb'
    let scene: Group | undefined
    try {
      const data = await loadSharedModelBuffer(url, { signal, fetcher, maxBytes: Math.min(bytes, maxGlbBytes ?? bytes), timeoutMs })
      if (data.byteLength !== bytes) throw Error('Не совпадает размер экспорта')
      signal?.throwIfAborted()
      const loader = new GLTFLoader()
      registerCspSafeEmbeddedTextureLoader(loader)
      recordModelAssetParse()
      scene = (await loader.parseAsync(data, '')).scene
      signal?.throwIfAborted()
      if (!model.loadBlenderFigure) return
      const previous = attach(scene)
      model.loadBlenderFigure = undefined
      model.blenderFigure = id
      dispose(previous)
    } catch {
      // Необязательная сетка. При сбое остаются готовые модель и анимация.
      signal?.throwIfAborted()
    } finally {
      if (scene) dispose(scene)
    }
  }
}
