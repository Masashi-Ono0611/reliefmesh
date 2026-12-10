// ReliefMesh demo server: dashboard + API. XRPL Testnet only.
import express from 'express'
import fs from 'node:fs'
import QRCode from 'qrcode'
import { connect, explorerTx, explorerAcct, loadWallets, rlusdBalance } from './scripts/lib.mjs'
import { DONOR_PROGRAMS, RULE_VERSION, SCENARIO, allocate, classifyReports, entitlements, fetchWeather, scoreMeshes } from './src/intelligence.mjs'
import {
  acceptCredential, authorizeAndFinish, checkCredential, createAidEscrow, deleteCredential, escrowKey,
  issueCredential, listEscrowRecords, newClaimId, recordsFor, runKeeper, validatedLedger,
} from './src/relief.mjs'

const PORT = Number(process.env.PORT ?? 3000)
const PUBLIC_URL = process.env.PUBLIC_URL ?? `http://localhost:${PORT}`
const DEMO_EXPIRY = Number(process.env.DEMO_EXPIRY_SECONDS ?? 120) // short window for the "never claims" resident
const DAILY_EXPIRY = Number(process.env.DAILY_EXPIRY_SECONDS ?? 600)
const BASE_EXPIRY = Number(process.env.BASE_EXPIRY_SECONDS ?? 3 * 24 * 3600) // heatwave track: windows of days
const DATA_DIR = process.env.DATA_DIR ?? 'data'
const STATE_FILE = `${DATA_DIR}/state.json`
const REGISTRY = JSON.parse(fs.readFileSync(new URL('./fixtures/registry.json', import.meta.url))).residents
const CRED = { eligible: 'RM_ELIGIBLE_HEATWAVE', vulnerable: 'RM_VULNERABLE_HOUSEHOLD' }

const w = loadWallets()
for (const r of ['donorA', 'donorB', 'gov', 'hub', 'benA', 'benB', 'benC'])
  if (!w[r]) throw new Error(`missing wallet ${r}: run "node scripts/setup-wallets.mjs" first`)
const client = await connect()

// ---------- state ----------
const blank = () => ({ assessment: null, vouchers: {}, activity: [], day: 1 })
let state = fs.existsSync(STATE_FILE) ? { ...blank(), ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) } : blank()
const save = () => { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2)) }
const log = (kind, text, hash) => {
  state.activity.unshift({ at: new Date().toISOString(), kind, text, hash, url: hash ? explorerTx(hash) : undefined })
  state.activity = state.activity.slice(0, 200)
  save()
}

// XRPL writes from the same accounts must not race on sequence numbers: run them one at a time.
let queue = Promise.resolve()
const serial = (fn) => (queue = queue.then(fn, fn))

const residentByMock = (id) => REGISTRY.find((r) => r.mockId === id)
const walletOf = (res) => (res.walletRole ? w[res.walletRole] : null)
const meshScore = (meshId) => state.assessment?.scores.find((s) => s.meshId === meshId)

// ---------- read model ----------
async function snapshot() {
  // one validated ledger for every read, all reads in parallel
  const at = await validatedLedger(client)
  const donorIds = ['donorA', 'donorB']
  const donorBals = await Promise.all(donorIds.map((d) => rlusdBalance(client, w[d].address)))
  const donors = Object.fromEntries(donorIds.map((d, i) => [d, { ...DONOR_PROGRAMS[d], address: w[d].address, url: explorerAcct(w[d].address), rlusd: Number(donorBals[i]) }]))
  const residents = await Promise.all(REGISTRY.map(async (r) => {
    const wallet = walletOf(r)
    if (!wallet) return { ...r, credentials: {}, rlusd: 0 }
    const [checks, bal] = await Promise.all([
      Promise.all(Object.values(CRED).map((name) => checkCredential(client, wallet.address, w.gov.address, name, at))),
      rlusdBalance(client, wallet.address),
    ])
    const credentials = Object.fromEntries(Object.keys(CRED).map((k, i) => [k, checks[i].ok]))
    return { ...r, address: wallet.address, url: explorerAcct(wallet.address), credentials, rlusd: Number(bal) }
  }))
  const ledger = { close_time: at.closeTime }
  const escrows = Object.entries(listEscrowRecords()).map(([key, e]) => ({
    key, ...e, donorName: DONOR_PROGRAMS[e.donorId]?.name, secondsLeft: e.cancelAfter - ledger.close_time,
    createUrl: e.createHash && explorerTx(e.createHash), finishUrl: e.finishHash && explorerTx(e.finishHash), cancelUrl: e.cancelHash && explorerTx(e.cancelHash),
  }))
  return {
    event: SCENARIO.event, ruleVersion: RULE_VERSION, day: state.day, assessment: state.assessment, donors, residents,
    escrows, vouchers: state.vouchers, activity: state.activity, ledgerCloseTime: ledger.close_time,
    gov: { address: w.gov.address, url: explorerAcct(w.gov.address) }, hub: { address: w.hub.address, url: explorerAcct(w.hub.address) },
  }
}

