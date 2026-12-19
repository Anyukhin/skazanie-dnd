import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Anchor, Coins, Compass, ScrollText, X } from 'lucide-react'
import { jobBearing, jobBoard, jobClerk, jobParty, jobPay, jobRank, jobStages, jobTarget, jobTopics } from '../../src/city-jobs'
import type { CityJob } from '../../src/types'
import type { Interaction } from './interiors-layout'
import { inParty, type partyLink } from './party-link'
import type { Place } from './world'
import './city-jobs.css'

type Link = ReturnType<typeof partyLink>
type Point = Pick<Place,'x'|'z'>
type View = 'board' | 'clerk' | 'site' | 'log'
type Panel = {
  link: Link
  view: View
  initial?: string
  close: () => void
  position: () => Point
  route: (place: Place) => void
}

// Публичные объявления из sk-rules/resolve/city_jobs.rs. В отдельной прогулке
// нет кампании, скрытых координат, доказательств и действий с казной.
const notices: [CityJob['kind'],number,string,number][] = [
  ['bandits',1,'Засада на возчиков',900],
  ['cargo',1,'Пропавший ящик свечей',500],
  ['rescue',1,'Ученик лоцмана не вернулся',700],
  ['samples',1,'Горькая полынь для лекаря',400],
  ['cargo',2,'Куда делась корабельная смола',1300],
  ['samples',3,'Серебристый мох для красильни',1850],
  ['bandits',4,'Грабители соляного обоза',3200],
  ['rescue',5,'Разыскать пропавшего землемера',3850],
  ['cargo',6,'Сундук с печатями таможни',4600],
  ['samples',7,'Найти лечебный корень на пустоши',5600],
  ['bandits',8,'Шайка с чёрными парусами',8200],
  ['rescue',9,'Вывести разведчика из засады',9300],
  ['samples',10,'Редкий лишайник для алхимика',11100],
  ['cargo',11,'Пропавшее жалованье гарнизона',13500],
  ['bandits',12,'Лагерь налётчиков Чёрного Мыса',16800],
]
const preview: CityJob[] = notices.map(([kind,level,title,reward_cp])=>({
  id:'city-'+kind+'-'+level, kind, level, title, reward_cp, stage:'offered', action:null, action_label:'', hint:'',
}))

const objectives = {
  bandits:'Найдите лагерь налётчиков и победите их в бою.',
  rescue:'Отыщите брошенный ранец, пройдите по следам и помогите пропавшему вернуться домой.',
  cargo:'Осмотрите разбитую телегу, пройдите по следам и верните груз с клеймом.',
  samples:'Найдите нужные заросли и соберите зрелый образец для заказчика.',
}
const scenes = { bandits:'common-camp', rescue:'road-02', cargo:'settlement-02', samples:'forest-02' }
const titles = { board:'Доска заказов', clerk:'Расчёт у писаря', site:'Место задания', log:'Заказы отряда' }

