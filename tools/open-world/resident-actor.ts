import type { ActorModelInput } from '../../src/actor-models'

// Сверяем и адрес, и открытое имя. Однофамильцы в других местах сохраняют свою одежду.
const watch = new Map<string,[string,string]>([
  ['astohan-mittlayd-shop-9-resident-2',['Дозорная Грета','дозор подъёма']],
  ['astohan-mittlayd-forge-2-resident-2',['Караульный Лейф','караул ворот']],
  ['astohan-mittlayd-hall-3-resident-2',['Дозорный Каспар','караул подъёма']],
  ['astohan-stormberg-keep-resident-0',['Капитан порта Альрик','капитан крепости']],
  ['astohan-stormberg-citadel-resident-0',['Караульный Берн','караул ворот']],
  ['astohan-stormberg-citadel-resident-1',['Дозорная Инга','дозор ворот']],
  ['astohan-stormberg-citadel-resident-2',['Старший стражник Кнут','старший караула']],
  ['astohan-stormberg-house-54-resident-1',['Дозорная Хильде','дозор подъёма']],
  ['astohan-stormberg-house-55-resident-1',['Караульный Торд','караул подъёма']],
])

// За одной выкройкой улицы могут стоять разные ремёсла. В сцене и портрете
// выбираем общий шаблон по открытому занятию, не создавая модель на каждого.
function cityOutfit(name: string, role: string) {
  const title = name.toLowerCase()
  if (/^(писец|писарь|счетовод|картограф|глашатай|портовый писарь)/u.test(title)) return 'городской писарь'
  if (/^(купец|коробейник|старшина гильдии|мастер гильдии)/u.test(title)) return 'городской купец'
  if (/^(лоцман|шкипер |боцман|старик)/u.test(title) && role === 'рыбак') return 'старший моряк'
  if (/^(рулевой|юнга|матрос |лодочник)/u.test(title) && role === 'рыбак') return 'матрос порта'
  if (/^(бондарь|бочар|плотник|колёсник|корабельный плотник|мастер сетей)/u.test(title)) return 'корабельный мастер'
  if (/^(парусный мастер|подмастерье|ученик |ткач |стекольщик|стеклодув)/u.test(title)) return 'парусный мастер'
  if (/^(водоноска|носильщица|канатчица|парусница|вязальщица|угольщица)/u.test(title)) return 'портовая работница'
  if (/^(скрипачка|певица|певчая|танцовщица|купчиха|суконщица)/u.test(title)) return 'горожанка в бархате'
  if (/^(переписчица|архивистка|секретарь|таможенная писчица|смотрительница реестра)/u.test(title)) return 'городская писчица'
  if (/^(обозник|возница|конюх|погонщик|сеновоз)/u.test(title) && role !== 'проводница') return 'возчик обоза'
  switch (role) {
    case 'судья': case 'писарь': return 'городской писарь'
    case 'торговец': return 'городской купец'
    case 'торговка': return 'горожанка в бархате'
    case 'мельник': return 'мельничный мастер'
    case 'возчик': return 'возчик обоза'
    case 'алхимик': case 'лекарь': return 'городской лекарь'
    case 'цирюльник': return 'парусный мастер'
    case 'трактирщик': return title.includes('хозяйка') ? 'кухарка постоялого двора' : 'хозяин подворья'
    default: return role
  }
}

export function residentActor(id:string, name:string, role:string): ActorModelInput {
  const outfit = watch.get(id)
  const archetype = outfit?.[0] === name ? outfit[1]
    : id.startsWith('astohan-stormberg-') ? cityOutfit(name, role) : role
  return { id, kind:'neutral', label:name, archetype }
}
