import * as T from 'three'
const wood = new T.TextureLoader()
const textures = new Map<string, T.Texture>()
export function applySurface(m:T.Material) {
  if(typeof document==='undefined'||!(m instanceof T.MeshStandardMaterial) || m.map || !/^skz:kit-[a-z-]+$/.test(m.name)) return
  const key=m.name.slice(4)
  if(!textures.has(key)){
    const map=wood.load('/assets/styles/stylized/materials/'+key+'/color.jpg')
    map.colorSpace=T.SRGBColorSpace
    map.wrapS=map.wrapT=T.RepeatWrapping
    map.flipY=false
    textures.set(key,map)
  }
  m.map=textures.get(key)!
  m.needsUpdate=true
}
