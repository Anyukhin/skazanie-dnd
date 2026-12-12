import * as THREE from 'three'
import type { ActorModel } from '../../src/actor-models'
import type { makeSpace } from './space'
import { createTavernActors } from './tavern-actors'
import type { TavernLayout } from './tavern-room'
import { simulateTavern } from './tavern-life-simulation'
import { distance, type Point } from './tavern-life-path'
import './tavern-dialogue.css'

export async function createTavernLife(scene: THREE.Scene, layout: TavernLayout, space: ReturnType<typeof makeSpace>, hero: ActorModel, ui: HTMLElement) {
  const actors = await createTavernActors(scene)
  // «К началу» перематывает расписания. Ответы забываются при выходе из зала.
  const memory = {}
  let sim = simulateTavern(layout, memory)
  const forward = new THREE.Vector3(0, 0, -1)
  const frames = sim.people.map(() => {
    const frame = { local: new THREE.Matrix4(), world: new THREE.Matrix4() }
    space.block(-.22, -.22, .22, .22, 1.17, 0, frame)
    return frame
  })
  function updateModels() {
    actors.update(sim.people.map((p, index) => {
      const frame = frames[index]
      frame.local.makeTranslation(-p.x, 0, -p.z)
      frame.world.makeTranslation(p.x, 0, p.z)
      return {
        id: p.id, x: p.x, z: p.z, yaw: p.yaw, mug: p.mug, lookAt: p.lookAt,
        stride: p.stride, walk: p.walk, drink: p.drink, serve: p.serve,
        seat: p.seated ? .292 : undefined, table: p.seated ? .505 : undefined,
        talk: p.action === 'talk' ? 1 : 0,
      }
    }), sim.elapsed)
  }

  const bubbles = Array.from({ length: 2 }, () => {
    const root = document.createElement('div')
    root.className = 'tavern-voice'
    const name = document.createElement('b'), words = document.createElement('p')
    root.append(name, words)
    root.hidden = true
    ui.append(root)
    return { root, name, words }
  })
  const head = new THREE.Vector3()
  function voices(camera: THREE.Camera, player: Point) {
    const occupied: { left: number; top: number; right: number; bottom: number }[] = []
    const audible = sim.current ? [] : sim.people.filter(p => p.saying && distance(p, player) < 9)
    audible.sort((a, b) => distance(a, player) - distance(b, player))
    for (const p of audible) {
      head.set(p.x, p.seated ? 1.07 : 1.32, p.z).project(camera)
      if (head.z < -1 || head.z > 1 || Math.abs(head.x) > .98 || Math.abs(head.y) > 1) continue
      const { root, name, words } = bubbles[occupied.length]
      if (words.textContent !== p.saying || name.textContent !== p.name) {
        name.textContent = p.name
        words.textContent = p.saying
      }
      root.hidden = false
      const width = root.offsetWidth, height = root.offsetHeight
      const x = (1 + head.x) * innerWidth / 2
      const left = Math.max(8, Math.min(innerWidth - width - 8, x - width / 2))
      const bottom = (1 - head.y) * innerHeight / 2 - 9
      const top = bottom - height
      if (top < (innerWidth <= 740 ? 118 : 83) || bottom > innerHeight - 80) continue
      if (occupied.some(b => b.right > left - 10 && b.left < left + width + 10 && b.top < bottom + 8 && b.bottom > top - 8)) continue
      root.style.setProperty('--speaker-x', (x - left) + 'px')
      root.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(top) + 'px)'
      occupied.push({ left, top, right: left + width, bottom })
    }
    for (let i = occupied.length; i < bubbles.length; i++) bubbles[i].root.hidden = true
  }

  const speech = document.createElement('section')
  speech.className = 'tavern-dialogue'
  speech.setAttribute('aria-live', 'polite')
  speech.hidden = true
  ui.append(speech)
  function close() {
    sim.close()
    speech.hidden = true
    speech.replaceChildren()
    ui.classList.remove('in-conversation')
  }
  function show() {
    const dialogue = sim.conversation()
    if (!dialogue) return
    const name = document.createElement('strong'), line = document.createElement('p')
    name.textContent = dialogue.name + ', ' + dialogue.role
    line.textContent = dialogue.text
    const answers = document.createElement('div')
    function button(shortcut: string, text: string, run: () => void) {
      const b = document.createElement('button'), key = document.createElement('kbd')
      b.className = 'game-action'
      b.type = 'button'
      key.textContent = shortcut
      b.append(key, text)
      b.onclick = run
      answers.append(b)
    }
    dialogue.choices.forEach((text, index) => button(String(index + 1), text, () => choose(index)))
    button('E', 'Попрощаться', close)
    speech.replaceChildren(name, line, answers)
    speech.hidden = false
    ui.classList.add('in-conversation')
  }
  function choose(index: number) {
    sim.choose(index)
    show()
  }
  function near() {
    if (sim.current) return sim.current
    let best = Infinity, found = null
    const player = hero.position
    for (const p of sim.people) {
      const d = distance(p, player)
      if (d > (p.id === 'elsa' ? 1.95 : 1.58)) continue
      const facing = ((p.x - player.x) * forward.x + (p.z - player.z) * forward.z) / Math.max(.001, d)
      const score = d - .75 * facing
      if (score < best) { found = p; best = score }
    }
    return found
  }
  return {
    tick(dt: number, player: Point, camera: THREE.Camera) {
      camera.getWorldDirection(forward)
      sim.tick(dt, player)
      updateModels()
      voices(camera, player)
    },
    near,
    interact() {
      const who = near()
      if (!who || sim.current) return false
      sim.talk(who.id)
      show()
      return true
    },
    talking: () => !!sim.current,
    choose, close,
    blocked: (x: number, z: number) => sim.people.some(p => distance(p, { x, z }) < .47),
    snapshot: () => sim.snapshot(),
    reset() {
      close()
      sim = simulateTavern(layout, memory)
      updateModels()
    },
    dispose() {
      close()
      ui.replaceChildren()
      actors.dispose()
    },
  }
}
