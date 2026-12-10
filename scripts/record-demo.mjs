// Records the demo video by driving the real dashboard against XRPL Testnet, with captions overlaid.
// Usage: BASE=http://localhost:3100 node scripts/record-demo.mjs   (server started with a fresh DATA_DIR)
// Output: demo/raw/*.webm  -> convert with ffmpeg (see README "Demo video").
import { chromium } from 'playwright'

const BASE = process.env.BASE ?? 'http://localhost:3100'
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: 'demo/raw', size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)

async function caption(text, ms = 4000, p = page) {
  await p.evaluate((t) => {
    let el = document.getElementById('__cap')
    if (!el) {
      el = document.createElement('div')
      el.id = '__cap'
      el.style.cssText = 'position:fixed;left:50%;bottom:26px;transform:translateX(-50%);max-width:1100px;background:rgba(15,17,20,.92);color:#fff;font:600 19px/1.4 -apple-system,Segoe UI,sans-serif;padding:12px 20px;border-radius:10px;z-index:99999;text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.3)'
      document.body.appendChild(el)
    }
    el.innerHTML = t
  }, text)
  await sleep(ms)
}
const setCap = (t) => page.evaluate((x) => { const el = document.getElementById('__cap'); if (el) el.innerHTML = x }, t)
const show = async (sel, text, ms) => { await page.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'start' }), sel); await sleep(300); await caption(text, ms) }
const scrollTo = (sel, p = page) => p.locator(sel).scrollIntoViewIfNeeded().then(() => p.evaluate((s) => document.querySelector(s).scrollIntoView({ behavior: 'smooth', block: 'start' }), sel))
async function clickAndWait(locator, settle = 1500) {
  await locator.click()
  await page.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 180_000 })
  await page.waitForLoadState('networkidle').catch(() => {}) // let the post-action refresh render
  await sleep(settle)
}

await page.goto(BASE)
await sleep(1500)
await caption('<b>ReliefMesh</b> · programmable, expiring, auditable heat-wave relief · RLUSD on XRPL Testnet', 4500)
await caption('Tokyo, 2025-08-05 14:00: a real heat day replayed from Open-Meteo. Every action below is a live Testnet transaction.', 4000)

// 1 intelligence
await setCap('Running the assessment: weather replay + report classification…')
await clickAndWait(page.getByRole('button', { name: 'Run assessment' }))
await caption('<b>1 · Disaster intelligence</b>: hazard, humanitarian need and evidence confidence per mesh (deterministic rules heat-v1)', 5000)
await caption('MESH-C is the hottest, but comms are down and few reports arrive: low confidence is an <b>information gap</b>, not safety → routed to paper vouchers', 6000)
await page.locator('summary').click(); await sleep(1500)
await caption('Field reports are classified; near-duplicates are removed before they count', 3000)
await page.locator('summary').click()

// 2 donors
await scrollTo('#s2')
await caption('<b>2 · Donor pool</b>: one campaign on screen, but each donor keeps its own funds and rules on the ledger', 5000)
await caption('National Fund: base aid in flagged meshes · International Fund: top-up only if hazard ≥ 80 and the household is vulnerable', 5000)

// 3 eligibility
await scrollTo('#s3')
await caption('<b>3 · Verified eligibility</b>: a mock government registry check, then the municipality issues XRPL Credentials', 4000)
const verify = (id) => page.locator('#residents tr', { hasText: id }).getByRole('button', { name: 'Verify ID' })
await clickAndWait(verify('SYN-0099'))
await show('#s3', 'Applicant outside the affected zones → rejected, no credential issued', 3500)
for (const id of ['SYN-0001', 'SYN-0002', 'SYN-0003']) {
  await page.evaluate(() => document.querySelector('#s3').scrollIntoView({ block: 'start' }))
  await page.evaluate((t) => { const el = document.getElementById('__cap'); if (el) el.innerHTML = t }, `Verifying ${id} against the registry → municipality issues credentials on XRPL…`)
  await clickAndWait(verify(id), 800)
}
await show('#s3', 'Credentials are on the ledger: ELIGIBLE for all three, VULNERABLE where the registry says so', 4500)

