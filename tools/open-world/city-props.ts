import { townHallPropUrls } from './town-hall-layout'
import { workshop } from './city-workshop'
import { harborPropUrls } from './harbor-props'
// Геометрия и материалы из мастерских Штормберга. Размеры, ориентацию
// и проходимость задаёт прежняя расстановка в домах и на улицах.
const models = new Map([
  ['copper_chandelier', new URL('./copper-anchor/copper_chandelier.glb', import.meta.url).href],
  ['copper_hearth', new URL('./copper-anchor/copper_hearth.glb', import.meta.url).href],
  ['copper_wall', new URL('./copper-anchor/copper_wall.glb', import.meta.url).href],
  ['copper_door', new URL('./copper-anchor/copper_door.glb', import.meta.url).href],
  ['copper_backbar', new URL('./copper-anchor/copper_backbar.glb', import.meta.url).href],
  ['copper_bar', new URL('./copper-anchor/copper_bar.glb', import.meta.url).href],
  ['detail_fountain', new URL('./city-props/detail_fountain.glb', import.meta.url).href],
  ['detail_washtub', new URL('./city-props/detail_washtub.glb', import.meta.url).href],
  ['sk_washbasin', new URL('./city-props/sk_washbasin.glb', import.meta.url).href],
  ['detail_folding_screen', new URL('./city-props/detail_folding_screen.glb', import.meta.url).href],
  ['detail_millstone', new URL('./city-props/detail_millstone.glb', import.meta.url).href],
  ['detail_bell_frame', new URL('./city-props/detail_bell_frame.glb', import.meta.url).href],
  ['detail_notice_board', new URL('./city-props/detail_notice_board.glb', import.meta.url).href],
  ['detail_sign_post_city', new URL('./city-props/detail_sign_post_city.glb', import.meta.url).href],
  ['detail_street_planter', new URL('./city-props/detail_street_planter.glb', import.meta.url).href],
  ['detail_scroll_rack', new URL('./city-props/detail_scroll_rack.glb', import.meta.url).href],
  ['detail_coat_rack', new URL('./city-props/detail_coat_rack.glb', import.meta.url).href],
  ['detail_globe', new URL('./city-props/detail_globe.glb', import.meta.url).href],
  ['cell-screen', new URL('./city-props/cell-screen.glb', import.meta.url).href],
  ['bench', new URL('./city-props/bench.glb', import.meta.url).href],
  ['sk_lamp_post', new URL('./city-props/sk_lamp_post.glb', import.meta.url).href],
  ['detail_scales_table', new URL('./city-props/detail_scales_table.glb', import.meta.url).href],
  ['sk_table_royal', new URL('./city-props/sk_table_royal.glb', import.meta.url).href],
  ['detail_potion_cabinet', new URL('./city-props/detail_potion_cabinet.glb', import.meta.url).href],
  ['kenney_town_stall_green', new URL('./city-props/kenney_town_stall_green.glb', import.meta.url).href],
  ['kenney_town_stall_red', new URL('./city-props/kenney_town_stall_red.glb', import.meta.url).href],
  ...Object.entries(harborPropUrls),
  ...Object.entries(workshop),
  ...Object.entries(townHallPropUrls),
])

export function refinedPropUrl(key: string): string | undefined {
  return models.get(key)
}
