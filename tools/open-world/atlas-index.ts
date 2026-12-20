import {mapBearing, mapMatch} from '../../src/map-search'
import {worldDelta} from './navigation'
import type {Place} from './world'
import './atlas-index.css'

export function createAtlasIndex(select:(place:Place)=>void, close:()=>void, openCity:(id:string)=>void) {
  const panel=document.createElement('details')
  panel.className='atlas-index'
  panel.hidden=true
  panel.open=matchMedia('(min-width: 900px) and (min-height: 580px)').matches
  panel.innerHTML=`<summary>Известные места</summary>
    <input type="search" aria-label="Поиск по карте" placeholder="Поиск по карте">
    <output></output><div></div><p></p>`
  document.body.append(panel)
  const input=panel.querySelector('input')!
  const list=panel.querySelector('div')!
  const status=panel.querySelector('output')!
  const note=panel.querySelector('p')!
  const city=document.createElement('button')
  city.hidden=true
  city.className='atlas-city-plan'
  city.textContent='Открыть план города'
  city.onclick=()=>{if(goal&&available.includes(goal)&&!city.hidden)openCity(goal.id)}
  panel.append(city)
  let prevX=NaN, prevZ=NaN, count=-1, goal:Place|undefined
  let available:Place[]=[]
  function render(){
    const matches=available.filter(p=>mapMatch(input.value,p.name))
    status.textContent=matches.length ? `Найдено ${matches.length} из ${available.length} · по прямой` : 'Мест не найдено. Измените запрос.'
    list.replaceChildren(...matches.map(p=>{
      const button=document.createElement('button')
      const detail=document.createElement('span')
      const [dx,dz]=worldDelta(prevX,prevZ,p.x,p.z)
      const distance=Math.hypot(dx,dz)
      detail.textContent=distance<4?'На месте':mapBearing(dx,dz)+' · '+Math.round(distance)+' м'
      button.textContent=p.name
      button.append(detail)
      button.setAttribute('aria-pressed',String(goal===p))
      button.onclick=()=>{
        select(p)
        goal=p
        highlight()
      }
      return button
    }))
    function highlight(){
      matches.forEach((p,i)=>list.children[i].setAttribute('aria-pressed',String(goal===p)))
      note.textContent=goal && available.includes(goal)?goal.summary:''
    }
    highlight()
  }
  input.oninput=render
  input.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Escape'){
      e.preventDefault()
      if(input.value){input.value='';render()}else close()
    }else if(e.key==='Enter'){
      const first=list.querySelector('button')
      first?.click()
      first?.focus()
    }
  }
  function hide(){
    panel.hidden=true
    city.hidden=true
    input.value=''
    available=[]
    count=-1
    goal=undefined
    list.replaceChildren()
    status.textContent=note.textContent=''
  }
  return {hide,update(allowed:boolean, places:Place[], known:Set<string>, selected:Place, x:number,z:number,hasPlan:boolean){
    if(!allowed){if(!panel.hidden)hide();return}
    city.hidden=!hasPlan||!known.has(selected.id)
    if(count===known.size && goal===selected && x===prevX && z===prevZ)return
    prevX=x;prevZ=z;count=known.size;goal=selected
    available=places.filter(p=>known.has(p.id))
    panel.hidden=false
    render()
  }}
}
