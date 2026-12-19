// Координаты центра и полные размеры в метрах. Зоны настила перекрываются
// только на стыках. Отступ по внешнему краю оставляет стопу над досками.
export const deckRects = [
  {x:1197,z:216,width:38,depth:3.6},
  {x:1216,z:216,width:3.6,depth:27.6},
  {x:1216,z:201,width:3.6,depth:2.5},
  {x:1202,z:180.3,width:7.6,depth:68.2},
  {x:1190.3,z:156,width:16.2,depth:19.6},
  {x:1194.3,z:171.7,width:8.2,depth:12.2},
  {x:1237.7,z:158,width:64.2,depth:7.6},
  {x:1233.7,z:186,width:56.2,depth:7.6},
  {x:1264,z:163.7,width:11.6,depth:4.2},
  {x:1258,z:191.7,width:7.6,depth:4.2},
  {x:1221.7,z:198,width:32.2,depth:3.6},
]

export const ships = [
  { model:'dawn', x:1242, z:148.4, length:33, beam:9, yaw:0 },
  { model:'tide', x:1232, z:176.8, length:28, beam:8, yaw:Math.PI },
] as const

// Обе постройки используют открытый комплект Hall, ширина фасада 12 м.
// Вторая повёрнута дверью к разгрузочной улице.
export const stores = [
  { x:1190, z:151.1, yaw:0, scale:.82, name:'Склад заморских тканей' },
  { x:1194, z:171.7, yaw:Math.PI/2, scale:.72, name:'Парусный ангар' },
]

export const storeWalls = stores.flatMap(({x,z,yaw,scale}) => {
  function wall(u:number,v:number,w:number,d:number) {
    return {key:'wall' as const,x:x+scale*(u*Math.cos(yaw)+v*Math.sin(yaw)),z:z+scale*(-u*Math.sin(yaw)+v*Math.cos(yaw)),
      width:scale*(yaw?d:w),depth:scale*(yaw?w:d),height:4,turn:0}
  }
  return [wall(0,-5,12.54,.66), wall(-6,0,.66,10.6), wall(6,0,.66,10.6),
    wall(-3.48,5,5.04,.66),wall(3.48,5,5.04,.66)]
})

// Центры четырёхметровых секций. Один список для настила, свай и пены.
export const wharf: {x:number,z:number,cross:boolean}[] = []
function strip(left:number,right:number,top:number,bottom:number,cross=false) {
  for(let x=left+2;x<right;x+=4)for(let z=top+2;z<bottom;z+=4)wharf.push({x,z,cross})
}
strip(1198,1206,146,214,true)
strip(1182,1198,146,166,true)
strip(1190,1198,166,178,true)
strip(1206,1270,154,162)
strip(1206,1262,182,190)
strip(1258,1270,162,166)
strip(1254,1262,190,194)
strip(1206,1238,196,200)
