import * as THREE from 'three'
import { createActorModel, loadActorModelManifest } from '../../src/actor-models'
import { decorateAstohanHeroFigure } from '../../src/astohan-hero-figures'
import { poseResident } from './tavern-motion'

// Роли готового набора поз определяют утварь в руке и хват.
export async function millCast() {
  const manifest = await loadActorModelManifest()
  async function resident(label: string, role: string, pose: string, height: number, index: number) {
    const actor = await createActorModel({ id: pose, label, kind: 'neutral', archetype: role }, { height, manifest })
    await actor.equipmentReady
    actor.actorLabel = label
    actor.traverse(mesh => {
      if (/-(trail-pack|ledger|riding-bow|bowstring|bow-sling|bow-bindings|rider-dispatch)$/.test(mesh.name)) mesh.visible = false
    })
    return poseResident(actor, pose, index)
  }
  const [host, guest] = await Promise.all([
    resident('Фема', 'кухарка постоялого двора', 'elsa', 1.22, 0),
    resident('Йост', 'рыбак', 'bor', 1.2, 2),
  ])
  // Шейный платок из гардероба путников прикреплён к груди,
  // чтобы при взгляде через плечо он оставался поверх воротника.
  const neck = guest.root.getObjectByName('neck_01')!
  const chest = guest.root.getObjectByName('spine_03')!
  const scarf = decorateAstohanHeroFigure(new THREE.Group(), { kind: 'hero', archetype: 'rogue' })!
  neck.getWorldPosition(scarf.position)
  scarf.scale.set(.49, .62, .5)
  scarf.position.y -= .102
  chest.attach(scarf)
  host.root.scale.set(1.13, 1, 1.06)
  let seconds = 0, rest = 0
  // В готовой позе посетитель оставляет кружку на столе, когда поворачивается.
  // У высокой стойки в этом положении ладони должны опуститься на колени.
  const parked = guest.root.children.find(child => child.name === 'tankard')!
  const glance = new THREE.Vector3()
  function update(dt: number, player: THREE.Vector3, speaker: string | undefined, fema: THREE.Object3D, jost: THREE.Object3D) {
    seconds += dt
    const serving = speaker ? 0 : THREE.MathUtils.smoothstep(Math.sin(seconds * .92 - 2.5), -.42, .22)
    const sip = speaker ? 0 : THREE.MathUtils.smoothstep(Math.sin(seconds * .59 - .65), .52, .94)
    const local = (self: THREE.Object3D, other: THREE.Object3D) => {
      const watches = speaker || (player.distanceToSquared(self.position) < 8.3 && !serving)
      return self.worldToLocal(glance.copy(watches ? player : other.position))
    }
    host.step({ id: 'elsa', x: 0, z: 0, yaw: 0, mug: false, serve: serving,
      talk: Number(speaker === 'fema'), lookAt: local(fema, jost) }, seconds)
    rest = THREE.MathUtils.damp(rest, parked.visible && !sip ? 1 : 0, 9, dt)
    guest.step({ id: 'bor', x: 0, z: 0, yaw: 0, mug: true, drink: sip,
      seat: .398, table: .71 - .277 * rest, talk: speaker === 'jost' ? .61 : 0, lookAt: local(jost, fema) }, seconds)
    if (parked.visible) parked.position.y = .77
  }
  return { host, guest, update, dispose() { host.root.removeFromParent(); guest.root.removeFromParent(); host.dispose(); guest.dispose() } }
}
