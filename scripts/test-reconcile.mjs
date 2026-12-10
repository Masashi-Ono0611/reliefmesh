// Crash-recovery test for the keeper's pending reconciliation (Testnet). Uses its own store file.
// Positive: pending + escrow exists -> locked. Negative: pending, not on ledger, past LastLedgerSequence -> failed.
// Control: pending, not on ledger, LastLedgerSequence in the future -> stays pending.
import fs from 'node:fs'
process.env.RELIEF_STORE = 'data/test-reconcile.json'
const { connect, loadWallets, waitForLedgerTime } = await import('./lib.mjs')
const { createAidEscrow, escrowKey, listEscrowRecords, runKeeper } = await import('../src/relief.mjs')

fs.rmSync(process.env.RELIEF_STORE, { force: true })
const client = await connect()
const w = loadWallets()
const rule = { requiredCredentials: [] }
const r = await createAidEscrow(client, w.donorA, { donorId: 'donorA', beneficiary: w.benA.address, beneficiaryRef: 'TEST', meshId: 'T', programId: 'TEST', ruleVersion: 't', amount: 1, expiresInSeconds: 45, rule })
const realKey = escrowKey(w.donorA.address, r.seq)
const idx = (await client.request({ command: 'ledger', ledger_index: 'validated' })).result.ledger_index

// simulate a lost response on the real escrow, and two creates that never reached the ledger
const s = JSON.parse(fs.readFileSync(process.env.RELIEF_STORE, 'utf8'))
s.escrows[realKey].status = 'pending'
s.escrows[`${w.donorA.address}:999999990`] = { ...s.escrows[realKey], seq: 999999990, status: 'pending', lastLedgerSequence: idx - 5 }
s.escrows[`${w.donorA.address}:999999991`] = { ...s.escrows[realKey], seq: 999999991, status: 'pending', lastLedgerSequence: idx + 100000 }
fs.writeFileSync(process.env.RELIEF_STORE, JSON.stringify(s))

await runKeeper(client, w.hub)
const after = listEscrowRecords()
const results = [
  ['real escrow, response lost -> locked', after[realKey].status === 'locked'],
  ['never validated, past LastLedgerSequence -> failed', after[`${w.donorA.address}:999999990`].status === 'failed'],
  ['not yet visible, within LastLedgerSequence -> pending', after[`${w.donorA.address}:999999991`].status === 'pending'],
]
// guard: while donorA has an unresolved create, no new escrow from donorA (sequence could be reused)
const blocked = await createAidEscrow(client, w.donorA, { donorId: 'donorA', beneficiary: w.benA.address, beneficiaryRef: 'TEST', meshId: 'T', programId: 'TEST', ruleVersion: 't', amount: 1, expiresInSeconds: 45, rule })
  .then(() => false, (e) => /unresolved escrow create/.test(e.message))
results.push(['new create refused while a create from the same donor is unresolved', blocked])
// clean up: let the real 1 RLUSD escrow expire and revert to donorA
await waitForLedgerTime(client, r.cancelAfter)
await runKeeper(client, w.hub)
results.push(['real escrow reverted after expiry', listEscrowRecords()[realKey].status === 'reverted'])
for (const [name, ok] of results) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
fs.rmSync(process.env.RELIEF_STORE, { force: true })
await client.disconnect()
process.exit(results.every(([, ok]) => ok) ? 0 : 1)