// ---------- actions ----------
async function assess() {
  const weather = await fetchWeather()
  const classified = classifyReports(SCENARIO.reports)
  const scores = scoreMeshes(weather, classified)
  const pool = (await Promise.all(['donorA', 'donorB'].map((d) => rlusdBalance(client, w[d].address)))).reduce((a, b) => a + Number(b), 0)
  state.assessment = { at: new Date().toISOString(), weatherSource: weather.source, classified, scores, allocation: allocate(scores, pool), pool }
  log('assess', `Assessment ${RULE_VERSION}: ${scores.map((s) => `${s.meshId} hazard ${s.hazard} / need ${s.need} / confidence ${s.confidence}`).join(' | ')} (weather: ${weather.source})`)
  return state.assessment
}

async function verifyEligibility(mockId) {
  const res = residentByMock(mockId)
  if (!res) throw new Error(`unknown mock ID ${mockId}`)
  if (!state.assessment) throw new Error('run the assessment first')
  const ms = meshScore(res.mesh)
  if (!ms || ms.hazard < 50 || !walletOf(res)) {
    log('eligibility', `${mockId} rejected: registered address (${res.mesh}) is not in a flagged mesh`)
    return { ok: false, reason: 'not in a flagged mesh' }
  }
  const wallet = walletOf(res)
  const grants = [CRED.eligible, ...(res.vulnerable ? [CRED.vulnerable] : [])]
  for (const name of grants) {
    if ((await checkCredential(client, wallet.address, w.gov.address, name)).ok) continue
    const c = await issueCredential(client, w.gov, wallet.address, name, { ttlSeconds: 7 * 24 * 3600 })
    log('credential', `Municipality issued ${name} to ${mockId} (${res.mesh})`, c.hash)
    // Disconnected residents' custodial account is operated by the relief hub; connected residents accept in their app.
    const a = await acceptCredential(client, wallet, w.gov.address, name)
    log('credential', `${mockId} accepted ${name}${res.connected ? '' : ' (custodial account, via relief hub)'}`, a.hash)
  }
  return { ok: true, granted: grants }
}

async function disburse() {
  if (!state.assessment) throw new Error('run the assessment first')
  const created = []
  for (const res of REGISTRY) {
    const wallet = walletOf(res)
    if (!wallet) continue
    if (!(await checkCredential(client, wallet.address, w.gov.address, CRED.eligible)).ok) continue
    const already = recordsFor(wallet.address).some((e) => ['locked', 'released'].includes(e.status) && e.programId === `${SCENARIO.event.id}:day1`)
    if (already) continue
    const ms = meshScore(res.mesh)
    const expires = res.walletRole === 'benC' ? DEMO_EXPIRY : BASE_EXPIRY
    for (const ent of entitlements(res, ms)) {
      const r = await createAidEscrow(client, w[ent.donor], {
        donorId: ent.donor, beneficiary: wallet.address, beneficiaryRef: res.mockId, meshId: res.mesh,
        programId: `${SCENARIO.event.id}:day1`, ruleVersion: `${RULE_VERSION}/${ent.rule}`, amount: ent.amount,
        expiresInSeconds: expires, rule: { requiredCredentials: ent.requiredCredentials, note: ent.when },
      })
      log('escrow', `${ent.name} locked ${ent.amount} RLUSD for ${res.mockId} (${res.mesh}, ${ent.rule}), expires in ${Math.round(expires / 60)} min`, r.hash)
      created.push(escrowKey(w[ent.donor].address, r.seq))
    }
    if (!res.connected) {
      const claimId = newClaimId()
      state.vouchers[claimId] = { claimId, mockId: res.mockId, mesh: res.mesh, beneficiary: wallet.address, status: 'issued', issuedAt: new Date().toISOString() }
      log('voucher', `PaperClaim voucher ${claimId} issued to ${res.mockId} (${res.mesh}: no phone / comms outage)`)
    }
  }
  save()
  return { created }
}

