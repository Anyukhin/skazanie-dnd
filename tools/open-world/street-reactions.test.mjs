import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'

registerHooks({resolve(s,c,next){
  if(s.startsWith('.')&&!s.endsWith('.ts')&&!s.endsWith('.js'))s+='.ts'
  return next(s,c)
}})
const {streetReactions}=await import('./street-reactions.ts')
const center={x:10,z:30,floor:0}
const dead={id:'a',hp:0,maxHp:5,dead:true,position:{...center,x:11}}
const hurt={id:'b',hp:5,maxHp:10,dead:false,position:{...center,x:12}}
const residents=[dead,hurt]
const blast={id:'blast',type:'spell',spellId:'fireball',worldCast:true,worldTo:center,
  worldHits:residents.map(r=>({...r,residentId:r.id,damage:5}))}
const create=()=>streetReactions(()=>[],()=>true)

test('Огненный шар срабатывает на контакте. Повтор и восстановление проекции не оживляют жертву',()=>{
  const city=create()
  city.sync([],[],[],0)
  city.sync(residents,[blast],['b'],1)
  assert.equal(city.pose('a',2).still,false)
  assert(city.pose('a',2.55).pitch<0)
  assert(city.pose('b',2.55).pitch<0)
  assert(city.hidden('b'))
  assert(city.unavailable('a'))
  assert(city.pose('a',3).still)
  city.sync(residents,[blast],[],4)
  assert(city.pose('a',4).still)
  city.sync(undefined,[],[],5)
  assert(city.hidden('a'))
  assert.equal(city.pose('a',5),undefined)
  city.sync(residents,[blast],[],6)
  assert(city.pose('a',6).still)
  city.expire(12)
  assert(city.unavailable('a'))
  assert(!city.unavailable('b'))
  assert.equal(city.pose('b',12).x,12)
  const fresh=create()
  fresh.sync(residents,[blast],[],0)
  assert(fresh.pose('a',0).still)
  assert.equal(fresh.pose('b',0).cry,undefined)
})

test('Отступают лишь ближайшие видимые прохожие. Дозор приближается, стены и этажи разделяют реакции',()=>{
  const nearby=['far','wall','floor','guard','running','blocked','combat'].map((id,i)=>({
    id,x:i===0?24:12+i,z:30,floor:id==='floor'?1:0,guard:id==='guard'
  }))
  const city=streetReactions(()=>nearby,(from,to,step)=>step?from.id!=='blocked':to.id!=='wall')
  city.sync([],[],[],0)
  city.sync(residents,[blast],['combat'],0)
  for(const id of ['far','wall','floor','combat'])assert.equal(city.pose(id,2),undefined)
  assert(city.pose('running',2).x>16)
  assert.match(city.pose('running',2).cry,/Огонь/)
  assert(city.pose('guard',2).x<15)
  assert.match(city.pose('guard',2).cry,/Стой/)
  assert.equal(city.pose('blocked',2).x,17)
  city.expire(9)
  assert(!city.unavailable('running'))
})

test('Промах вызывает тревогу без ранения. Отмена и неподтверждённое попадание не дают урона',()=>{
  const city=streetReactions(()=>[{id:'a',...center,x:11}],()=>true)
  city.sync([],[],[],0)
  city.sync([],[{...blast,countered:true}],[],1)
  assert.equal(city.pose('a',2),undefined)
  city.sync([],[{id:'miss',worldWeapon:true,worldTo:center,worldHits:[{residentId:'a',damage:0}]}],[],2)
  assert.match(city.pose('a',2.5).cry,/Стража/)
  assert(!city.pose('a',2.5).dead)
  assert(!city.pose('a',2.5).pitch)
  city.sync([dead],[{id:'strike',worldWeapon:true,worldTo:center,worldHits:[blast.worldHits[0]]}],[],3)
  assert(city.pose('a',3.3).pitch<0)
  assert(city.pose('a',4).still)
})

