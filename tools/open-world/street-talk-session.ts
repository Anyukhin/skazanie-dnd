import type {ResidentPause} from './resident-patrol'

export class StreetTalkError extends Error {
  code?:string
  constructor(message:string,code?:string){super(message);this.code=code}
}
const moved=()=>new StreetTalkError('Собеседник отошёл. Подойдите к нему ещё раз.','NPC_TOO_FAR')

type Params={
  campaign:string;actor:string;id:string
  waitForWalk:()=>Promise<void>
  nearby?:()=>boolean
  now:()=>number
  expired:()=>void
  request?:typeof fetch
}

export function beginStreetTalk({campaign,actor,id,waitForWalk,nearby,now,expired,request=fetch}:Params){
  const key=crypto.randomUUID()
  const url='/api/campaigns/'+encodeURIComponent(campaign)+'/world-dialogue'
  const send=(action:'begin'|'end')=>request(url,{
    method:'POST',headers:{'Content-Type':'application/json'},keepalive:action==='end',
    body:JSON.stringify({actor_id:actor,resident_id:id,action,idempotency_key:key}),
    signal:AbortSignal.timeout(12000),
  })
  let closed=false,opened=false,deadline=0
  let timer:ReturnType<typeof setTimeout>|undefined
  function release(){
    if(!opened)return
    opened=false
    // При обрыве связи остановку всё равно снимет серверный срок.
    void send('end').catch(()=>{})
  }
  function close(){
    closed=true
    clearTimeout(timer)
    release()
  }
  function renew(pause?:ResidentPause){
    if(closed||!opened||pause?.id!==id||!Number.isSafeInteger(pause.expiresAt)||pause.expiresAt<=deadline)return
    deadline=pause.expiresAt
    clearTimeout(timer)
    timer=setTimeout(()=>{close();expired()},Math.max(0,deadline-now()))
  }
  async function begin(){
    try{await waitForWalk()}catch{throw new StreetTalkError('Не удалось подтвердить подход. Подойдите к собеседнику снова.')}
    if(closed)return
    if(nearby&&!nearby())throw moved()
    let response:Response
    try{response=await send('begin')}
    catch{
      // Ответ мог потеряться уже после успешного начала разговора.
      opened=true;release()
      throw new StreetTalkError('Связь прервалась. Попробуйте заговорить ещё раз.')
    }
    if(!response.ok){
      const data=await response.json().catch(()=>null)
      const code=data?.error?.code??data?.code??data?.error
      if(code==='NPC_BUSY')throw new StreetTalkError('Собеседник занят. Подождите окончания разговора.')
      if(code==='NPC_TOO_FAR')throw moved()
      throw new StreetTalkError('Не удалось начать разговор. Попробуйте снова.')
    }
    opened=true
    if(closed){release();return}
    const pause=await response.json()
    if(closed)return
    renew(pause)
    if(!deadline||deadline<=now()){
      close()
      throw new StreetTalkError('Собеседник уже ушёл. Подойдите к нему ещё раз.')
    }
  }
  return {ready:begin(),renew,close}
}
