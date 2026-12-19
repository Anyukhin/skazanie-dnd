import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { registerCspSafeEmbeddedTextureLoader } from '../../src/model-assets'

// В основной игре встроенные текстуры GLB загружаются через разрешённый img-src.
export function worldLoader() {
  const loader = new GLTFLoader()
  registerCspSafeEmbeddedTextureLoader(loader)
  return loader
}
