import type { Group } from 'three'
import { arthropod } from './astohan-fauna-arthropods'
import { quadruped } from './astohan-fauna-quadrupeds'
import { dragon, serpent } from './astohan-fauna-wyrms'

export function buildAstohanFauna(slug: string): Group | null {
  switch (slug) {
    case 'young-white-dragon':
    case 'young-brass-dragon': return dragon(slug)
    case 'sea-serpent':
    case 'lake-serpent': return serpent(slug)
    case 'giant-fire-beetle':
    case 'giant-centipede':
    case 'giant-wolf-spider':
    case 'giant-spider':
    case 'giant-scorpion':
    case 'scorpion': return arthropod(slug)
    case 'tiger':
    case 'mammoth':
    case 'giant-elk':
    case 'giant-crocodile':
    case 'ankylosaurus': return quadruped(slug)
    default: return null
  }
}