// ReliefMesh core: XRPL Credentials, per-donor RLUSD TokenEscrows, authorization service, keeper.
// The ledger holds the money and the rules that matter (lock, condition, deadline, return);
// the only off-chain secret is each escrow's fulfillment, released by the authorization service
// after it has checked the beneficiary's on-ledger credential and the donor's rule.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { convertStringToHex } from 'xrpl'
import { makeCondition, rlusd, submit, toRippleTime } from '../scripts/lib.mjs'

const STORE = process.env.RELIEF_STORE ?? `${process.env.DATA_DIR ?? 'data'}/escrows.json`
const LSF_ACCEPTED = 0x00010000

export const credentialType = (name) => convertStringToHex(name)

// ---------- local vault for fulfillments (the authorization service's only secret) ----------
// Every mutation is a synchronous read-modify-write of one record (no await in between) followed by an
// atomic rename, so concurrent async flows in this process never overwrite each other's records.
function loadStore() {
  return fs.existsSync(STORE) ? JSON.parse(fs.readFileSync(STORE, 'utf8')) : { escrows: {} }
}
function writeStore(s) {
  fs.mkdirSync(path.dirname(STORE), { recursive: true })
  const tmp = `${STORE}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 })
  fs.renameSync(tmp, STORE)
}
function putRecord(key, rec) {
  const s = loadStore()
  if (s.escrows[key] && s.escrows[key].status !== 'failed') throw new Error(`refusing to overwrite escrow record ${key} (${s.escrows[key].status})`)
  s.escrows[key] = rec
  writeStore(s)
}
function patchRecord(key, patch) {
  const s = loadStore()
  s.escrows[key] = { ...s.escrows[key], ...patch }
  writeStore(s)
  return s.escrows[key]
}
const getRecord = (key) => loadStore().escrows[key]
export const escrowKey = (owner, seq) => `${owner}:${seq}`
// Public view: never exposes fulfillments (holding one is enough to release funds).
export const listEscrowRecords = () =>
  Object.fromEntries(Object.entries(loadStore().escrows).map(([k, { fulfillment, ...pub }]) => [k, pub]))

// ---------- Credentials ----------
export async function issueCredential(client, issuerWallet, subject, name, { ttlSeconds = 7 * 24 * 3600, uri } = {}) {
  const tx = {
    TransactionType: 'CredentialCreate',
    Account: issuerWallet.address,
    Subject: subject,
    CredentialType: credentialType(name),
    Expiration: toRippleTime(new Date(Date.now() + ttlSeconds * 1000)),
  }
  if (uri) tx.URI = convertStringToHex(uri)
  return submit(client, issuerWallet, tx)
}

export async function acceptCredential(client, subjectWallet, issuer, name) {
  return submit(client, subjectWallet, {
    TransactionType: 'CredentialAccept',
    Account: subjectWallet.address,
    Issuer: issuer,
    CredentialType: credentialType(name),
  })
}

// Reads the credential from the validated ledger: must exist, be accepted, and not be expired.
// Pass `at` ({ hash, closeTime } from validatedLedger) to evaluate several credentials against one ledger.
export async function validatedLedger(client) {
  const l = (await client.request({ command: 'ledger', ledger_index: 'validated' })).result.ledger
  return { hash: l.ledger_hash, closeTime: l.close_time }
}
export async function checkCredential(client, subject, issuer, name, at) {
  at ??= await validatedLedger(client)
  try {
    const r = await client.request({
      command: 'ledger_entry',
      credential: { subject, issuer, credential_type: credentialType(name) },
      ledger_hash: at.hash,
    })
    const node = r.result.node
    const accepted = (node.Flags & LSF_ACCEPTED) !== 0
    // XRPL treats a credential as expired once ledger close time exceeds Expiration
    const expired = node.Expiration !== undefined && at.closeTime > node.Expiration
    return { ok: accepted && !expired, accepted, expired, index: r.result.index }
  } catch (e) {
    if (String(e?.data?.error ?? e.message).includes('entryNotFound')) return { ok: false, reason: 'not found' }
    throw e
  }
}

// ---------- Escrow (one per donor x beneficiary x tranche) ----------
const memo = (obj) => ({
  Memo: {
    MemoType: convertStringToHex('reliefmesh/v1'),
    MemoData: convertStringToHex(JSON.stringify(obj)),
  },
})

export async function createAidEscrow(client, donorWallet, opts) {
  // An unresolved create from this donor may still validate with the sequence autofill would reuse.
  const unresolved = Object.values(loadStore().escrows).filter((e) => e.owner === donorWallet.address && e.status === 'pending')
  if (unresolved.length) throw new Error(`donor ${donorWallet.address} has ${unresolved.length} unresolved escrow create(s); run the keeper to reconcile first`)
  return createAidEscrowUnchecked(client, donorWallet, opts)
}

async function createAidEscrowUnchecked(client, donorWallet, { donorId, beneficiary, beneficiaryRef, meshId, programId, ruleVersion, amount, expiresInSeconds, rule }) {
  const cond = makeCondition()
  const cancelAfter = toRippleTime(new Date(Date.now() + expiresInSeconds * 1000))
  const prepared = await client.autofill({
    TransactionType: 'EscrowCreate',
    Account: donorWallet.address,
    Destination: beneficiary,
    Amount: rlusd(amount),
    Condition: cond.condition,
    CancelAfter: cancelAfter,
    Memos: [memo({ donor: donorId, ben: beneficiaryRef, mesh: meshId, program: programId, rule: ruleVersion })],
  })
  const seq = prepared.Sequence
  const key = escrowKey(donorWallet.address, seq)
  // Persist the fulfillment BEFORE submitting, so a crash after validation cannot strand the funds.
  putRecord(key, {
    owner: donorWallet.address, seq, donorId, beneficiary, beneficiaryRef, meshId, programId, ruleVersion, amount,
    rule, cancelAfter, condition: cond.condition, fulfillment: cond.fulfillment, status: 'pending',
    lastLedgerSequence: prepared.LastLedgerSequence,
  })
  let res
  try {
    res = await submit(client, donorWallet, prepared)
  } catch (e) {
    // The response may be lost even though the ledger validated it: decide from the ledger, not the error.
    const onLedger = await escrowExists(client, donorWallet.address, seq).catch(() => null)
    if (onLedger) { patchRecord(key, { status: 'locked', note: 'confirmed on ledger after submit error' }); return { seq, hash: null, cancelAfter } }
    // Not visible yet does not mean failed: it may still validate until LastLedgerSequence. The keeper decides.
    patchRecord(key, { status: 'pending', error: e.message })
    throw e
  }
  patchRecord(key, { status: 'locked', createHash: res.hash })
  return { seq, hash: res.hash, cancelAfter }
}

// Authorization service: checks the on-ledger credential(s) the donor's rule requires, then finishes the escrow.
// `submitter` is the beneficiary itself (Route A) or an authorized relief hub (Route B, PaperClaim).
export async function authorizeAndFinish(client, key, submitter, { issuer }) {
  const rec = getRecord(key)
  if (!rec) throw new Error(`unknown escrow ${key}`)
  if (rec.status !== 'locked') return { ok: false, reason: `already ${rec.status}` }
  const at = await validatedLedger(client) // all required credentials judged on the same ledger
  for (const name of rec.rule.requiredCredentials) {
    const c = await checkCredential(client, rec.beneficiary, issuer, name, at)
    if (!c.ok) return { ok: false, reason: `credential ${name} not valid (${c.reason ?? (c.expired ? 'expired' : 'not accepted')})` }
  }
  const res = await submit(client, submitter, {
    TransactionType: 'EscrowFinish',
    Account: submitter.address,
    Owner: rec.owner,
    OfferSequence: rec.seq,
    Condition: rec.condition,
    Fulfillment: rec.fulfillment,
  })
  patchRecord(key, { status: 'released', finishHash: res.hash })
  return { ok: true, hash: res.hash }
}

export async function escrowExists(client, owner, seq) {
  try {
    await client.request({ command: 'ledger_entry', escrow: { owner, seq }, ledger_index: 'validated' })
    return true
  } catch (e) {
    if (String(e?.data?.error ?? e.message).includes('entryNotFound')) return false
    throw e
  }
}

// Keeper: first reconciles records left 'pending' by an interrupted creation (ledger decides), then
// cancels every locked escrow whose CancelAfter has passed on the validated ledger.
// Each outcome is saved immediately; an escrow already gone from the ledger is reconciled, not retried forever.
export async function runKeeper(client, keeperWallet) {
  const { closeTime } = await validatedLedger(client)
  const ledgerIndex = (await client.request({ command: 'ledger', ledger_index: 'validated' })).result.ledger_index
  const done = []
  for (const [key, rec] of Object.entries(loadStore().escrows)) {
    if (rec.status !== 'pending') continue
    const exists = await escrowExists(client, rec.owner, rec.seq).catch(() => null)
    if (exists === true) patchRecord(key, { status: 'locked' })
    // once a validated ledger is past LastLedgerSequence the create can never validate: safe to call it failed
    else if (exists === false && rec.lastLedgerSequence && ledgerIndex > rec.lastLedgerSequence) patchRecord(key, { status: 'failed' })
    else if (exists === false && !rec.lastLedgerSequence && rec.cancelAfter < closeTime) patchRecord(key, { status: 'failed' }) // older records: past the deadline it cannot matter
  }
  for (const [key, rec] of Object.entries(loadStore().escrows)) {
    if (rec.status !== 'locked' || rec.cancelAfter >= closeTime) continue
    try {
      const res = await submit(client, keeperWallet, {
        TransactionType: 'EscrowCancel',
        Account: keeperWallet.address,
        Owner: rec.owner,
        OfferSequence: rec.seq,
      })
      patchRecord(key, { status: 'reverted', cancelHash: res.hash })
      done.push({ key, hash: res.hash })
    } catch (e) {
      const gone = await client
        .request({ command: 'ledger_entry', escrow: { owner: rec.owner, seq: rec.seq }, ledger_index: 'validated' })
        .then(() => false, (err) => String(err?.data?.error ?? err.message).includes('entryNotFound'))
      patchRecord(key, gone ? { status: 'gone' } : { lastError: e.message })
      done.push({ key, error: gone ? 'already gone from ledger (reconciled)' : e.message })
    }
  }
  return done
}

export const newClaimId = () => 'RM-' + crypto.randomBytes(5).toString('hex').toUpperCase()

// Issuer revokes a credential (used to reset the demo, and to model revocation).
export async function deleteCredential(client, issuerWallet, subject, name) {
  return submit(client, issuerWallet, {
    TransactionType: 'CredentialDelete',
    Account: issuerWallet.address,
    Subject: subject,
    Issuer: issuerWallet.address,
    CredentialType: credentialType(name),
  })
}

// Escrow records for one beneficiary, fulfillments included: only for the authorization service's own use.
export const recordsFor = (beneficiary) =>
  Object.entries(loadStore().escrows).filter(([, r]) => r.beneficiary === beneficiary).map(([key, r]) => ({ key, ...r, fulfillment: undefined }))
