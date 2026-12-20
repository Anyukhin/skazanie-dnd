import type { CityJob } from './types'

export const jobStages = {
  offered: 'Свободен', active: 'В работе', investigating: 'На месте', return: 'К писарю', done: 'Оплачен',
}
export const jobTopics = { bandits:'Разбойники', cargo:'Поиск груза', rescue:'Спасение', samples:'Сбор образцов' }
export const jobRank = (job: CityJob) => ['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'][job.level - 1] ?? String(job.level)
export const jobPay = (job: CityJob) => (job.reward_cp / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' зм'
export const jobClerk = 'Портовый писарь ждёт в ратуше, у стола справа от входа.'
export const jobParty = 'Для боя подойдите к цели на 2,6 м. Остальные герои отряда должны быть в пределах 8 м от неё.'

type Point = { x: number; z: number }
export const jobBoard = { x:1111.24, z:204.3 }
export const clerkDoor = { x:1104, z:201.4, name:'Вход в ратушу' }
export function jobTarget(job: CityJob) {
  return job.stage === 'return' ? clerkDoor : job.stage === 'active' || job.stage === 'investigating' ? job.site : undefined
}

export function jobBearing(from: Point, to: Point) {
  const x = to.x - from.x, z = to.z - from.z
  const distance = Math.hypot(x, z)
  if (distance <= 2.6) return 'Вы рядом'
  const compass = ['север','северо-восток','восток','юго-восток','юг','юго-запад','запад','северо-запад']
  const index = (Math.round(Math.atan2(x, -z) * 4 / Math.PI) + 8) % 8
  return Math.round(distance) + ' м на ' + compass[index]
}
