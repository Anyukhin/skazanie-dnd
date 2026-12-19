import {useEffect, useState} from 'react'
import type {ResidentMagic} from '../../src/resident-magic'
import type {partyLink} from './party-link'

type Result = {
  mask?:string; inspection?:{success:boolean;roll:number;dc:number}
  thought?:string; focused?:boolean; resisted?:number; probe?:number
  plaque?:boolean; spoken?:string; word?:string
}
type Props = {link:ReturnType<typeof partyLink>;resident:string;spells:ResidentMagic['minds'];disabled:boolean}

export function MindsSpellFields({link,resident,spells,disabled}:Props) {
  const hero=link.session()
  const [result,setResult]=useState<Result>({})
  const [selected,select]=useState('')
  const [face,setFace]=useState('guard')
  const [text,setText]=useState('')
  const [word,setWord]=useState('bell')
  const [repeat,setRepeat]=useState(false)
  const [waiting,setWaiting]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const url=hero?'/api/campaigns/'+encodeURIComponent(hero.campaign)+'/world-dialogue?'+new URLSearchParams({actor_id:hero.actor,resident_id:resident}):''
  async function read(signal?:AbortSignal) {
    if(!url)return
    const response=await fetch(url,{cache:'no-store',signal})
    if(!response.ok&&response.status!==400)throw Error('Разговор прерван. Подойдите к собеседнику снова.')
    const data=response.ok?await response.json():{}
    if(!signal?.aborted)setResult(data.mind_magic??{})
  }
  useEffect(()=>{
    const controller=new AbortController()
    void read(controller.signal).catch(()=>{if(!controller.signal.aborted)setResult({})})
    return ()=>controller.abort()
  },[url])
  if(!hero||(!spells.length&&!Object.keys(result).length))return null
  const spell=spells.find(s=>s.id===selected)
  const mouth=selected==='magic-mouth'
  const option=mouth?[repeat?'repeat':'once',word,text.trim()].join('|'):selected==='disguise-self'?face:'surface'
  const invalid=mouth&&(!text.trim()||text.trim().split(/\s+/).length>25||option.length>120||result.plaque)
  const busy=waiting||disabled
  async function act(choice?:string) {
    if(busy)return
    setWaiting(true);setError('');setNotice('')
    try{
      if(choice)await link.residentEffect(resident,choice)
      else if(spell)await link.residentCast(resident,{spellId:spell.id,slotLevel:spell.levels[0],spellOption:option})
      await read()
      setNotice(choice==='end'?'Вы отпустили чужие мысли.':choice==='dismiss'?'Иллюзия растаяла.':!choice&&mouth?'Надпись впиталась в дерево. Табличка ждёт пароля.':'')
      select('')
    }catch(e){setError(e instanceof Error?e.message:'Не удалось применить чары.')}
    finally{setWaiting(false)}
  }
  const action=(id:string,label:string)=><button type="button" className="world-choice" disabled={busy} onClick={()=>void act(id)}>{label}</button>
  return <details className="world-errand mind-spells">
    <summary>Иллюзии и мысли</summary>
    <div aria-live="polite">
      {result.mask&&<><p>Ваш облик · {result.mask}</p>{result.inspection
        ?<p>Анализ {result.inspection.roll} против Сл {result.inspection.dc}. {result.inspection.success?'«Погоди. Да сквозь тебя пряжку видно!» Обман раскрыт.':'Собеседник не замечает подвоха.'}</p>
        :action('inspect','Дать собеседнику присмотреться')}{action('dismiss','Снять маскировку')}</>}
      {result.thought&&<p><em>{result.probe?'Глубинная мысль':'На уме'} · «{result.thought}»</em></p>}
      {result.resisted&&<p>Мудрость {result.resisted}. Собеседник почувствовал вторжение и закрыл разум.</p>}
      {result.probe&&<p>Мудрость {result.probe}. Собеседник почувствовал вторжение.</p>}
      {result.focused===true&&!result.probe&&action('probe','Углубиться · собеседник узнает об этом')}
      {result.focused===false&&action('focus','Перенести внимание на собеседника')}
      {result.focused!==undefined&&action('end','Прекратить чтение мыслей')}
      {result.spoken&&<p>С таблички донёсся голос · «{result.spoken}»</p>}
      {result.plaque&&<>{action('bell','Произнести «Два удара»')}{action('watch','Произнести «Смена караула»')}</>}
      {notice&&<p>{notice}</p>}
      {error&&<p role="alert">{error}</p>}
    </div>
    {spells.map(s=><button type="button" className="world-choice" key={s.id} disabled={busy} aria-expanded={selected===s.id}
      onClick={()=>{select(s.id===selected?'':s.id);setError('');setNotice('')}}>{s.name}</button>)}
    {spell&&<div>
      {selected==='disguise-self'?<label>Вид на час · голос и права прежние
        <select value={face} onChange={e=>setFace(e.target.value)}>
          <option value="guard">Караульный в синей накидке</option><option value="weigher">Седой весовщик</option><option value="porter">Посыльный под капюшоном</option>
        </select></label>:mouth?<><p>Табличка у поста или прилавка · 1 минута, соты и нефритовая пыль за 10 зм. Только два звуковых условия.</p>
        <label>Пароль<select value={word} onChange={e=>setWord(e.target.value)}><option value="bell">Два удара</option><option value="watch">Смена караула</option></select></label>
        <label>Сообщение до 25 слов<input value={text} maxLength={107} onChange={e=>setText(e.target.value)} /></label>
        <label><input type="checkbox" checked={repeat} onChange={e=>setRepeat(e.target.checked)} /> Повторять при каждом пароле</label>
      </>:<p>Мысли этого жителя · концентрация до минуты. Поверхностное чтение незаметно. Более глубокое требует спасброска Мудрости.</p>}
      {mouth&&invalid&&text.trim()&&<p role="alert">{result.plaque?'На этой табличке уже есть надпись.':'Сократите сообщение до 25 слов.'}</p>}
      {spell.supportNote&&<details><summary>Пределы заклинания</summary><p>{spell.supportNote}</p></details>}
      {spell.reason?<p>{spell.reason}</p>:<button type="button" className="world-choice" disabled={busy||!!invalid} onClick={()=>void act()}>Сотворить · ячейка {spell.levels[0]} круга</button>}
    </div>}
  </details>
}