async function claim(key, mockId) {
  const res = residentByMock(mockId)
  const r = await authorizeAndFinish(client, key, walletOf(res), { issuer: w.gov.address }).catch((e) => ({ ok: false, reason: e.message }))
  log(r.ok ? 'claim' : 'denied', r.ok ? `${mockId} claimed escrow ${key}` : `${mockId} claim of ${key} denied: ${r.reason}`, r.hash)
  return r
}

async function redeemVoucher(claimId) {
  const v = state.vouchers[claimId]
  if (!v) { log('denied', `Voucher ${claimId} rejected: unknown claim ID`); return { ok: false, reason: 'unknown claim ID' } }
  if (v.status !== 'issued') { log('denied', `Voucher ${claimId} rejected: already ${v.status} at ${v.redeemedAt}`); return { ok: false, reason: `already ${v.status}` } }
  v.status = 'redeeming'; save() // one-time use: mark before touching the ledger
  const results = []
  for (const e of recordsFor(v.beneficiary).filter((e) => e.status === 'locked')) {
    const r = await authorizeAndFinish(client, e.key, w.hub, { issuer: w.gov.address }).catch((err) => ({ ok: false, reason: err.message }))
    log(r.ok ? 'claim' : 'denied', r.ok ? `Relief hub redeemed ${claimId}: released ${e.amount} RLUSD from ${DONOR_PROGRAMS[e.donorId].name} to ${v.mockId}'s custodial account` : `Hub redemption of ${e.key} denied: ${r.reason}`, r.hash)
    results.push({ key: e.key, ...r })
  }
  v.status = 'redeemed'; v.redeemedAt = new Date().toISOString(); save()
  return { ok: results.some((r) => r.ok), results }
}

// Day 2: re-assess, then open small daily tranches with a short window. Residents who could not report
// (disconnected) are NOT dropped: silence keeps them in, and their tranche goes to the voucher route.
async function nextDay() {
  state.day += 1
  await assess()
  const created = []
  for (const res of REGISTRY) {
    const wallet = walletOf(res)
    if (!wallet || res.walletRole === 'benC') continue
    if (!(await checkCredential(client, wallet.address, w.gov.address, CRED.eligible)).ok) continue
    const ms = meshScore(res.mesh)
    if (!ms || ms.hazard < 50) continue
    const program = `${SCENARIO.event.id}:day${state.day}`
    if (recordsFor(wallet.address).some((e) => e.programId === program)) continue
    const r = await createAidEscrow(client, w.donorA, {
      donorId: 'donorA', beneficiary: wallet.address, beneficiaryRef: res.mockId, meshId: res.mesh, programId: program,
      ruleVersion: `${RULE_VERSION}/daily`, amount: DONOR_PROGRAMS.donorA.dailyAmount, expiresInSeconds: DAILY_EXPIRY,
      rule: { requiredCredentials: [CRED.eligible], note: 'daily tranche while hazard stays >= 50' },
    })
    log('escrow', `Day ${state.day} tranche: ${DONOR_PROGRAMS.donorA.dailyAmount} RLUSD locked for ${res.mockId}${res.connected ? '' : ' (no report received: kept in, routed to voucher)'}, claim window ${Math.round(DAILY_EXPIRY / 60)} min`, r.hash)
    created.push(r)
    if (!res.connected) {
      const claimId = newClaimId()
      state.vouchers[claimId] = { claimId, mockId: res.mockId, mesh: res.mesh, beneficiary: wallet.address, status: 'issued', issuedAt: new Date().toISOString(), day: state.day }
      log('voucher', `Day ${state.day} PaperClaim voucher ${claimId} issued to ${res.mockId}`)
    }
  }
  save()
  return { created: created.length }
}