function Orders({link,view,initial,position,close,route}:Panel) {
  const projection = useSyncExternalStore(link.subscribe, link.jobs)
  const ready = useSyncExternalStore(link.subscribe, link.ready)
  const jobs = inParty ? projection : preview
  const [picked, pick] = useState(initial)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const level = link.heroLevel()
  const job = jobs.find(j=>j.id===picked) ?? jobs[0]
  const current = useRef<HTMLButtonElement>(null)
  useLayoutEffect(()=>{
    current.current?.scrollIntoView({block:'nearest'})
  },[job?.id])
  const target = job && jobTarget(job)
  const scene = view==='clerk' || job?.stage==='done' ? 'building-02' : job && scenes[job.kind]
  const here = position()
  const local = job?.site && Math.hypot(job.site.x-here.x,job.site.z-here.z)<=2.6
  const canAct = job?.action === 'accept' ? view==='board'
    : job?.action === 'claim' ? view==='clerk'
    : (job?.action==='inspect'||job?.action==='complete') && local && view==='site'
  async function advance() {
    if (!job?.action || !ready || pending || !canAct || !inParty || level<job.level) return
    setPending(true)
    setError('')
    try { await link.advanceJob(job.id,job.action) }
    catch (e) { setError(e instanceof Error ? e.message : 'Не удалось обновить заказ.') }
    finally { setPending(false) }
  }
  return <>
    <div className="jobs-heading">
      <Anchor aria-hidden="true"/>
      <h2 id="jobs-title">{titles[view]}</h2>
      <button type="button" aria-label="Закрыть заказы" onClick={close}><X/></button>
    </div>
    {!inParty && <p className="jobs-preview">Предпросмотр. Взять заказ, передать доказательства и получить оплату можно только в партии.</p>}
    {!job ? <p className="jobs-empty">Вестей из ратуши пока нет.</p> :
      <div className="jobs-ledger">
        <div className="jobs-index" aria-label="Список заказов">
          {jobs.map(order=><button type="button" key={order.id} data-job={order.id}
            ref={job.id===order.id?current:null} aria-pressed={job.id===order.id} disabled={pending} onClick={()=>{pick(order.id);setError('')}}>
            <span>{jobRank(order)}</span>
            <span><small>{jobTopics[order.kind]}</small><b>{order.title}</b><small>{jobStages[order.stage]} · {jobPay(order)}</small></span>
          </button>)}
        </div>
        <section key={job.id} className="jobs-detail" aria-label="Условия заказа">
          <div className="jobs-scene" style={{backgroundImage:`linear-gradient(transparent 15%, #19140f), url(/assets/scenes/${scene}.webp)`}}>
            <h3>{job.title}</h3>
          </div>
          <div className="jobs-body">
            <div className="jobs-pay"><Coins aria-hidden="true"/>{job.stage==='done'?'Выплачено':'Награда'} · {jobPay(job)}</div>
            <p>{objectives[job.kind]}</p>
            <small>Ранг {jobRank(job)} · От {job.level} ур.{inParty && ` · Ваш герой — ${level} ур.`}</small>
            <div role="status">
              <h4>{job.stage==='return' && view==='clerk' ? 'У писаря' : jobStages[job.stage]}</h4>
              {job.hint && <p>{job.hint}</p>}
              {job.proof && <p className="jobs-proof"><ScrollText aria-hidden="true"/>
                Доказательство — {job.proof.name}{job.stage==='done' && ' · сдано'}
              </p>}
            </div>
            {job.kind==='bandits' && job.stage!=='done' && job.stage!=='return' && <p>{jobParty}</p>}
            {job.stage!=='done' && view!=='clerk' && <p>{jobClerk} {job.stage!=='return' && 'Он выдаст награду в обмен на доказательство.'}</p>}
            {local && view==='log' && <p>Закройте журнал и нажмите E у цели.</p>}
            {target && !(job.stage==='return' && view==='clerk') && <div className="jobs-direction">
              <Compass aria-hidden="true"/><div><b>{target.name}</b><br/>{jobBearing(here,target)}</div>
            </div>}
            {inParty && job.stage!=='done' && level<job.level && <p className="jobs-warning">У героя {level} ур. Нужен хотя бы {job.level} ур.</p>}
            <div className="jobs-buttons">
              {inParty && canAct && <button type="button" data-job-action={job.action}
                onClick={()=>void advance()} disabled={level<job.level || pending || !ready}>{pending?'Ждём ответа…':!ready?'Подтверждаем подход…':job.action_label}</button>}
              {inParty && target && !local && !(job.stage==='return' && view==='clerk') &&
                <button type="button" disabled={pending} onClick={()=>route({ ...target, id:'job-'+job.id, radius:2, summary:job.hint })}>
                  Отметить путь · F
                </button>}
            </div>
            {error && <p role="alert" className="jobs-warning">{error}</p>}
          </div>
        </section>
      </div>}
  </>
}

export function cityJobPanel(link:Link,position:()=>Point,select:(target:Place)=>void,closeRead:()=>void){
  const dialog=document.createElement('dialog')
  dialog.className='city-jobs'
  dialog.setAttribute('aria-labelledby','jobs-title')
  document.body.append(dialog)
  let root:Root|undefined
  let site:Interaction|undefined, siteId:string|undefined
  const board=document.createElement('button')
  board.type='button'
  board.id='orders'
  board.textContent='Городские заказы'
  board.onclick=()=>show('board')
  function dismiss(){
    if(dialog.open)dialog.close()
    root?.unmount()
    root=undefined
  }
  let exit=dismiss
  dialog.oncancel=e=>{e.preventDefault();exit()}
  function show(view:View,id?:string){
    if(dialog.open||link.locked())return
    const jobs=link.jobs()
    const initial=id ?? jobs.find(j=>view==='board' ? j.stage==='offered' : j.stage==='return')?.id
      ?? jobs.find(j=>j.stage==='active'||j.stage==='investigating')?.id
    exit=view==='site' ? closeRead : dismiss
    root=createRoot(dialog)
    root.render(<Orders link={link} view={view} position={position} initial={initial}
      close={exit} route={target=>{dismiss();select(target)}}/>)
    dialog.showModal()
  }
  return {
    open:()=>dialog.open,
    close(){dismiss();board.remove()},
    openClerk:()=>show('clerk'),
    showLog:()=>show('log'),
    offerBoard(thing:Interaction,x:number,z:number){
      if(thing.name==='Доска объявлений' && Math.hypot(x-jobBoard.x,z-jobBoard.z)<=2.6)
        document.getElementById('more')!.after(board)
    },
    nearby(x:number,z:number){
      const job=link.jobs().find(j=>j.site && Math.hypot(j.site.x-x,j.site.z-z)<=2.6)
      if(!job?.site)return
      if(siteId!==job.id||site?.name!==job.site.name||site.action!==job.action_label){
        site={name:job.site.name,action:job.action_label,text:job.hint}
        siteId=job.id
      }
      return site
    },
    openSite(thing:Interaction){
      if(thing!==site)return false
      show('site',siteId)
      return true
    },
  }
}
