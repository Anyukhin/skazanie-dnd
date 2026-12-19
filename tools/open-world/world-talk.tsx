import {useSyncExternalStore,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {DialogueInput} from '../../src/DialogueInput'
import {DialogueHistory} from '../../src/DialogueHistory'
import {DialogueAdvice} from '../../src/DialogueAdvice'
import {streetAnswers} from '../../src/dialogue-advice'
import {CinematicDialogue} from '../../src/CinematicDialogue'
import {inferTone} from '../../src/dialogue-emotion'
import {isMittlaydWatch} from './mittlayd-watch'
import {residentActor} from './resident-actor'
import {places,type Place} from './world'
import {ferryGoal,haulGoal,localDestination} from './city-guide'
import {harborQuestion,harborAnswer} from './harbor-life'
import {breadHint,breadOrder,startMilling} from './mittlayd-mill'
import {residentErrands} from './resident-errands'
import {VoiceButtons} from '../../src/VoiceButtons'
import {useVoicePlayback} from '../../src/useVoicePlayback'
import {chosenVoice,observeVoices,type LocalVoice} from '../../src/local-voices'
import type {partyLink} from './party-link'
import type {ResidentPause} from './resident-patrol'
import {StreetTalkError} from './street-talk-session'
import type {Interaction} from './interiors-layout'
import {ResidentSpells} from '../../src/ResidentMagic'
import {MindsSpellFields} from './MindsSpellFields'
import './world-talk.css'

type Link=ReturnType<typeof partyLink>
type Entry={line:string;reply:string;stance?:string}
type Person=Interaction & {speaker:NonNullable<Interaction['speaker']>}
const memory=new Map<string,Entry[]>()
const asksAboutReputation=(line:string)=>/слух[иаоу]?|молв[аеуы]|репутац|что (?:здесь |в городе )?(?:обо мне|о нас|про меня|про нас) (?:говорят|слышно|думают|знают)|что (?:говорят|слышно|думают|знают) (?:обо мне|о нас|про меня|про нас)/iu.test(line)

function localAnswer(person:Person,line:string):Entry
function localAnswer(person:Person,line:string,specialOnly:true):Entry|undefined
function localAnswer(person:Person,line:string,specialOnly=false):Entry|undefined{
  const {speaker}=person
  const tone=inferTone('',line)
  if(tone==='angry'||/^(?:(?:да|ах|ну)\s+)?(?:(?:ты|вы)\s+)?(?:хам|обманщи|дурак|мерзав|негодя|болван|лж[её]шь|идиот|заткни)/iu.test(line)){
    return {line,reply:person.shop?'Да как вы смеете! В моей лавке так не разговаривают.':'Попридержи язык! Ещё одно такое слово, и разговор окончен.',stance:'hostile'}
  }
  if(tone==='warm'||/^(?:очень |большое )?(?:спасибо|благодарю|извини|простите)/iu.test(line)){
    return {line,reply:person.shop?'Всегда рад помочь. Заходите ещё, даже если просто поболтать.':'Спасибо за добрые слова. Пусть и вам в дороге встретятся хорошие люди.',stance:'friendly'}
  }
  const reply=harborAnswer(speaker.id,line)
  if(reply)return {line,reply}
  const target=localDestination(line,speaker.location)
  if(target)return {line,reply:target.summary}
  if(!specialOnly&&/кто вы|зовут|чем занят|представ/iu.test(line))return {line,reply:person.name+'. '+(speaker.outside?'Если что, ищите меня здесь, у входа.':'Вы сейчас здесь — '+speaker.building+'.')}
  if(/дорог|путь|пройти|сориентир|куда идти|где я/iu.test(line)){
    if(speaker.location==='astohan-stormberg')return {line,reply:'Встаньте лицом к часам ратуши. Направо — к рыбным рядам и на пристань. Налево — к хлебному ряду. Дорога на юг выведет к озеру.'}
    const place=places.find(p=>p.id===speaker.location)
    return {line,reply:(place?.name??speaker.building)+'. На тракт лучше выйти засветло. За развилкой я уже не подскажу.'}
  }
  if(specialOnly)return
  return {line,reply:person.shop?'На этот счёт не скажу. А вот за свой товар отвечаю.':'Не знаю, что вам ответить. Не хочу вводить вас в заблуждение.'}
}

function WorldTalk({person,link,close,point,openClerk,renew}:{renew?:(pause?:ResidentPause)=>void;openClerk?:()=>void;person:Person;link:Link;close:()=>void;point:(place:Place)=>void}){
  const guest=person.speaker
  const guard=/^astohan-stormberg-citadel-resident-[01]$/.test(guest.id)
  const magic=useSyncExternalStore(link.subscribe,link.magic)
  const admitted=useSyncExternalStore(link.subscribe,link.admitted)
  const errands=useSyncExternalStore(link.subscribe,link.errands)
  const offers=residentErrands(errands,guest.id)
  const bread=errands[breadOrder]
  const showBread=bread&&!bread.done&&['astohan-mittlayd-shop-1-resident-0','astohan-mittlayd-tavern-0-resident-0'].includes(guest.id)
  const [discussed,setDiscussed]=useState(false)
  const voicePlayer=useVoicePlayback()
  const [voices,setVoices]=useState<LocalVoice[]>([])
  const hero=link.session()
  useEffect(()=>hero?observeVoices(setVoices):undefined,[hero?.actor])
  const key=JSON.stringify([hero?.campaign,hero?.actor,guest.id])
  const [lines,setLines]=useState<Entry[]>(()=>memory.get(key)??[])
  const [draft,setDraft]=useState('')
  const [waiting,setWaiting]=useState('')
  const [error,setError]=useState('')
  const [connected,setConnected]=useState<boolean|undefined>(hero?undefined:false)
  const [greeting,setGreeting]=useState('')
  const [ready,setReady]=useState(link.ready)
  const tray=useRef<HTMLDivElement>(null)
  const lock=useRef(false)
  const pending=useRef<AbortController|null>(null)
  const retry=useRef<{line:string,id:string}|null>(null)
  const endpoint=hero?'/api/campaigns/'+encodeURIComponent(hero.campaign)+'/world-dialogue':''
  const watch=guest.location==='astohan-mittlayd'&&isMittlaydWatch(guest.role)
  const rumors=hero&&(guest.location==='astohan-stormberg'||watch)
    ?endpoint+'?'+new URLSearchParams({actor_id:hero.actor,resident_id:guest.id}):''
  useLayoutEffect(()=>{if(person.shop)tray.current?.append(link.stock)},[person.shop,link])
  useEffect(()=>{
    if(ready)return
    const id=setInterval(()=>{if(link.ready())setReady(true)},80)
    return ()=>clearInterval(id)
  },[ready,link])
  useEffect(()=>{
    if(!ready)return
    const controller=new AbortController()
    if(endpoint)void fetch(rumors||endpoint,{signal:controller.signal,cache:'no-store'}).then(async r=>{
      if(!r.ok)throw Error()
      const data=await r.json()
      if(controller.signal.aborted)return
      if(data.reacts&&typeof data.reply==='string')setGreeting(data.reply)
      setConnected(data.available===true)
    }).catch(()=>{if(!controller.signal.aborted)setConnected(false)})
    return ()=>{controller.abort();pending.current?.abort()}
  },[endpoint,rumors,ready])
  const latest=lines.at(-1)
  const opening=!discussed&&!!(offers.length||rumors)
  const introduction=[greeting,...offers.map(([,step])=>step.line)].filter(Boolean).join(' ')||person.text
  const reply=opening?introduction:latest?.reply??person.text
  const playerLine=opening?undefined:latest?.line
  const stance=opening?undefined:latest?.stance
  const tone=inferTone(reply,playerLine,stance)
  async function ask(raw:string){
    const line=raw.trim()
    if(!line||lock.current||!ready||connected===undefined)return
    lock.current=true
    setWaiting(line);setError('');setDraft('')
    const controller=new AbortController()
    pending.current=controller
    const timer=setTimeout(()=>controller.abort(),45000)
    try{
      let answer:Entry
      const local=!connected&&localAnswer(person,line,true)
      if(rumors&&asksAboutReputation(line)){
        const response=await fetch(rumors,{signal:controller.signal,cache:'no-store'})
        if(!response.ok)throw Error()
        const data=await response.json()
        if(typeof data.reply!=='string'||!data.reply.trim())throw Error()
        answer={line,reply:data.reply}
      }else if(local)answer=local
      else if(hero){
        const id=retry.current?.line===line?retry.current.id:crypto.randomUUID()
        retry.current={line,id}
        const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({actor_id:hero.actor,resident_id:guest.id,message:line,idempotency_key:id,offline_fallback:true}),signal:controller.signal})
        const data=await response.json()
        if(!response.ok){
          if(data.code==='NPC_TOO_FAR')throw new StreetTalkError('Собеседник отошёл. Подойдите к нему ещё раз.')
          if(data.code==='NPC_BUSY')throw new StreetTalkError('Собеседник занят. Подождите окончания разговора.')
          if(response.status===429)throw new StreetTalkError('Подождите немного и повторите вопрос.')
          throw Error()
        }
        if(data.status==='unavailable'){
          setConnected(false);answer=localAnswer(person,line)
        }else if(data.status==='ok'&&typeof data.reply==='string'&&data.reply.trim()){
          answer={line,reply:data.reply.trim()}
          renew?.(data.pause)
          link.dialogueRecorded()
        }else throw Error()
      }else answer=localAnswer(person,line)
      const place=localDestination(line,guest.location)
      if(place&&(place===ferryGoal||place===haulGoal||guest.location==='astohan-willow-ford'||answer.reply===place.summary))point(place)
      retry.current=null
      setDiscussed(true)
      const next=[...lines,answer].slice(-50)
      memory.set(key,next);setLines(next)
    }catch(error){
      setError(error instanceof StreetTalkError?error.message:'Не удалось получить ответ. Повторите вопрос.')
      setDraft(line)
    }finally{
      clearTimeout(timer);lock.current=false;setWaiting('')
    }
  }
  async function advance(errandId:string,id:string,label:string){
    if(lock.current||!ready)return
    lock.current=true;setWaiting(label);setError('')
    try{
      const answer=await link.advance(errandId,guest.id,id)
      if(errandId==='last-milling'&&(id==='cargo'||id==='willow'))point(haulGoal)
      if((errandId==='last-milling'&&id==='mill')||(errandId===breadOrder&&id==='grind')){
        startMilling()
      }
      const next=[...lines,{line:label,reply:answer}].slice(-50)
      setDiscussed(true);memory.set(key,next);setLines(next)
    }catch(e){setError(e instanceof Error?e.message:'Сверьтесь с задачами отряда.')}
    finally{lock.current=false;setWaiting('')}
  }
  const [confirmTheft,setConfirmTheft]=useState(false)
  async function pickPocket(){
    if(lock.current||!ready||!hero)return
    lock.current=true;setWaiting('Обчистить карман');setError('')
    try{await link.residentPocket(guest.id);close()}
    catch(e){setError(e instanceof Error?e.message:'Не удалось подобраться к карману.')}
    finally{lock.current=false;setWaiting('');setConfirmTheft(false)}
  }
  const entryLines={
    map:'Показать карту с печатью Ареса',
    duty:'Предложить помощь портовой страже',
    leave:'Вернуться во двор',
  }
  async function enter(reason:keyof typeof entryLines){
    if(lock.current||!ready||!guard)return
    lock.current=true;setWaiting(entryLines[reason]);setError('')
    try{
      await link.entry(guest.id,reason)
      if(reason==='leave'){close();return}
      const reply=reason==='map'?'Печать настоящая. Проходите, капитан ждёт у карты.':'Нам как раз нужны люди для ночной вахты. Проходите к капитану Альрику, он за столом слева.'
      const next=[...lines,{line:entryLines[reason],reply}].slice(-50)
      setDiscussed(true);memory.set(key,next);setLines(next)
    }catch(e){setError(e instanceof Error?e.message:'Караул не подтвердил допуск.')}
    finally{lock.current=false;setWaiting('')}
  }
  const questions=[streetAnswers[0].label,harborQuestion(guest.id)??(guest.location==='astohan-stormberg'?(guest.building.includes('Ратуша')?'Как пройти в крепость?':'Как пройти к пристани?'):guest.location==='astohan-mittlayd'?(guest.building.includes('Мельница')?'Как найти Фему?':'Как пройти к мельнице?'):'Подскажете дорогу?'), streetAnswers[1].label]
  if(rumors)questions.push('Что обо мне говорят?')
  if(guest.location==='astohan-mittlayd')questions.push('Как пройти к переправе?', 'Где грузовая пристань?')
  if(guest.location==='astohan-willow-ford')questions.splice(1,1,'Где Рената?', 'Где весы?', 'Как пройти к лодке?')
  const busy=!!waiting||connected===undefined||!ready
  return <div data-world-tone={tone}>
    <CinematicDialogue actor={residentActor(guest.id,person.name,guest.outfit??guest.role)}
      heading={person.shop?'Разговор с торговцем':'Разговор'}
      name={person.name} role={guest.role} location={guest.outside?places.find(p=>p.id===guest.location)?.name??guest.building:guest.building}
      reply={reply} playerLine={playerLine} stance={stance} onClose={close}
      controls={hero?<VoiceButtons player={voicePlayer} id={key+lines.length+reply} text={reply} voice={chosenVoice(voices,'narrator')}/>:undefined}
      history={<DialogueHistory npcName={person.name} waiting={waiting}
        exchanges={[{id:'greeting',answer:greeting||person.text},
          ...lines.map(({line,reply},i)=>({id:String(i),speaker:'Вы',question:line,answer:reply}))]}
        playback={hero?(id,text)=><VoiceButtons player={voicePlayer} id={id} text={text} voice={chosenVoice(voices,'narrator')}/>:undefined}/>}
      actions={<div className="world-choices">
        {hero&&(confirmTheft?<section className="world-errand" aria-label="Карманная кража">
          <small>Нужно подойти на 5 футов. Ловкость рук против внимания жителя и очевидцев. Если заметят, вас объявят в розыск.</small>
          <button type="button" className="world-choice" disabled={busy} onClick={()=>void pickPocket()}>Попытаться украсть</button>
          <button type="button" className="world-choice" disabled={busy} onClick={()=>setConfirmTheft(false)}>Отказаться</button>
        </section>:<button type="button" className="world-choice" disabled={busy} onClick={()=>setConfirmTheft(true)}>
          <span>◆</span>Обчистить карман
        </button>)}
        {hero&&magic&&<MindsSpellFields link={link} resident={guest.id} spells={magic.minds} disabled={busy} />}
        {hero&&magic&&<ResidentSpells world magic={magic} name={person.name} targetId={guest.id}
          disabled={busy} cast={choice=>link.residentCast(guest.id,choice)}/>}
        {guest.id==='astohan-stormberg-palace-0-resident-1' && openClerk &&
          <button type="button" className="world-choice" disabled={!!waiting||!ready} onClick={openClerk}>
            <span>◆</span>Заказы города и выплата наград
          </button>}
        {guard&&!admitted&&<section className="world-entry" aria-label="Вход в штаб">
          <small>Караул · Вход в штаб</small>
          {(['map','duty','leave'] as const).map(reason=><button type="button" className="world-choice" key={reason}
            data-reason={reason} disabled={busy} onClick={()=>void enter(reason)}><span>◆</span>{entryLines[reason]}</button>)}
        </section>}
        {guard&&admitted&&<small>Проход в штаб разрешён</small>}
        {offers.map(([id,step])=><section key={id} className="world-errand" aria-label={step.title}>
          <small>{step.title}</small>
          {step.choices.map(c=><button type="button" className="world-choice" data-errand={id} data-choice={c.id}
            key={c.id} disabled={busy} onClick={()=>void advance(id,c.id,c.label)}><span>◆</span>{c.label}</button>)}
        </section>)}
        {showBread&&<small>{breadHint(bread)}</small>}
        {hero&&!busy&&<DialogueAdvice key={key} campaign={hero.campaign} actor={hero.actor} npc={guest.id} players={link.heroes()} world/>}
        {questions.map((q,i)=><button type="button" className="world-choice" key={q} data-dialogue-option={streetAnswers.find(o=>o.label===q)?.id} disabled={busy} onClick={()=>void ask(q)}><span>{i+1}</span>{q}</button>)}
        <div ref={tray} hidden={!person.shop||!!waiting}/>
      </div>}
      input={<div className="world-say">
        <DialogueInput value={draft} onChange={setDraft} onSubmit={()=>void ask(draft)}
          label="Своя реплика" inputClassName="world-line-input" maxLength={500} disabled={busy}
          placeholder={'Своя реплика или цифра 1–'+questions.length+'…'} choiceCount={questions.length}
          onChoice={index=>void ask(questions[index])} />
        <p role="status">{error||(waiting?'Ждём ответ…':connected===false?'Без ИИ · ответы по темам':!ready?'Подтверждаем подход…':'')}</p>
      </div>}/>
  </div>
}

export function openConversation(person:Interaction,link:Link,close:()=>void,point:(place:Place)=>void,openClerk?:()=>void,renew?:(pause?:ResidentPause)=>void){
  const host=document.createElement('div')
  host.id='world-conversation'
  document.body.append(host)
  const root=createRoot(host)
  root.render(<WorldTalk person={person as Person} link={link} close={close} point={point} openClerk={openClerk} renew={renew}/>)
  return ()=>{root.unmount();host.remove()}
}
