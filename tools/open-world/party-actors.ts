import { toAtlas, toWorld } from './world-space'
import { Group, type Scene } from 'three'
import {
  actorFigureHeight, createActorModel, DEFAULT_ACTOR_MODEL_MANIFEST,
  loadActorModelManifest, resolveModelProfile, type ActorModel, type ActorModelInput,
} from '../../src/actor-models'
import { inside } from './buildings'
import { floorHeight } from './inn-floor'
import { heightAt } from './terrain'

type PartyHero = {
  crouched?: boolean
  floor?:1
  id: string
  name: string
  x: number
  z: number
  actor?: ActorModelInput
}

type Figure = {
  crouched?: boolean
  floor?:1
  root: Group
  key: string
  request: AbortController
  actor?: ActorModel
  walking: boolean
  x: number
  z: number
}

function place(root: Group, x: number, z: number, floor:0|1=0) {
  const [wx,wz] = toWorld(x,z)
  root.position.set(wx, heightAt(x,z) + floorHeight(x,z,floor) + (inside(x,z) ? .065 : 0), wz)
}

export function createPartyActors(scene: Scene, local: Group) {
  const ranger = local.children[0]
  const figures = new Map<string, Figure>()

  function remove(id: string, figure: Figure) {
    figures.delete(id)
    figure.request.abort()
    figure.actor?.removeFromParent()
    figure.actor?.dispose()
    if (figure.root === local) ranger.visible = true
    else figure.root.removeFromParent()
  }

  async function load(figure: Figure, input: ActorModelInput) {
    const { signal } = figure.request
    // Каталог общий для партии, отмена одной фигуры не прерывает остальных.
    const manifest = await loadActorModelManifest().catch(() => DEFAULT_ACTOR_MODEL_MANIFEST)
    if (signal.aborted) return
    const height = actorFigureHeight(input, resolveModelProfile(input, manifest), 1, 1.75)
    const actor = await createActorModel(input, { manifest, height, signal })
    if (signal.aborted) {
      actor.dispose()
      return
    }
    figure.actor = actor
    if (figure.root === local) ranger.visible = false
    figure.root.add(actor)
  }

  function sync(hero: PartyHero | null | undefined, heroes: readonly PartyHero[]) {
    // Только текущая проекция. При смене своего героя меняется и владелец local.
    const visible = new Map<string, PartyHero>()
    if (hero) {
      for (const other of heroes) {
        if (other.id !== hero.id && Number.isFinite(other.x) && Number.isFinite(other.z)) {
          visible.set(other.id, other)
        }
      }
      if (hero.actor) visible.set(hero.id, hero)
    }
    for (const [id, figure] of figures) {
      if (!visible.has(id) || (figure.root === local) !== (id === hero?.id)) remove(id, figure)
    }
    for (const [id, member] of visible) {
      const input: ActorModelInput = member.actor ?? { id, label: member.name, kind: 'hero' }
      const key = JSON.stringify(input)
      const current = figures.get(id)
      if (current?.key === key) {
        current.crouched = member.crouched
        current.floor=member.floor
        current.x = member.x
        current.z = member.z
        continue
      }
      if (current) remove(id, current)
      const root = id === hero?.id ? local : new Group()
      if (root !== local) {
        root.name = member.name
        place(root, member.x, member.z,member.floor)
        scene.add(root)
      }
      const figure: Figure = {
        key, root, crouched:member.crouched, floor:member.floor, request: new AbortController(), walking: false, x: member.x, z: member.z,
      }
      figures.set(id, figure)
      void load(figure, input).catch(() => {
        if (figures.get(id) === figure) remove(id, figure)
      })
    }
  }

  function update(dt: number, speed: number,floor:0|1=0, mode: 'battle' | 'airborne' | 'ground' = 'ground') {
    for (const figure of figures.values()) {
      const { root, actor, x, z } = figure
      if (!actor) continue
      let walking = speed > .04
      if (root !== local) {
        root.visible=(figure.floor??0)===floor
        const p = root.position
        const [wx,wz] = toWorld(x,z)
        const dx = wx-p.x, dz = wz-p.z
        const distance = Math.hypot(dx,dz)
        // Дальняя смена позиции — переход, без прогулки через стены.
        walking = distance > .025 && distance < 8
        if (walking) {
          root.rotation.y = Math.atan2(dx,dz)
          const t = Math.min(1, dt*6/distance, 1-Math.exp(-dt*12))
          place(root, ...toAtlas(p.x+dx*t, p.z+dz*t),figure.floor)
        } else place(root,x,z,figure.floor)
      }
      if (figure.walking !== walking || root.userData.fieldStrikeEnded) {
        delete root.userData.fieldStrikeEnded
        actor.setPose(walking ? 'walk' : 'idle')
        figure.walking = walking
      }
      actor.update(dt)
      if (mode !== 'battle') actor.crouch?.(!!figure.crouched, dt, root !== local || mode === 'ground')
    }
  }
  // Позиции уже видимых фигур. На другом этаже они не отображаются и на мини-карте.
  const visiblePositions = () => Array.from(figures.values())
    .filter(f => f.root !== local && f.root.visible && f.actor)
    .map(f => f.root.position)
  const crouched = () => Array.from(figures.values()).some(f => f.root === local && f.crouched)
  return { sync, update, visiblePositions, crouched, actorRoot:(id:string)=>figures.get(id)?.root }
}
