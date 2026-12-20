import test from 'node:test'
import assert from 'node:assert/strict'
import { merchantSession } from './kit/merchant-session.mjs'

test('Повтор обмена сохраняет обе корзины и ключ. Новая доплата создаёт отдельное намерение', async () => {
  const { context, render } = merchantSession()
  const sent = []
  context.transportFetch = async (_, options) => {
    sent.push(JSON.parse(options.body))
    if (sent.length === 1) throw Error('Связь прервалась')
    if (sent.length === 2) return {ok:false,status:400,json:async()=>({code:'BARTER_PRICE_MISMATCH'})}
    return {ok:true,json:async()=>({authoritative_state:context.stateRef.current,merchant_view:context.merchantView})}
  }
  const offer=[{item_id:'lamp',quantity:1}]
  const request=[{stock_id:'herb',quantity:2}]
  const exchange = cp => render().barterWithMerchant('shop','hero',offer,request,cp)
  assert.equal(await exchange(0),false)
  assert.equal(await exchange(0),false)
  assert.deepEqual(sent[0],sent[1])
  assert.equal(await exchange(18),true)
  assert.notEqual(sent[2].idempotency_key,sent[1].idempotency_key)
  assert.deepEqual(sent[2].command,{command_type:'BarterItems',actor_id:'hero',offer,request,gold_cp:18,expected_state_version:1})
  assert.equal(context.window.localStorage.length,0)
})