async function keeper() {
  const done = await runKeeper(client, w.hub)
  for (const d of done) log(d.hash ? 'revert' : 'denied', d.hash ? `Keeper: escrow ${d.key} expired unclaimed, EscrowCancel returned it to the donor` : `Keeper: ${d.key} ${d.error}`, d.hash)
  return done
}

async function resetDemo() {
  for (const res of REGISTRY) {
    const wallet = walletOf(res)
    if (!wallet) continue
    for (const name of Object.values(CRED)) {
      const c = await checkCredential(client, wallet.address, w.gov.address, name)
      if (c.reason === 'not found') continue
      const d = await deleteCredential(client, w.gov, wallet.address, name)
      log('reset', `Revoked ${name} of ${res.mockId}`, d.hash)
    }
  }
  const store = process.env.RELIEF_STORE ?? `${DATA_DIR}/escrows.json`
  if (fs.existsSync(store)) {
    const s = JSON.parse(fs.readFileSync(store, 'utf8'))
    const open = Object.values(s.escrows).filter((e) => e.status === 'locked')
    if (open.length) throw new Error(`${open.length} escrows still locked; let them expire and run the keeper before resetting`)
    fs.renameSync(store, `${DATA_DIR}/escrows.${Date.now()}.archive.json`)
  }
  state = blank(); save()
  log('reset', 'Demo reset: credentials revoked, escrow ledger archived')
}

// ---------- http ----------
const app = express()
app.use(express.json())
app.use(express.static('public'))
const route = (fn) => async (req, res) => {
  try { res.json(await serial(() => fn(req))) } catch (e) { log('error', e.message); res.status(400).json({ error: e.message }) }
}
app.get('/api/state', async (_req, res) => { try { res.json(await snapshot()) } catch (e) { res.status(500).json({ error: e.message }) } })
app.post('/api/assess', route(() => assess()))
app.post('/api/eligibility/:mockId', route((req) => verifyEligibility(req.params.mockId)))
app.post('/api/disburse', route(() => disburse()))
app.post('/api/claim', route((req) => claim(req.body.key, req.body.mockId)))
app.post('/api/hub/redeem', route((req) => redeemVoucher(String(req.body.claimId ?? '').trim().toUpperCase())))
app.post('/api/next-day', route(() => nextDay()))
app.post('/api/keeper', route(() => keeper()))
app.post('/api/reset', route(() => resetDemo()))
app.get('/voucher/:claimId', async (req, res) => {
  const v = state.vouchers[req.params.claimId]
  if (!v) return res.status(404).send('unknown claim ID')
  const qr = await QRCode.toDataURL(`${PUBLIC_URL}/hub.html?claim=${v.claimId}`, { width: 260, margin: 1 })
  res.send(`<!doctype html><meta charset=utf-8><title>${v.claimId}</title><link rel=stylesheet href=/style.css>
<body class=voucher-page><div class=voucher><div class=voucher-head>ReliefMesh · Emergency Heat Relief</div>
<img src="${qr}" alt="QR"><div class=claim-id>${v.claimId}</div>
<dl><dt>Resident (mock ID)</dt><dd>${v.mockId}</dd><dt>Area</dt><dd>${v.mesh}</dd><dt>Programme</dt><dd>${SCENARIO.event.id}</dd><dt>Status</dt><dd>${v.status}</dd></dl>
<p class=fine>Present at an authorized relief hub with your ID. The QR carries only this claim ID; no keys or secrets. Single use.</p></div></body>`)
})

// optional automatic keeper so expiry + reversion happens without anyone pressing a button
if (process.env.KEEPER_AUTO !== '0') setInterval(() => serial(() => keeper()).catch(() => {}), 20_000)

app.listen(PORT, () => console.log(`ReliefMesh on ${PUBLIC_URL}  (gov ${w.gov.address}, hub ${w.hub.address})`))