// 4 escrows
await page.evaluate(() => document.querySelector('#s4').scrollIntoView({ block: 'start' }))
await setCap('Locking each donor\'s RLUSD in a separate TokenEscrow per resident on XRPL…')
await clickAndWait(page.getByRole('button', { name: 'Lock aid in escrow' }), 2000)
await show('#s4', '<b>4 · Programmable disbursement</b>: one RLUSD TokenEscrow per donor × resident, with memos and a deadline (CancelAfter)', 5500)
await show('#s4', 'SYN-0001 gets two escrows from two donors; SYN-0003 never claims, its short window will expire', 4500)
const keys = await page.locator('#escrows tr', { hasText: 'SYN-0001' }).locator('[data-claim]').evaluateAll((els) => els.map((e) => e.dataset.claim))
await setCap('SYN-0001 claims: the authorization service checks credentials on the ledger, then EscrowFinish…')
for (const k of keys) await clickAndWait(page.locator(`[data-claim="${k}"]`), 800)
await show('#s4', 'Claimed: released only after the credentials were read from the validated ledger. Two donors, two separate trails', 5000)

// 5 PaperClaim
await scrollTo('#s5')
await caption('<b>5 · PaperClaim</b>: SYN-0002 has no phone. A paper voucher carries only a claim ID: no keys, no secrets', 4500)
const claimId = (await page.locator('#vouchers .card-head b').first().innerText()).trim()
await page.goto(`${BASE}/voucher/${claimId}`); await sleep(1000)
await caption('The printed voucher: claim ID + QR, single use', 3000)
await page.goto(`${BASE}/hub.html?claim=${claimId}`); await sleep(800)
await caption('At an authorized relief hub, staff check the ID and redeem the voucher', 3000)
await page.getByRole('button', { name: /Verify/ }).click()
await page.locator('.verdict').waitFor({ timeout: 180_000 }); await sleep(1000)
await caption('Hub verified the credential on XRPL and released the escrow to the resident\'s custodial account', 4500)
await page.getByRole('button', { name: /Verify/ }).click()
await page.locator('.verdict.bad').waitFor({ timeout: 60_000 })
await caption('Same voucher again → <b>rejected</b>: single use', 3500)
await page.goto(BASE); await sleep(1500)

// day 2
await page.evaluate(() => document.querySelector('#s4').scrollIntoView({ block: 'start' }))
await setCap('Day 2: reassessing and opening daily tranches…')
await clickAndWait(page.getByRole('button', { name: /Day \+ 1/ }), 2000)
await show('#s4', '<b>Day 2</b>: reassess and open small daily tranches with short windows. SYN-0002 sent no report: kept in, routed to a new voucher', 6000)

// 6 expiry
await caption('Waiting for SYN-0003\'s claim window to pass on the ledger…', 2000)
const left = async () => page.evaluate(() => {
  const row = [...document.querySelectorAll('#escrows tr')].find((r) => r.textContent.includes('SYN-0003') && r.querySelector('.status.locked'))
  return row ? row.children[5].textContent : 'none'
})
for (let i = 0; i < 40; i++) {
  const l = await left()
  if (l === 'expired' || l === 'none') break
  await show('#s4', `SYN-0003's escrow expires in <b>${l}</b>. Nobody can move it early: the deadline is on the ledger`, 4000)
}
await sleep(4000)
const late = page.locator('#escrows tr', { hasText: 'SYN-0003' }).getByRole('button', { name: 'Claim' })
if (await late.count()) {
  await setCap('SYN-0003 tries to claim after the deadline…')
  await clickAndWait(late.first(), 1500)
  await show('#s4', 'A late claim after the deadline → refused by the XRP Ledger itself (tecNO_PERMISSION)', 4500)
}
await page.evaluate(() => document.querySelector('#s6').scrollIntoView({ block: 'start' }))
await setCap('Keeper: cancelling expired escrows…')
await clickAndWait(page.getByRole('button', { name: 'Run keeper now' }), 2500)
await show('#s6', '<b>6 · Expiry & reversion</b>: the keeper submits EscrowCancel and the National Fund gets its own RLUSD back', 5000)

// explorer
const cancelUrl = (await page.locator('#reverted a').count()) ? await page.locator('#reverted a').first().getAttribute('href') : null
if (cancelUrl) {
  await page.goto(cancelUrl, { waitUntil: 'domcontentloaded' }); await sleep(4000)
  await page.locator('.osano-cm-dialog__close, .osano-cm-close').first().click({ timeout: 3000 }).catch(() => {}) // dismiss the cookie notice (close only, nothing accepted)
  await sleep(800)
  await caption('Anyone can verify it on the public Testnet explorer', 4500)
  await page.goto(BASE); await sleep(1500)
}

// audit + close
await scrollTo('#s7')
await show('#s7', '<b>7 · Audit trail</b>: every credential, escrow, release and reversion links to its transaction', 5000)
await scrollTo('#s2')
await show('#s2', 'Donor balances reflect exactly what was released and what came back', 4000)
await caption('ReliefMesh: each donor\'s RLUSD locked per resident, released only to verified residents, and returned by the ledger when unclaimed', 6500)
await ctx.close()
await browser.close()
console.log('recorded to demo/raw/')