test('Видимый взрыв без жертв пугает только прохожих в пределах 13 метров сцены',()=>{
  const street=[{id:'near',x:19,z:30,floor:0},{id:'far',x:21,z:30,floor:0}]
  const city=streetReactions(()=>street,()=>true)
  city.sync([],[],[],0)
  city.sync([],[{...blast,worldHits:[]}],[],1)
  assert.match(city.pose('near',3).cry,/Огонь/)
  assert(city.pose('near',3).x>19)
  assert(!city.pose('near',3).dead)
  assert.equal(city.pose('far',3),undefined)
  city.expire(10)
  city.sync([],[{...blast,id:'remote',worldTo:{...center,x:85},worldHits:[]}],[],11)
  assert.equal(city.pose('near',13)?.cry,undefined)
  assert.equal(city.pose('near',13)?.x,19)
  assert.equal(city.pose('far',13),undefined)
})

test('Участник боя не дублируется, после восстановления здоровья местный распорядок возобновляется',()=>{
  const city=create()
  city.sync([hurt],[],['b'],0)
  city.sync([hurt],[],['b'],1)
  assert(city.hidden('b'))
  city.sync([{...hurt,hp:hurt.maxHp}],[],[],2)
  assert.equal(city.pose('b',2),undefined)
  assert(!city.unavailable('b'))
  city.sync([hurt],[],['b'],3)
  city.sync(undefined,[],[],4)
  assert(!city.unavailable('b'))
})

