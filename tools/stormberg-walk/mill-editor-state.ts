import * as THREE from 'three'

export type Item = { id: string; name: string; object: THREE.Object3D }
export type Values = Record<string, number>
export type Field = {
  key: string; name: string; min: number; max: number; step: number; initial: number
  set: (value: number) => void; unit?: string; item?: Item
}

export function itemFields(item: Item): Field[] {
  const { id, object } = item
  const fields: Field[] = []
  function add(key: string, name: string, initial: number, min: number, max: number,
    step: number, set: (value: number) => void, unit = '') {
    fields.push({ key: id + '.' + key, name, initial, min, max, step, set, unit, item })
  }
  for (const axis of ['x', 'z', 'y'] as const) {
    const value = object.position[axis]
    const range = axis === 'y' ? 1 : 6
    add(axis, 'Положение ' + axis.toUpperCase(), value, Math.floor(value - range),
      Math.ceil(value + range), .01, n => { object.position[axis] = n })
  }
  if (object instanceof THREE.PointLight) {
    add('intensity', 'Сила света', object.intensity, 0, Math.max(10, object.intensity * 4), .05, n => { object.intensity = n })
    add('color', 'Цвет света', object.color.getHex(), 0, 0xffffff, 1, n => object.color.setHex(n))
  } else {
    const rotation = object.rotation.y
    add('yaw', 'Поворот', 0, -180, 180, 1, n => { object.rotation.y = rotation + THREE.MathUtils.degToRad(n) }, '°')
    const scale = object.scale.clone()
    for (const [axis, label] of [['x', 'Ширина'], ['y', 'Высота'], ['z', 'Глубина']] as const) {
      add('scale' + axis.toUpperCase(), label, 100, 25, 200, 1, n => { object.scale[axis] = scale[axis] * n / 100 }, '%')
    }
  }
  return fields
}

// Вся правка, включая свет и ракурс, принимается или откатывается целиком.
export function createSettings(fields: Field[], refresh: () => boolean) {
  const defaults: Values = Object.fromEntries(fields.map(f => [f.key, f.initial]))
  let values = { ...defaults }
  const undo: Values[] = []
  function apply(next: Values) {
    const changed = fields.filter(f => values[f.key] !== next[f.key])
    if (changed.some(f => !Number.isFinite(next[f.key]) || next[f.key] < f.min || next[f.key] > f.max)) return false
    for (const f of changed) f.set(next[f.key])
    if (changed.some(f => f.item) && !refresh()) {
      for (const f of changed) f.set(values[f.key])
      refresh()
      return false
    }
    values = next
    return true
  }
  function commit(before: Values) {
    // Между правками можно закрыть панель и повернуть камеру в прогулке.
    // Отмена, например, движения стула должна сохранить новый ракурс.
    const changed = fields.filter(f => before[f.key] !== values[f.key])
    if (!changed.length) return
    undo.push(Object.fromEntries(changed.map(f => [f.key, before[f.key]])))
    if (undo.length > 50) undo.shift()
  }
  return {
    defaults, apply, commit,
    get values() { return values },
    get canUndo() { return undo.length > 0 },
    undo() {
      const previous = undo.at(-1)
      if (!previous || !apply({ ...values, ...previous })) return false
      undo.pop()
      return true
    },
    load(raw: string, id: string) {
      const saved = JSON.parse(raw)
      if (saved?.id !== id || saved.version !== 1 || typeof saved.note !== 'string' || saved.note.length > 4000
          || !saved.values || !apply(Object.fromEntries(fields.map(f => [f.key, saved.values[f.key]])))) return
      return { note: saved.note as string }
    },
  }
}
