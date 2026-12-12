import * as T from 'three'
import { createActorModel, loadActorModelManifest } from '../../src/actor-models'
import { poseResident } from './tavern-motion'

export type TavernPose = {
  id: string
  x: number
  z: number
  yaw: number
  mug: boolean
  seat?: number
  table?: number
  walk?: number
  stride?: number
  talk?: number
  drink?: number
  serve?: number
  lookAt?: { x: number, z: number }
}

// Имена в каталоге фигур нужны только при загрузке костюмов.
const wardrobe: Record<string, [string, number]> = {
  elsa: ['Элва Камнеключ', 1.15], tim: ['Тобан', 1.16],
  bor: ['Ларс', 1.2], lea: ['Мира Венн', 1.17],
  fin: ['Торрен Вяз', 1.19], ina: ['Илара Медный Перст', 1.14],
  roy: ['Мартен Рыжий', 1.16], gerd: ['Гедрик Сол', 1.18],
}

export async function createTavernActors(parent: T.Object3D) {
  const manifest = await loadActorModelManifest()
  const cast = new Map<string, ReturnType<typeof poseResident>>()
  const group = new T.Group()
  group.name = 'tavern-guests'
  const dispose = () => {
    group.removeFromParent()
    cast.forEach(actor => actor.dispose())
    cast.clear()
    group.clear()
  }
  const results = await Promise.allSettled(Object.entries(wardrobe).map(async ([id, [label, height]], index) => {
    const actor = await createActorModel({ id, label, kind: 'neutral', archetype: 'warrior' }, { height, manifest })
    try {
      await actor.equipmentReady
      actor.actorLabel = id
      // Оставляем дорожный багаж и книгу в гардеробе.
      actor.traverse(mesh => {
        if (/-(trail-pack|ledger|riding-bow|bowstring|bow-sling|bow-bindings|rider-dispatch)$/.test(mesh.name)) mesh.visible = false
      })
      const resident = poseResident(actor, id, index)
      cast.set(id, resident)
      group.add(resident.root)
    } catch (error) {
      actor.dispose()
      throw error
    }
  }))
  for (const result of results) if (result.status === 'rejected') {
    dispose()
    throw result.reason
  }
  parent.add(group)
  return {
    update(people: readonly TavernPose[], seconds: number) {
      for (const person of people) cast.get(person.id)?.step(person, seconds)
    },
    dispose,
  }
}