import {test} from 'node:test'
import assert from 'node:assert/strict'
import {height,move,nearShelf} from './cellar-plan.ts'

test('Все три лестницы проходимы в обе стороны без скачка высоты',()=>{
  const p={x:0,z:8}
  function reach(x,z,y) {
    const n=Math.ceil(Math.hypot(x-p.x,z-p.z)/.1)
    const dx=(x-p.x)/n,dz=(z-p.z)/n
    for(let i=0;i<n;i++) {
      const previous=height(p.z)
      move(p,dx,dz,1)
      assert(Math.abs(height(p.z)-previous)<.06)
    }
    assert(Math.hypot(p.x-x,p.z-z,height(p.z)-y)<.001)
  }
  reach(0,18,6.4)
  reach(0,-4,0)
  reach(2,-4,0)
  reach(2,-24,3.2)
  reach(2,-4,0)
  reach(0,-4,0)
  reach(0,8,3.2)
})

test('Через закрытый ход нельзя пройти даже за один длинный шаг',()=>{
  for(const x of [1,2,3]) {
    const p={x,z:-4}
    assert(!nearShelf(p))
    move(p,0,-12,0)
    assert(nearShelf(p))
    assert(p.z>=-6.81)
    move(p,0,-6,1)
    assert(p.z< -12)
    move(p,-5,0,1)
    assert(p.x>=.89)
  }
})

test('Груз и боковые границы лестницы останавливают путника',()=>{
  const p={x:0,z:8}
  move(p,10,0,0)
  assert(p.x<2.31)
  move(p,0,-8,0)
  assert(p.z>6)
})
