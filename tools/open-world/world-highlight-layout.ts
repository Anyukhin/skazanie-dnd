export type Bounds=Pick<DOMRect,'left'|'right'|'top'|'bottom'>

// Панели игры живут в родительском документе. При масштабировании iframe
// учитываем и смещение, и соотношение размеров двух систем координат.
export function localHud(box:Bounds,frame:Bounds,width:number,height:number):Bounds {
  const scaleX=width/(frame.right-frame.left),scaleY=height/(frame.bottom-frame.top)
  return {left:(box.left-frame.left)*scaleX,right:(box.right-frame.left)*scaleX,
    top:(box.top-frame.top)*scaleY,bottom:(box.bottom-frame.top)*scaleY}
}

export function highlightLayout(x:number,y:number,w:number,h:number,bounds:Bounds,taken:Bounds[],sign?:Bounds) {
  const gap=6
  const clamp=(left:number)=>Math.round(Math.max(bounds.left+gap,Math.min(bounds.right-w-gap,left)))
  const base=Math.max(Math.round(y-h-6),sign?Math.ceil(sign.bottom+gap):0)
  const rows=sign?[base,base+h+gap+6]:[base,base-h-9,base-2*(h+9)]
  for(const top of rows) {
    const bottom=top+h+5
    if(top<bounds.top+gap||bottom>bounds.bottom-gap)continue
    const obstacles=taken.filter(b=>top<b.bottom+gap&&bottom>b.top-gap)
    const starts=new Set([clamp(x-w/2)])
    for(const b of obstacles) {
      starts.add(Math.ceil(b.right+gap))
      starts.add(Math.floor(b.left-w-gap))
    }
    let position:Bounds|undefined,best=Infinity
    for(const left of starts) {
      const right=left+w,offset=Math.abs(left+w/2-x)
      if(left<bounds.left+gap||right>bounds.right-gap||offset>w/2+34||offset>=best)continue
      if(obstacles.some(b=>left<b.right+gap&&right>b.left-gap))continue
      best=offset
      position={left,top,right,bottom}
    }
    if(position)return {...position,pin:Math.max(7,Math.min(w-7,x-position.left)),lift:Math.max(0,base-top)}
  }
}
