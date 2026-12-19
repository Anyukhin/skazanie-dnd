import type { BufferGeometry } from 'three'

// Размеры повторяющихся деталей building-kit.glb в локальных метрах.
// Правим исходную геометрию один раз до клонирования, включая торцы и
// боковины. Материал, тени и проход глубины получают одинаковую поверхность.
export function fitJoinery(name: string, geometry: BufferGeometry) {
  const door = name === 'Leaf'
  const roof = name.endsWith('Roof')
  const wall = /Wall[0-3]$/.test(name)
  if (!door && !roof && !wall) return
  const p = geometry.getAttribute('position')
  const near = (a: number, b: number) => Math.abs(a-b) < .0001
  const facade = name.endsWith('Wall0')
  const side = name.endsWith('Wall1') || name.endsWith('Wall3')
  const normal = geometry.getAttribute('normal')
  const internal = (door || roof) && geometry.index ? new Uint8Array(p.count) : null
  for (let i=0; i<p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    // Щели дают блики неба в двери и светлые полосы под потолком.
    // Стыкуем доски, оставляя внешний край листа и нарисованные волокна.
    if (door) {
      if (near(Math.abs(z),.0725) && (near(y,0) || near(y,2.68)) && x>.01 && x<1.99) {
        p.setX(i,Math.round(x*4)/4)
        if (internal && Math.abs(normal.getX(i))>.99) internal[i]=1
      }
    } else if (roof) {
      if (near(y,3.8455) || near(y,3.8785)) {
        p.setZ(i,Math.round(z*2)/2)
        if (internal && Math.abs(normal.getZ(i))>.99) internal[i]=1
      }
    } else {
      // Вертикальные стойки и верхний пояс имели общую плоскость.
      // Утапливаем пояс на 12 мм, не отрывая его от штукатурки.
      if (near(y,3.345) || near(y,3.575)) {
        const axis = side ? 0 : 2
        const v = side ? x : z
        p.setComponent(i, axis, v + Math.sign(v)*.012)
      }
      // Откосы стены, цоколя и косяка заканчивались на одной линии
      // проёма. Подрезаем скрытые торцы за обрамлением по глубине слоя.
      if (facade && (near(Math.abs(x),1) || near(Math.abs(x),1.28))) {
        const depth = z-Math.round(z*2)/2
        const casing = near(depth,.175) || near(depth,.065)
        if (near(Math.abs(x),1.28)) {
          if (casing) p.setX(i,Math.sign(x)*1.292)
          continue
        }
        const inset = casing || near(y,2.735) || near(y,3.965) ? 0
          : near(depth,.12) || near(depth,.06) ? .008
          : near(depth,.08) || near(depth,.10) ? .019
          : near(depth,.125) || near(depth,.075) ? .024
          : near(depth,.145) || near(depth,-.005) ? .032 : .04
        p.setX(i, Math.sign(x)*(1+inset))
      }
    }
  }
  // После стыковки внутренние торцы соседних досок совпали бы.
  // В наборе один материал на часть, поэтому достаточно уплотнить индекс.
  const index = geometry.index
  if (internal && index) {
    let count = 0
    for (let i=0; i<index.count; i+=3) {
      const a=index.getX(i), b=index.getX(i+1), c=index.getX(i+2)
      if (internal[a] && internal[b] && internal[c]) continue
      index.setX(count++,a)
      index.setX(count++,b)
      index.setX(count++,c)
    }
    geometry.setDrawRange(0,count)
  }
}
