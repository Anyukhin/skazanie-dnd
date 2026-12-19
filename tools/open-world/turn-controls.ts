import type {partyLink} from './party-link'

export function turnControls(link:ReturnType<typeof partyLink>,stop:()=>void,notice:(s:string)=>void){
  let busy=false,blocked=true
  let fallback:ReturnType<typeof mount>|undefined
  async function send(action:'start'|'end'|'stop'){
    const turns=link.turns()
    if(busy||blocked||!link.session()||link.locked()||link.overlay()||link.combat())return
    if(action==='start'?!!turns:!turns||action==='end'&&turns.actor_id!==link.session()?.actor)return
    busy=true
    stop()
    try{await link.turnAction(action)}
    catch(e){notice(e instanceof Error?e.message:'Не удалось переключить режим.')}
    finally{busy=false}
  }
  const toggle=()=>void send(link.turns()?'stop':'start')
  // Отдельная панель нужна только клиенту партии без основной ленты.
  function mount(){
    const pane=document.createElement('div')
    pane.id='world-turns'
    pane.style.cssText='position:fixed;top:82px;right:2.6%;z-index:6;max-width:90vw;background:#18120ef2;color:#ffe8b7;padding:5px;border:1px solid #977546'
    const cost=document.createElement('span')
    const end=document.createElement('button'),switcher=document.createElement('button')
    end.textContent='Завершить ход'
    for(const button of [end,switcher])button.style.cssText='padding:7px;margin-left:6px;font-size:15px'
    pane.append(cost,end,switcher)
    document.body.append(pane)
    switcher.onclick=toggle
    end.onclick=()=>void send('end')
    return {pane,cost,end,switcher}
  }
  return {toggle,send,update(hidden:boolean){
    blocked=hidden||!link.session()
    const t=link.turns(),mine=t?.actor_id===link.session()?.actor
    document.body.classList.toggle('measured-walk',!!t)
    if(blocked||link.ribbon()){
      fallback?.pane.remove()
      fallback=undefined
      return
    }
    const {cost,end,switcher}=fallback??=mount()
    const text=t?'Раунд '+t.round+' · '+(mine?'Ваш ход · '+link.remaining().toFixed(2).replace('.',',')+' м':'Ход союзника'):''
    if(cost.textContent!==text)cost.textContent=text
    const title=t?'Свободный режим · B':'По ходам · B'
    if(switcher.textContent!==title)switcher.textContent=title
    switcher.disabled=busy||!link.ready()
    end.hidden=!t
    end.disabled=busy||!mine||!link.ready()
  }}
}
