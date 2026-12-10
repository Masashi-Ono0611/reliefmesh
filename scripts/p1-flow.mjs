// P1 end-to-end on Testnet: the four required layers.
//  1. Verified eligibility : gov issues XRPL Credentials, beneficiaries accept them
//  2. Programmable payout  : per-donor RLUSD escrows released only after the authorization service checks credentials
//  3. Layered donor flows  : donorA (base) and donorB (vulnerable top-up) fund the SAME beneficiary through separate escrows
//  4. Expiry + reversion   : benC never claims; the keeper cancels after CancelAfter and each donor gets its own funds back
import { connect, explorerTx, loadWallets, rlusdBalance, waitForLedgerTime } from './lib.mjs'
import { acceptCredential, authorizeAndFinish, checkCredential, createAidEscrow, escrowKey, issueCredential, runKeeper } from '../src/relief.mjs'

const EXPIRY = Number(process.argv[2] ?? 45) // seconds for benC's escrows
const client = await connect()
const w = loadWallets()
const log = (...a) => console.log(...a)
const bal = async (role) => `${role}=${await rlusdBalance(client, w[role].address)}`

const ELIGIBLE = 'RM_ELIGIBLE_HEATWAVE'
const VULNERABLE = 'RM_VULNERABLE_HOUSEHOLD'
const RULES = {
  base: { requiredCredentials: [ELIGIBLE], note: 'donorA: base aid for eligible households in target meshes' },
  topup: { requiredCredentials: [ELIGIBLE, VULNERABLE], note: 'donorB: top-up when hazard>=80 and household is vulnerable' },
}

log('--- balances before:', await bal('donorA'), await bal('donorB'), await bal('benA'), await bal('benB'), await bal('benC'))

// 1. Credentials (benB is a disconnected beneficiary: its custodial key is held by the relief hub)
const grants = [
  ['benA', ELIGIBLE], ['benA', VULNERABLE],
  ['benB', ELIGIBLE],
  ['benC', ELIGIBLE], ['benC', VULNERABLE],
]
for (const [role, name] of grants) {
  const existing = await checkCredential(client, w[role].address, w.gov.address, name)
  if (existing.ok) { log(`credential ${name} -> ${role}: already valid`); continue }
  if (existing.reason !== 'not found') throw new Error(`credential ${name} for ${role} exists but is not valid; delete it first`)
  const c = await issueCredential(client, w.gov, w[role].address, name)
  const a = await acceptCredential(client, w[role], w.gov.address, name)
  log(`credential ${name} -> ${role}: create ${explorerTx(c.hash)} accept ${explorerTx(a.hash)}`)
}

// 2+3. Per-donor escrows
const mk = (donor, ben, amount, rule, expires, mesh) =>
  createAidEscrow(client, w[donor], {
    donorId: donor, beneficiary: w[ben].address, beneficiaryRef: `SYN-${ben}`, meshId: mesh, programId: 'HEAT-2026-12',
    ruleVersion: `${rule}@1`, amount, expiresInSeconds: expires, rule: RULES[rule],
  }).then((r) => { log(`escrow ${donor} -> ${ben} ${amount} RLUSD [${rule}] ${explorerTx(r.hash)}`); return { ...r, key: escrowKey(w[donor].address, r.seq) } })

const aA = await mk('donorA', 'benA', 5, 'base', 24 * 3600, 'MESH-A')
const aB = await mk('donorB', 'benA', 3, 'topup', 24 * 3600, 'MESH-A')
const bA = await mk('donorA', 'benB', 5, 'base', 24 * 3600, 'MESH-B')
const cA = await mk('donorA', 'benC', 5, 'base', EXPIRY, 'MESH-C')
const cB = await mk('donorB', 'benC', 3, 'topup', EXPIRY, 'MESH-C')
const bB = await mk('donorB', 'benB', 3, 'topup', EXPIRY, 'MESH-B') // benB is not credentialed as vulnerable

// Route A: connected beneficiary claims both donors' escrows itself
for (const e of [aA, aB]) {
  const r = await authorizeAndFinish(client, e.key, w.benA, { issuer: w.gov.address })
  log(`benA claim ${e.key}: ${r.ok ? explorerTx(r.hash) : 'DENIED ' + r.reason}`)
}
// Route B: PaperClaim - the relief hub redeems for the disconnected beneficiary
const rb = await authorizeAndFinish(client, bA.key, w.hub, { issuer: w.gov.address })
log(`hub redeems for benB ${bA.key}: ${rb.ok ? explorerTx(rb.hash) : 'DENIED ' + rb.reason}`)
const rbB = await authorizeAndFinish(client, bB.key, w.hub, { issuer: w.gov.address })
log(`hub tries donorB top-up for benB ${bB.key}: ${rbB.ok ? 'UNEXPECTEDLY RELEASED' : 'DENIED ' + rbB.reason}`)

// 4. benC never claims -> expiry -> keeper reverts each donor's escrow to that donor
log(`waiting for ledger close time to pass benC escrows' CancelAfter (~${EXPIRY}s)...`)
await waitForLedgerTime(client, Math.max(cA.cancelAfter, cB.cancelAfter, bB.cancelAfter))
const late = await authorizeAndFinish(client, cA.key, w.benC, { issuer: w.gov.address }).catch((e) => ({ ok: false, reason: e.message }))
log(`benC late claim after expiry: ${late.ok ? 'UNEXPECTEDLY RELEASED' : 'rejected (' + late.reason + ')'}`)
for (const d of await runKeeper(client, w.hub)) log(`keeper EscrowCancel ${d.key} ${d.hash ? explorerTx(d.hash) : 'ERROR ' + d.error}`)

log('--- balances after:', await bal('donorA'), await bal('donorB'), await bal('benA'), await bal('benB'), await bal('benC'))
await client.disconnect()
