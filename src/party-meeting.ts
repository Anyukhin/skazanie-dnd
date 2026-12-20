import type { GameState, Player } from './types'

// Подмена отсутствующей позиции центром города для движения к спутнику недопустима.
export function visibleCompanions(state:GameState, self:string, party:Player[]) {
  const positions = state.mechanics?.positions
  const here = positions?.[self]?.world
  const members = new Set(party.map(p=>p.id))
  return state.players.filter(p=>{
    const at = positions?.[p.id]?.world
    return p.id!==self && members.has(p.id) && (!state.partyMemberIds || state.partyMemberIds.includes(p.id)) &&
      !!here?.location_id && !!at && [here.x,here.z,at.x,at.z].every(Number.isFinite) &&
      here.location_id===state.scene.location_id && at.location_id===here.location_id &&
      (at.floor??0)===(here.floor??0) && !state.awaiting_departure?.includes(p.id)
  })
}

export const meetingPlaces: Record<string, Record<string, string>> = {
  'astohan-stormberg': {
    'astohan-stormberg-palace-0': 'Ратуша Штормберга',
    'astohan-stormberg-court-1': 'Городской суд',
    'astohan-stormberg-tavern-3': 'Таверна «Медный якорь»',
    'astohan-stormberg-temple-4': 'Храм моряков',
  },
  'astohan-mittlayd': {
    'astohan-mittlayd-tavern-0': 'Жернова и весла',
    'astohan-mittlayd-shop-1': 'Мельница перевозчиков',
    'astohan-mittlayd-forge-2': 'Кузница у переправы',
    'astohan-mittlayd-hall-3': 'Гильдия лодочников',
  },
}
export const answers = {coming:'Приду', later:'Не сейчас', decline:'Не смогу'}
type Answer = keyof typeof answers
export type Invitation = {
  id:string
  actor_id:string
  building_id:string
  answers:Record<string,Answer>
  expires_in_ms:number
}
export type CityAction =
  | {action:'city'}
  | {action:'invite', building_id:string}
  | {action:'reply', id:string, answer:Answer}
  | {action:'cancel', id:string}

export function meetingSnapshot(list:Invitation[], location:string, now:number) {
  const places = meetingPlaces[location] ?? {}
  return list.filter(i=>Object.hasOwn(places,i.building_id) && i.expires_in_ms>0)
    .map(i=>({...i, expires:now+i.expires_in_ms}))
}

export async function citySignal(campaign:string, actor_id:string, action:CityAction, signal:AbortSignal) {
  const response = await fetch(`/api/campaigns/${encodeURIComponent(campaign)}/presence/coordination`,{
    method:'PUT', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({actor_id,...action,request_id:action.action==='city'?undefined:crypto.randomUUID()}),
    signal:AbortSignal.any([signal,AbortSignal.timeout(6000)]),
  })
  if (!response.ok) throw new Error('Сбор недоступен')
  const result: {invitations:Invitation[]} = await response.json()
  return result.invitations
}
