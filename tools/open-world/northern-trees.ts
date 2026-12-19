// Все ракурсы остаются объёмными. Имена ключей совпадают с посевом мира.
export const northernTrees = {
  oak: new URL('./northern-trees/oak-a.glb',import.meta.url).href,
  oakB: new URL('./northern-trees/oak-b.glb',import.meta.url).href,
  crown: new URL('./northern-trees/birch-a.glb',import.meta.url).href,
  crownB: new URL('./northern-trees/birch-b.glb',import.meta.url).href,
  pine: new URL('./northern-trees/pine-a.glb',import.meta.url).href,
  pineB: new URL('./northern-trees/pine-b.glb',import.meta.url).href,
  elder: new URL('./northern-trees/elder.glb',import.meta.url).href,
} as const

export const northernMid = {
  oak: new URL('./northern-trees/oak-a-mid.glb',import.meta.url).href,
  oakB: new URL('./northern-trees/oak-b-mid.glb',import.meta.url).href,
  crown: new URL('./northern-trees/birch-a-mid.glb',import.meta.url).href,
  crownB: new URL('./northern-trees/birch-b-mid.glb',import.meta.url).href,
  pine: new URL('./northern-trees/pine-a-mid.glb',import.meta.url).href,
  pineB: new URL('./northern-trees/pine-b-mid.glb',import.meta.url).href,
} as const

export const northernFar = {
  oak: new URL('./northern-trees/oak-far.glb',import.meta.url).href,
  crown: new URL('./northern-trees/birch-far.glb',import.meta.url).href,
  pine: new URL('./northern-trees/pine-far.glb',import.meta.url).href,
} as const
