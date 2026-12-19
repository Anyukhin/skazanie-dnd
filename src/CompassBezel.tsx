import { memo, useId } from 'react'

export const CompassBezel = memo(function Bezel() {
  const id = useId()
  return <svg className="compass-bezel" viewBox="0 0 200 200" aria-hidden="true">
    <defs>
      <linearGradient id={id + "-brass"} x2=".28" y2="1">
        {['#fff2bb','#bc8039','#664120','#f7d58c','#8a511d','#e1b976'].map((color,i)=><stop key={color} offset={i/5} stopColor={color}/>)}
      </linearGradient>
      <radialGradient id={id + "-shadow"}><stop offset=".62" stopColor="#110d08" stopOpacity="0"/><stop offset="1" stopColor="#110d08" stopOpacity=".93"/></radialGradient>
    </defs>
    <circle cx="100" cy="100" r="87" fill={`url(#${id}-shadow)`}/>
    <g fill="none" stroke={`url(#${id}-brass)`}>
      <circle cx="100" cy="100" r="91" strokeWidth="13"/>
      <circle cx="100" cy="100" r="91" stroke="#25170f" strokeWidth="8"/>
      <circle cx="100" cy="100" r="96.5" stroke="#4d2e16" strokeWidth=".7"/>
      <circle cx="100" cy="100" r="84" stroke="#130d09" strokeWidth="1.8"/>
    </g>
    {Array.from({length:96},(_,i)=><path key={i} transform={`rotate(${i*3.75} 100 100)`} d={i%4?'M100 6v3':'M100 5v7'} stroke={i%4?'#b98a4f':'#ffdf95'} strokeWidth={i%4 ? .8 : 1.55}/>)}
    {['С','В','Ю','З'].map((d,i)=><g key={d} transform={`rotate(${90*i} 100 100)`}>
      <path d="M78 11Q92 10 100 -1Q108 10 122 11Q112 11 100 23Q88 11 78 11Z" fill="#301c0e" stroke={`url(#${id}-brass)`} strokeWidth="1.7"/>
      <text x="100" y="11.5" textAnchor="middle" dominantBaseline="central" transform={`rotate(${-90*i} 100 11.5)`} fill="#fff1ba" fontSize="13">{d}</text>
      <g transform="rotate(45 100 100)" fill={`url(#${id}-brass)`} stroke="#452711" strokeWidth=".85">
        <path d="M76 11Q87 12 100 0Q113 12 124 11Q111 10 100 20Q89 10 76 11Z"/>
        <path d="M100 4l4 5-4 7-4-7Z" fill="#713617"/>
        <path d="M87 10Q90 2 95 8Q90 7 87 10M113 10Q110 2 105 8Q110 7 113 10"/>
      </g>
    </g>)}
  </svg>
})

export function RestButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className="compass-rest" onClick={onClick}>
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#ee9037" d="M12 1C14 6 6 7 8 12Q6 11 6 8C1 20 22 20 18 7L16 10Q17 5 12 1"/>
      <path fill="#fff1a1" d="M12 8C12 11 8 13 11 16C14 17 16 14 12 8"/>
      <path d="M4 17L20 22M20 17L4 22" stroke="currentColor" strokeLinecap="round"/>
    </svg>Привал
  </button>
}