test('Тревога перебивает разговор и остаётся у конкретной фигуры даже при совпадении имён',async t=>{
  const {createChatter}=await import('./chatter.ts')
  const {OrthographicCamera}=await import('three')
  const subtitle={style:{},dataset:{},offsetWidth:200}
  Object.assign(globalThis,{document:{createElement:()=>subtitle,body:{append(){}}},innerWidth:1000,innerHeight:800})
  t.after(()=>{delete globalThis.document;delete globalThis.innerWidth;delete globalThis.innerHeight})
  const camera=new OrthographicCamera(-8,8,6,-6,.1,30)
  camera.position.set(0,2,10)
  camera.updateMatrixWorld()
  const actor={x:0,y:1.75,z:0,name:'Носильщик'}
  const play=createChatter()
  play(.2,camera,[{...actor,call:[actor.name,actor.name,'Добрый день!','']}])
  assert.equal(subtitle.textContent,'Добрый день!')
  play(.2,camera,[{...actor,alarm:'Стража! Сюда!'},{...actor,x:4}])
  assert.equal(subtitle.dataset.streetAlarm,actor.name)
  assert.equal(subtitle.textContent,'Стража! Сюда!')
  assert.match(subtitle.style.transform,/translate\(500px/)
  play(.2,camera,[])
  assert(subtitle.hidden)
  assert.equal(subtitle.dataset.streetAlarm,undefined)
})

test('При выстреле жертва остаётся на ногах до прилёта снаряда',()=>{
  const city=create()
  city.sync([],[],[],0)
  city.sync([dead],[{id:'arrow',worldWeapon:true,attackKind:'ranged',worldTo:center,worldHits:[blast.worldHits[0]]}],[],1)
  assert(!city.pose('a',1.72).pitch)
  assert(city.pose('a',1.89).pitch<0)
  assert(city.pose('a',2.45).still)
})

test('У фонтана не болтают в бою и 25 секунд после, за стеной и на другом этаже разговоры продолжаются',()=>{
  const city=streetReactions(()=>[],(_from,to)=>to.z!==31)
  city.sync([],[],[],0)
  city.sync(residents,[blast],['b'],1,false,center)
  city.expire(80)
  assert(city.quiet(center))
  assert(!city.quiet({...center,z:31}))
  assert(!city.quiet({...center,floor:1}))
  assert(!city.quiet({...center,x:40}))
  city.sync(residents,[blast],[],81)
  city.expire(105.9)
  assert(city.quiet(center))
  city.expire(106)
  assert(!city.quiet(center))
  city.sync(residents,[blast],[],110)
  assert(!city.quiet(center))
})

test('Увидев погибших при загрузке, жители не начинают бытовой диалог и не повторяют старые крики',()=>{
  const city=create()
  city.sync([dead],[blast],[],0)
  assert(city.quiet(center))
  assert(!city.pose('a',1).cry)
  city.expire(26)
  assert(!city.quiet(center))
})

test('Патруль реагирует без смещения с маршрута, поздний прохожий оглядывается молча',()=>{
  const crowd=[{...center,x:14,id:'watch',patrol:true,guard:false}]
  const city=streetReactions(()=>crowd,()=>true)
  city.sync([],[],[],0)
  city.sync(residents,[blast],[],1)
  const pose=city.pose('watch',3)
  assert(pose.patrol&&pose.tension>0)
  assert.equal(pose.x,14)
  assert(!pose.walking)
  crowd.push({...center,id:'late',patrol:true,guard:false})
  city.expire(6)
  assert(city.pose('late',7).tension>0)
  assert(!city.pose('late',7).cry)
  assert.match(city.pose('watch',8).cry,/лекаря/i)
  assert(!city.unavailable('watch'))
  assert(!city.unavailable('late'))
  city.expire(28)
  assert(!city.pose('late',28))
  assert(!city.pose('watch',28))
  assert(!city.quiet(center))
})

test('Крик на площади помещается над именем дозорной, между инициативой и радаром',async()=>{
  const {speechPosition}=await import('./chatter.ts')
  // Кадр 1440 × 900. Окно площади начинается на 129 пикселей ниже верхнего края.
  const boxes=[
    {left:497,right:668,top:137,bottom:162},
    {left:427,right:580,top:17,bottom:72},
    {left:867,right:995,top:59,bottom:226},
    {left:12,right:100,top:64,bottom:238},
  ]
  const pos=speechPosition(733,159,192,28,1007,603,boxes)
  assert.deepEqual(pos,{x:733,y:131})
  assert.deepEqual(speechPosition(733,159,192,28,1007,603,[]),{x:733,y:159})
})

test('У верхнего края реплика уходит вбок, а при полном перекрытии не заслоняет портрет',async()=>{
  const {speechPosition}=await import('./chatter.ts')
  const portrait={left:0,right:90,top:0,bottom:120}
  assert.deepEqual(speechPosition(120,72,160,40,360,400,[portrait]),{x:176,y:72})
  assert.equal(speechPosition(120,72,160,40,360,400,[{...portrait,right:360}]),undefined)
})

test('Пленный исчезает из сцены, выдача и казнь не оставляют тело на месте захвата',()=>{
  const city=create()
  const capture=(city,t)=>city.sync([],[],[],t,false,undefined,undefined,['b'])
  city.sync([hurt],[],['b'],0)
  capture(city,1)
  for(const time of [2,3,4]){
    // Захват, передача властям и казнь дают одинаковую проекцию улицы.
    capture(city,time)
    assert(city.hidden('b')&&city.unavailable('b'))
    assert.equal(city.pose('b',time),undefined)
  }
  city.sync(undefined,[],[],5)
  assert(city.hidden('b'))
  const again=create()
  capture(again,0)
  assert(again.hidden('b')&&again.unavailable('b'))
  assert(!again.quiet(center))
  assert.equal(again.pose('b',0),undefined)
  // Освобождение подтверждается отдельной видимой проекцией, а не отсутствием поля.
  city.sync([{...hurt,hp:10}],[],[],6)
  assert(!city.hidden('b')&&!city.unavailable('b'))
  assert.equal(city.pose('b',6),undefined)
  city.sync([hurt],[],[],7)
  assert(!city.unavailable('b'))
  assert.equal(city.pose('b',7).x,hurt.position.x)
})

test('Ушедший из обзора пленник не возвращается из старых попаданий, незнакомому зрителю статус не передаётся',()=>{
  const city=create(),far=create()
  city.sync([],[],[],0)
  city.sync([],[],[],1,false,undefined,undefined,['b'])
  city.sync(undefined,[blast],[],2)
  assert(city.hidden('b'))
  assert.equal(city.pose('b',4),undefined)
  far.sync(undefined,[],[],2)
  assert.equal(far.pose('b',4),undefined)
  assert(!far.hidden('b'))
  far.sync([],[],[],5,false,undefined,undefined,['b'])
  assert(far.hidden('b'))
  assert(!far.unavailable('a'))
})
