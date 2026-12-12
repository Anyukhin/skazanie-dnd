import type { Group } from 'three'
import { labyrinthBull } from './astohan-labyrinth-bulls'
import { moonHunter } from './astohan-moon-hunters'
import { goblinPatrol } from './astohan-goblin-patrol'
import { fleshGolem, lemure } from './astohan-lost-flesh'
import { familiar, vrock } from './astohan-night-wings'
import { nightCourt } from './astohan-night-court'

export function buildAstohanMonstrosity(slug: string): Group | null {
  switch (slug) {
    case 'minotaur': return labyrinthBull(false)
    case 'minotaur-of-baphomet': return labyrinthBull(true)
    case 'wererat': return moonHunter('wererat')
    case 'werewolf': return moonHunter('werewolf')
    case 'gnoll-warrior': return moonHunter('gnoll-warrior')
    case 'goblin-minion': return goblinPatrol(false)
    case 'goblin-warrior': return goblinPatrol(true)
    case 'flesh-golem': return fleshGolem()
    case 'imp': return familiar(true)
    case 'homunculus': return familiar(false)
    case 'medusa': return nightCourt('medusa')
    case 'drider': return nightCourt('drider')
    case 'succubus': return nightCourt('succubus')
    case 'lemure': return lemure()
    case 'vrock': return vrock()
    default: return null
  }
}
