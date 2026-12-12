import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Mesh, MeshStandardMaterial, type Group } from 'three'

type Row = [height: number, width: number, depth: number, shift: number, gap: number]

/** Складки переходят с плеча на подол, ветер уводит длинные края назад. */
export function mantle(parent: Group, name: string, rows: Row[], pigment: string, piping: string, fray = 0, drift = 0) {
  const pos:number[]=[], colors:number[]=[], indices:number[]=[], cols = 64
  const shade = new Color(pigment), edging = new Color(piping)
  for(const [i,[height,width,depth,shift,gap]] of rows.entries()) {
    const v=i/(rows.length-1)
    for(let j=0;j<=cols;j++) {
      const t=j/cols, a=gap+(Math.PI*2-2*gap)*t
      const fold=Math.cos(10*a+.38*i)+.43*Math.sin(6*a-.31*i)
      const r=1+(.046+.042*v)*fold
      const edge=Math.min(j,cols-j)
      const notch=fray*(Math.max(0,Math.sin(t*75+.9*Math.cos(t*33)))**5+.36*Math.cos(t*22)+.27*Math.sin(t*163))
      pos.push(width*r*Math.sin(a)+drift*v*v, height+v**5*notch+.011*v*Math.sin(a*7), shift+depth*r*Math.cos(a))
      const c=(edge===0 || i===rows.length-2 ? edging : shade)
      const gain=(.8+.21*fold+.086*Math.sin(i*9+j*14))*(i===rows.length-1?.58:edge===1?.54:1)
      colors.push(c.r*gain,c.g*gain,c.b*gain)
      if(i && j) {
        const k=i*(cols+1)+j
        indices.push(k-cols-2,k-1,k,k-cols-2,k,k-cols-1)
      }
    }
  }
  const geo=new BufferGeometry()
  geo.setAttribute('position',new Float32BufferAttribute(pos,3))
  geo.setAttribute('color',new Float32BufferAttribute(colors,3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const cloth=new Mesh(geo,new MeshStandardMaterial({vertexColors:true,side:DoubleSide,roughness:.96}))
  cloth.name=name
  parent.add(cloth)
  return cloth
}
