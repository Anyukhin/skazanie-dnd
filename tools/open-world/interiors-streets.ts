import { chestSites } from './chest-sites'
import { fordYard } from './willow-yards'
import { fordId } from './willow-ground'
import { dressMillSquare } from './mittlayd-streets'
import { describeProps } from './city-interactions'
import { dressYards } from './stormberg-yards'
import { market } from './street-life'
export { streetCast, walkStreet } from './street-life'
import { buildings, type Building } from './buildings'
import type { Prop } from './interiors-layout'
import { heightAt, roadDistance, waterAt } from './terrain'

// Только для старта внутри переставленного предмета. Выход через ближайшую
// грань, у скруглённого угла — в сторону от угла. Те же условия в stormberg.rs.
export function exitsRelocated(x: number, z: number, nextX: number, nextZ: number, w: number, d: number) {
  const u = Math.abs(x) - w/2, v = Math.abs(z) - d/2
  const dx = x === 0 ? Math.abs(nextX) : Math.sign(x)*(nextX-x)
  const dz = z === 0 ? Math.abs(nextZ) : Math.sign(z)*(nextZ-z)
  if (u <= 0 && v <= 0) return (u >= v && dx > 0) || (v >= u && dz > 0)
  const a = Math.max(0,u), b = Math.max(0,v)
  return a*a + b*b < .29*.29 && a*dx + b*dz > 0
}

