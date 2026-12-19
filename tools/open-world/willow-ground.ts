import type { Building } from './buildings'

// Брод — квартал открытого мира. Не включаем его в список сюжетных карт.
// Порядок домов определяет постоянные идентификаторы жителей.
export const fordId = 'astohan-willow-ford'
export const fordLots = [
  ['HallHigh','hall','Хлебный амбар',616,978,0],
  ['Tile','shop','Весовая',601,985,Math.PI/2],
  ['Oak','house','Дом лозоплёта',602,1001,Math.PI],
  ['TileHigh','house','Дом кормчего',618,1007,Math.PI],
] as const satisfies readonly [Building['model'],Building['kind'],string,number,number,number][]

export function fordTerrace(x:number,z:number,y:number) {
  if (x<574 || x>630 || z<950 || y<=0) return y
  const edge=Math.max((594-x)/20,(x-624)/6,(970-z)/20,(z-1014)/10,0)
  if (edge>=1) return y
  const blend=edge*edge*(3-2*edge)
  // Спуск от разгрузочной площадки к причалу длиннее со стороны воды.
  return 3.65+(y-3.65)*(x>624 ? edge : blend)
}

type Lane = [number,number,number,number,number]
const lanes:Lane[] = [
  [631,998,623,995,1.52], [623,995,612,991,1.52],
  [623,995,618.15,999.7,1.14], [618.15,999.7,618,1003.7,1.14], [612,991,616,982.3,1.56],
  [618,986.5,614,987,1.04], [612,991,606.5,990,1.28],
  [606.5,990,607.7,985,1.1], [607.7,985,604.5,985,1.15],
  [606.5,990,606.5,991.15,1.04], [606.5,991.15,602,998,1.04], [612,991,612,991,3.8],
]
const portage:Lane[] = [[870,752,837,794,1.4]]

// Полуширина минус расстояние до оси. Отрисовка колеи и покос травы
// используют одни концы отрезков. Главные тракты и мосты не меняются.
export function willowTrail(x:number,z:number) {
  const segments = x>825 && x<880 && z>742 && z<804 ? portage
    : x>594 && x<637 && z>972 && z<1013 ? lanes : null
  let d=-100
  if (segments) for (const [a,b,u,v,w] of segments) {
    const dx=u-a, dz=v-b
    const t=Math.max(0,Math.min(1,((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz||1)))
    d=Math.max(d,w-Math.hypot(x-a-dx*t,z-b-dz*t))
  }
  return d
}

export function fordGrassClearing(x:number,z:number,margin:number) {
  return fordClearing(x,z,margin) || (x>820 && x<850 && Math.hypot(x-834,z-794)<5+margin)
    || (x>620 && x<645 && Math.hypot(x-633,z-999)<5+margin)
}

export function fordClearing(x:number,z:number,margin:number) {
  return (x>594-margin && x<625+margin && z>970-margin && z<1014+margin)
    || willowTrail(x,z)>-margin
}

function laneShader(segments:Lane[]) {
  return segments.map(([a,b,u,v,w])=>{
    const dx=u-a, dz=v-b
    return `{
      vec2 local=p-vec2(${a.toFixed(2)},${b.toFixed(2)});
      vec2 way=vec2(${dx.toFixed(2)},${dz.toFixed(2)});
      float dist=length(local-way*clamp(dot(local,way)/${(dx*dx+dz*dz||1).toFixed(2)},0.,1.));
      vergeWidth=max(vergeWidth,${w.toFixed(2)}-dist);
    }`
  }).join('\n')
}

export const fordTracks = `
  if ((p.x>594. && p.x<637. && p.y>972. && p.y<1013.) ||
      (p.x>825. && p.x<880. && p.y>742. && p.y<804.)) {
    float vergeWidth=-100.;
    if (p.y>950.) { ${laneShader(lanes)} }
    else { ${laneShader(portage)} }
    float soil=smoothstep(-.4,.16,vergeWidth+.22*turf+.29*mottling+.17*fleck);
    float wheel=1.-smoothstep(.028,.16,abs(vergeWidth-.55+.11*turf));
    vec3 clay=vec3(.39,.228,.102)*(1.+.26*fleck+.3*mottling+.17*turf-.26*wheel);
    diffuseColor.rgb=mix(diffuseColor.rgb,clay,soil*smoothstep(.03,.24,landHeight));
  }
`
