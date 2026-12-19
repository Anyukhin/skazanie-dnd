import type { Prop } from './interiors-layout'

// Прилавок остаётся единым препятствием. Мелочи на нём нужны только для отрисовки.
export function withMarketGoods(b: { placeId: string; kind?: string }, street: Prop[]) {
  if (b.placeId !== 'astohan-mittlayd') return street
  const stall = street.find(p => p.key === 'kenney_town_stall_green')
  if (!stall) return street

  const display = street.slice()
  const angle = stall.turn * Math.PI / 2
  const c = Math.cos(angle), s = Math.sin(angle)
  // Верх досок в исходной модели Kenney на 0,938 м при высоте тента 3,18 м.
  const y = stall.y + stall.h * .938 / 3.18
  const put = (key: string, across: number, along: number, w: number, h: number, d: number, turn = 0) => {
    display.push({
      key, w, h, d, y, turn: stall.turn + turn,
      x: stall.x + across*c + along*s, z: stall.z - across*s + along*c,
    })
  }
  if (b.kind === 'tavern') {
    put('sk_basket', -.39, -.54, .58, .42, .53)
    put('sk_jug', -.43, .14, .35, .46, .33)
    put('sk_jug', -.36, .59, .29, .36, .28, 2)
    put('sk_cheese_wheel', .29, -.58, .46, .18, .46)
    put('sk_cheese_wheel', .49, -.09, .35, .15, .35)
    put('sk_bread_loaf', .35, .31, .56, .21, .29)
    put('sk_bread_loaf', .42, .68, .47, .18, .26)
  } else if (b.kind === 'shop') {
    put('detail_flour_bin', .31, -.45, .68, .62, .63)
    put('detail_flour_bin', .36, .34, .57, .54, .58)
    put('sk_bread_loaf', -.43, -.56, .49, .19, .27)
    put('sk_bread_loaf', -.45, -.21, .46, .18, .25)
    put('book_5', -.38, .39, .42, .08, .53, 1)
  }
  return display
}
