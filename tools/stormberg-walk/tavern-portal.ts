import * as THREE from 'three'
import { tacticalMapFromCells } from '../../src/tactical-map-client'

export const tavernId = 'stormberg-tavern'
export const tavernName = 'Таверна «Семь узлов»'
export const entrance = { x: 6.1, z: 20.225 }
export const porch = { x: 7.3, z: 20.24, yaw: Math.PI / 2, pitch: .2, zoom: 2.26 }

// Геометрия зала независима от доски. Для плана используем те же клетки
// и те же препятствия, что и при прогулке по нему.
export function tavernPlan() {
  const cells = []
  for (let y = 3; y < 15; y++) for (let x = 5; x < 19; x++) {
    cells.push({ x, y, revealed: true, material: 'wood' as const, type: 'floor' as const })
  }
  return tacticalMapFromCells(cells)
}

export function tavernSign(scene: THREE.Scene) {
  const sign = new THREE.Group()
  sign.position.set(6.103, 1.927, entrance.z)
  sign.rotation.y = Math.PI / 2
  scene.add(sign)
  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 192
  const c = canvas.getContext('2d')!
  c.fillStyle = '#341e18'
  c.fillRect(0, 0, canvas.width, canvas.height)
  c.strokeStyle = '#bf8f4d'
  c.lineWidth = 6
  c.strokeRect(10, 10, 748, 172)
  c.lineWidth = 2
  c.strokeRect(21, 21, 726, 150)
  c.fillStyle = '#ffe4a0'
  c.font = 'bold 94px Alegreya, Georgia, serif'
  c.textAlign = 'center'
  c.fillText('Семь узлов', 384, 124)
  for (const x of [90, 678]) {
    c.save()
    c.translate(x, 96)
    c.beginPath()
    for (let i = 0; i <= 144; i++) {
      const t = Math.PI * i / 72
      c.lineTo(32 * Math.sin(t * 2), 46 * Math.sin(t * 3))
    }
    c.lineWidth = 6
    c.stroke()
    c.restore()
  }
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  const panel = new THREE.Mesh(new THREE.BoxGeometry(1.47, .364, .082), new THREE.MeshStandardMaterial({ color: '#533628' }))
  const letters = new THREE.Mesh(new THREE.PlaneGeometry(1.46, .36), new THREE.MeshBasicMaterial({ map, toneMapped: false }))
  letters.position.z = .042
  sign.add(panel, letters)
  for (const s of [-1, 1]) {
    const support = new THREE.Mesh(new THREE.BoxGeometry(.068, .29, .43), panel.material)
    support.position.set(s * .53, .156, -.17)
    sign.add(support)
  }
}