// Все размеры в метрах. Расстояние от фасада отсчитывается по местной оси +Z.
export function streets() {
  const occupied: { x: number; z: number; r: number; rx: number; rz: number; b: Building }[] = []
  const lots = buildings.map((b, index) => {
    if (b.placeId===fordId) return fordYard(b)
    const props: Prop[] = []
    let relocated = false
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw)
    const capital = b.placeId.endsWith('stormberg')
    const river = b.placeId.endsWith('mittlayd')
    const edge = b.width / 2 - 1
    function add(key: string, x: number, front: number, w: number, h: number, d: number, turn = 0, note?: [string, string]) {
      const z = front + b.depth / 2
      const u = b.x + c*x + s*z, v = b.z - s*x + c*z
      const r = Math.hypot(w, d) / 2
      if (roadDistance(u, v) <= 2.45 + r || waterAt(u, v)) return
      // Соседний фасад может быть повёрнут под другим углом. Оставляем место
      // под створку, уличный маршрут жителя и подход к соседнему дому.
      for (const other of buildings) {
        if (other === b || other.placeId !== b.placeId) continue
        const dx = u - other.x, dz = v - other.z
        const a = Math.cos(other.yaw), t = Math.sin(other.yaw)
        const lx = dx*a - dz*t, lz = dx*t + dz*a - other.depth / 2
        if (Math.abs(lx) < other.width / 2 + r + .9 && lz > -other.depth - r - .9 && lz < r + 2.4) return
        if (Math.abs(lx) < r + 1.6 && lz >= 0 && lz < 6 + r) return
      }
      // Прямоугольные кварталы позволяют ставить товар вплотную к соседнему прилавку.
      const [rx, rz] = (Math.round(b.yaw*2/Math.PI) + turn) % 2 ? [d/2,w/2] : [w/2,d/2]
      if (occupied.some(p => p.b !== b && (capital
        ? Math.abs(u-p.x) < rx+p.rx+.14 && Math.abs(v-p.z) < rz+p.rz+.14
        : Math.hypot(u-p.x,v-p.z) < r+p.r+.7))) return
      occupied.push({ x: u, z: v, r, rx, rz, b })
      const info = note && { name: note[0], action: 'Осмотреть', text: note[1] }
      props.push({ info, key, x, z, w, h, d, turn, ...(relocated ? { relocated } : {}), y: heightAt(u, v) - b.y - .035 })
    }
    const lamp = (x: number, z: number) => add('sk_lamp_post', x, z, .57, 2.96, .6)
    const planter = (x: number, z: number) => add('detail_street_planter', x, z, 1.06, 1.8, 1.06)
    const bed = (x: number, z: number, turn = 0) => add('detail_flower_bed', x, z, 2.95, .76, 1.2, turn)
    const seat = (x: number, z: number, turn = 0) => add('bench', x, z, 2.46, .54, .58, turn)
    const barrel = (x: number, z: number) => add('barrel', x, z, .83, 1.13, .83)
    const crate = (x: number, z: number) => add('crate_wooden', x, z, .98, .93, .93)
    const row = capital && market(b)
    if (row) {
      const { side: s, outer, north, fish } = row
      lamp(-s*2.9,1.3)
      if (north && outer) {
        add(fish ? 'kenney_town_stall_green' : 'kenney_town_stall_red',s*3,4.4,2.4,3.18,3.2,1)
        if (fish) add('detail_fish_rack',s*5.7,4.6,1.86,1.8,.78,0,
          ['Свежий улов','К хвостам нескольких плоских рыб привязаны красные шерстинки.'])
        else add('detail_cloth_bolts',s*5.63,4.5,1.65,1.12,1.18,0,
          ['Рулоны холста','На кромке синего полотна белеют кристаллики соли.'])
      } else if (north) {
        if (fish) {
          add('detail_lobster_cage',s*2.61,4.6,1.45,.92,1.04)
          add('fishing_crates',s*4.1,4.3,1.26,1.15,1.18)
          barrel(s*2.8,2.9)
        } else {
          add('extra_merchant_wagon',s*3.45,4.25,3.58,1.74,2)
          crate(s*2.75,2.3)
        }
      } else if (outer) {
        if (fish) {
          add('detail_fishing_nets',s*3.4,4.35,2.4,1.87,1.1)
          add('extra_rope_coils',s*3.5,2.8,1.32,.42,1.23)
          add('detail_lobster_cage',s*5.4,4.3,1.38,.83,.94)
        } else {
          add('fruit_cart',s*3.44,4.5,2.52,2.25,1.28)
          crate(s*3,2.86)
          barrel(s*5.21,4.13)
        }
      } else {
        add(fish ? 'detail_scales_table' : 'kenney_town_stall_green',s*3,4.43,fish ? 2 : 2.4,fish ? 1.5 : 3.18,fish ? 1 : 3.2,fish ? 0 : 1)
        if (fish) barrel(s*4.92,4.45)
        else add('detail_flour_bin',s*5.45,4.35,1.16,1.13,1.09)
      }
    } else if (capital && b.model === 'Crown') {
      for (const side of [-1, 1]) {
        planter(side * 4.92, 1.1)
        planter(side * 6.72, 1.1)
        lamp(side * 2.95, 4)
      }
      // Слева от главного прохода водоносы наполняют вёдра с юга.
      // С востока подходит Инга. Доску читают с запада, за ней идёт Герт.
      add('detail_fountain', -5.8, 10.48, 3.55, 2.28, 3.55)
      bed(4.55, 11.55)
      lamp(3.28, 8.08)
      add('detail_notice_board', 7.24, 4.3, 2.16, 2.38, .48, -1,
        ['Доска объявлений','«Кто найдёт судового кота с „Ласточки“, просьба вернуть на борт. Примета — одно ухо. Плату выдадим сельдью».'])
      add('detail_sign_post_city', 6.91, 12.31, 1.45, 2.54, .58, 0,
        ['Указатель','К западу — суконные ряды. К востоку — рыбный торг. Южный тракт ведёт к озеру.'])

      // Право выйти из декора при загрузке прежней позиции относится
      // только к новым местам. Не расширяем его на фонтан, дома и деревья.
      relocated = true
      // Скамья на оси фонтана. Между сиденьем и чашей оставлен проход.
      bed(-5.8, 5.22)
      seat(-5.8, 6.85)
      lamp(-8.1, 6.65)
      lamp(-3.5, 6.65)
      // Звонарь ходит между колоколом и доской у восточного крыла.
      // Площадка перед ними открыта, вторая скамья смотрит на торговый тракт.
      add('detail_bell_frame', 7.8, 7.42, 2.05, 2.8, 1.19, -1)
      seat(4.27, 13.18)
    } else if (capital && b.kind === 'hall') {
      add('detail_sail_bundle',-3.68,1.52,2.51,1.04,1.52)
      add('extra_rope_coils',-2.85,3.2,1.32,.4,1.25)
      add('detail_cargo_net',4.24,1.67,2.22,1.53,1.84)
      lamp(-5.65,1.3)
    } else if (capital && b.kind === 'forge') {
      add('detail_quench_tub',-2.51,1.21,1.31,.91,1.21)
      add('detail_coal_pile',-4.25,1.24,1.68,.74,1.34)
      add('detail_sawhorse',3.24,1.2,1.96,1.1,.94)
    } else if (capital && b.kind === 'house' && b.name.includes('сетей')) {
      add('detail_fishing_nets',-2.85,1.3,2.44,1.79,1.15)
      add('detail_washtub',2.76,1.42,1.21,.78,1.21)
    } else if (b.kind === 'court' || b.kind === 'temple') {
      lamp(-2.44, 1.35)
      if (edge >= 4) bed(-edge + .55, 3.14)
      if (edge > 4) seat(edge, capital ? 2.1 : 1.15, 1)
    } else if (b.kind === 'tavern') {
      add('detail_notice_board', -2.72, 1.1, 1.57, 2.02, .38)
      barrel(-edge, 1.1)
      barrel(-edge + .94, 1.82)
      lamp(edge, 1.28)
      seat(-3.85, 4.15)
      if (river) {
        add('kenney_town_stall_green', 5.24, 5, 3.2, 3.12, 2.52, -1,
          ['Завтрак лодочника', 'У каждой буханки сбоку надрез под ломоть сыра. Можно держать завтрак одной рукой, а другой править веслом.'])
        add('fruit_cart', -5.23, 7.55, 2.8, 2.36, 1.18, 1,
          ['Тележка с фруктами', 'От телеги до крыльца тянется цепочка яблочных огрызков. Последний кто-то аккуратно поставил на ступеньку.'])
        bed(3.42, 8.95)
        lamp(-2.95, 7.05)
      }
    } else if (b.kind === 'shop') {
      if (b.model === 'Mill') add('detail_hay_bales', -2.97, 1.82, 2.25, .92, 1.35, 1)
      else add('kenney_town_stall_green', -3.4, 2.14, 2.82, 2.9, 2.31, 0,
        river ? ['Проба помола', 'Клара положила возле каждого ларя хлеб из той же муки. У светлого мякиш мелкий и плотный, в тёмном хрустят отруби.'] : undefined)
      crate(-2.94, 4.1)
      barrel(-4.1, 4.1)
    } else if (b.kind === 'forge' || b.kind === 'prison' || b.kind === 'hall') {
      crate(-2.63, 1.1)
      barrel(-3.7, 1.2)
      if (b.kind === 'prison') lamp(-4.88, 1.23)
      if (b.kind === 'hall' && river) add('extra_merchant_wagon', 4.85, 4.25, 4, 1.76, 2)
    } else if (b.kind === 'house') {
      if (index % 3 === 0) planter(-2.8, 1.1)
      else if (index % 3 === 1) seat(-3, 1.13)
      else add('detail_flower_bed', -2.83, 1.27, 2.25, .64, .92)
    } else if (b.kind === 'tower') lamp(-2.46, 1.13)
    return props
  })
  dressYards(buildings, lots)
  dressMillSquare(buildings, lots)
  lots.forEach((props,i)=>describeProps(buildings[i],props,true))
  for (const site of chestSites) {
    const index = buildings.findIndex(b => b.id === site.building)
    const b = buildings[index]
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw)
    const dx = site.x - b.x, dz = site.z - b.z
    lots[index].push({
      key: 'chest_wood', w: 1.32, h: .8, d: .82, turn: site.turn, relocated: true,
      x: dx*c - dz*s, z: dx*s + dz*c, y: heightAt(site.x, site.z) - b.y - .025,
      info: { chestId: site.id, name: site.name, action: 'Обыскать', text: 'Припасы для путников.' },
    })
  }
  return lots
}
