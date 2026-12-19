// Отступ северного берега от оси русла через каждые 10 м вдоль течения.
// Ниже по течению начинается длинная отмель, выше по течению берег
// огибает косу у притока. Нулевая отметка проходит у Ларса.
const offsets=[
  14,17,20,23,26,32,37,39,43,47,48,50,54,56,55,54.7,
  54.7,54,53,53.8,51,46,44,40,34,25,18,14,12,
]

export function valleyBank(along:number) {
  const pos=Math.max(1,Math.min(offsets.length-2,(along+150)/10))
  const i=Math.min(offsets.length-3,Math.floor(pos)),t=pos-i
  const a=offsets[i],b=offsets[i+1]
  const da=(b-offsets[i-1])/2,db=(offsets[i+2]-a)/2
  // Кубическая интерполяция сохраняет направление в местах стыка плёсов.
  const line=a+(b-a)*t*t*(3-2*t)+t*(1-t)*(da*(1-t)-db*t)
  const ripple=.58*Math.sin(along*.33)+.35*Math.sin(along*.48+.9)+.22*Math.sin(along*.86)
  return line+ripple*Math.min(1,Math.max(0,(Math.abs(along)-7)/12))
}
