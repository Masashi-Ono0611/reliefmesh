// P0 spike: prove RLUSD TokenEscrow works on Testnet end-to-end.
//  1) donorA -> benA  : EscrowCreate (condition + CancelAfter) -> EscrowFinish with fulfillment
//  2) donorA -> benC  : EscrowCreate (condition + short CancelAfter) -> wait -> EscrowCancel (by hub/keeper)
import { connect, explorerTx, loadWallets, makeCondition, rlusd, submit, toRippleTime } from './lib.mjs'

const AMOUNT = process.argv[2] ?? '1'
const EXPIRY_SECONDS = Number(process.argv[3] ?? 75)
const client = await connect()
const w = loadWallets()
for (const r of ['donorA', 'benA', 'benC', 'hub']) if (!w[r]) throw new Error(`missing wallet ${r}; run setup-wallets first`)

const bal = async (addr) => {
  const r = await client.request({ command: 'account_lines', account: addr })
  return r.result.lines.find((l) => l.currency.startsWith('524C555344'))?.balance ?? '0'
}
console.log(`donorA RLUSD before: ${await bal(w.donorA.address)}`)

// 1) create + finish
const c1 = makeCondition()
const create1 = await submit(client, w.donorA, {
  TransactionType: 'EscrowCreate',
  Account: w.donorA.address,
  Destination: w.benA.address,
  Amount: rlusd(AMOUNT),
  Condition: c1.condition,
  CancelAfter: toRippleTime(new Date(Date.now() + 24 * 3600 * 1000)),
})
console.log(`EscrowCreate(benA) ${explorerTx(create1.hash)}`)
const finish = await submit(client, w.benA, {
  TransactionType: 'EscrowFinish',
  Account: w.benA.address,
  Owner: w.donorA.address,
  OfferSequence: create1.tx_json.Sequence,
  Condition: c1.condition,
  Fulfillment: c1.fulfillment,
})
console.log(`EscrowFinish      ${explorerTx(finish.hash)}  benA RLUSD now ${await bal(w.benA.address)}`)

// 2) create + expire + cancel
const c2 = makeCondition()
const create2 = await submit(client, w.donorA, {
  TransactionType: 'EscrowCreate',
  Account: w.donorA.address,
  Destination: w.benC.address,
  Amount: rlusd(AMOUNT),
  Condition: c2.condition,
  CancelAfter: toRippleTime(new Date(Date.now() + EXPIRY_SECONDS * 1000)),
})
console.log(`EscrowCreate(benC) ${explorerTx(create2.hash)}  donorA RLUSD ${await bal(w.donorA.address)}`)
console.log(`waiting ${EXPIRY_SECONDS + 15}s for CancelAfter to pass (ledger close time)...`)
await new Promise((r) => setTimeout(r, (EXPIRY_SECONDS + 15) * 1000))
const cancel = await submit(client, w.hub, {
  TransactionType: 'EscrowCancel',
  Account: w.hub.address, // anyone may cancel an expired escrow: the keeper
  Owner: w.donorA.address,
  OfferSequence: create2.tx_json.Sequence,
})
console.log(`EscrowCancel      ${explorerTx(cancel.hash)}  donorA RLUSD after: ${await bal(w.donorA.address)}`)
console.log('P0_RESULT=PASS')
await client.disconnect()
