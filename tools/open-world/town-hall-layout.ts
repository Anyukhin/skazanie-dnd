import type { Building } from './buildings'
import type { Prop } from './interiors-layout'

export const townHallPropUrls = {
  hall_column: new URL('./town-hall/column.glb', import.meta.url).href,
  hall_council: new URL('./town-hall/council.glb', import.meta.url).href,
  hall_lectern: new URL('./town-hall/lectern.glb', import.meta.url).href,
}

// Те же опоры использует галерея из hall.py. По оси z=0 проходит
// архивистка, а на востоке между опорами остаются весы и стол со свитками.
export function enrichHall(b: Building, props: Prop[]) {
  if (b.model !== 'Crown' || b.placeId !== 'astohan-stormberg') return
  // Старые торговые вымпелы остаются у торцов архивных стеллажей.
  for (const p of props) if (p.key === 'kenney_town_banner_green') {
    p.x = Math.sign(p.x) * 7.39
    p.z = -2.72
    p.turn = 0
  }
  for (const sign of [-1, 1]) {
    for (const z of [-3.34, -1.66, 2.52, 5.04]) {
      props.push({ key:'hall_column', x:sign * 4.35, z, w:.68, h:3.38, d:.68, y:0, turn:0, relocated:true })
    }
  }
  props.push(
    // У старой карты остаётся проход шириной 72 см. Сохранённый за ней герой
    // сможет выйти в зал мимо любого края помоста.
    { key:'hall_council', x:0, z:-5.38, w:3.52, h:1.79, d:.74, y:0, turn:0, relocated:true },
    { key:'hall_lectern', x:2.92, z:-2.67, w:.91, h:1.24, d:.73, y:0, turn:0, relocated:true,
      info:{ name:'Кафедра совета', action:'Читать', text:'Первым слово дадут лоцману. Рядом другой рукой приписано «Принести старые промеры и красную нить для отметки косы».' } },
  )
}
