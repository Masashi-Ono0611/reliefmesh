// ReliefMesh core: XRPL Credentials, per-donor RLUSD TokenEscrows, authorization service, keeper.
// The ledger holds the money and the rules that matter (lock, condition, deadline, return);
// the only off-chain secret is each escrow's fulfillment, released by the authorization service
// after it has checked the beneficiary's on-ledger credential and the donor's rule.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { convertStringToHex } from 'xrpl'
import { makeCondition, rlusd, submit, toRippleTime } from '../scripts/lib.mjs'

const STORE = process.env.RELIEF_STORE ?? 'data/escrows.json'
const LSF_ACCEPTED = 0x00010000

export const credentialType = (name) => convertStringToHex(name)

// ---------- local vault for fulfillments (the authorization service's only secret) ----------
function loadStore() {
  return fs.existsSync(STORE) ? JSON.parse(fs.readFileSync(STORE, 'utf8')) : { escrows: {} }
}
function saveStore(s) {
  fs.mkdirSync(path.dirname(STORE), { recursive: true })
  fs.writeFileSync(STORE, JSON.stringify(s, null, 2), { mode: 0o600 })
}
export const escrowKey = (owner, seq) => `${owner}:${seq}`
export const listEscrowRecords = () => loadStore().escrows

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
export async function checkCredential(client, subject, issuer, name) {
  try {
    const r = await client.request({
      command: 'ledger_entry',
      credential: { subject, issuer, credential_type: credentialType(name) },
      ledger_index: 'validated',
    })
    const node = r.result.node
    const accepted = (node.Flags & LSF_ACCEPTED) !== 0
    const ledger = await client.request({ command: 'ledger', ledger_index: 'validated' })
    const expired = node.Expiration !== undefined && node.Expiration <= ledger.result.ledger.close_time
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

export async function createAidEscrow(client, donorWallet, { donorId, beneficiary, beneficiaryRef, meshId, programId, ruleVersion, amount, expiresInSeconds, rule }) {
  const cond = makeCondition()
  const cancelAfter = toRippleTime(new Date(Date.now() + expiresInSeconds * 1000))
  const res = await submit(client, donorWallet, {
    TransactionType: 'EscrowCreate',
    Account: donorWallet.address,
    Destination: beneficiary,
    Amount: rlusd(amount),
    Condition: cond.condition,
    CancelAfter: cancelAfter,
    Memos: [memo({ donor: donorId, ben: beneficiaryRef, mesh: meshId, program: programId, rule: ruleVersion })],
  })
  const seq = res.tx_json.Sequence
  const store = loadStore()
  store.escrows[escrowKey(donorWallet.address, seq)] = {
    owner: donorWallet.address, seq, donorId, beneficiary, beneficiaryRef, meshId, programId, ruleVersion, amount,
    rule, cancelAfter, condition: cond.condition, fulfillment: cond.fulfillment, createHash: res.hash, status: 'locked',
  }
  saveStore(store)
  return { seq, hash: res.hash, cancelAfter }
}

// Authorization service: checks the on-ledger credential(s) the donor's rule requires, then finishes the escrow.
// `submitter` is the beneficiary itself (Route A) or an authorized relief hub (Route B, PaperClaim).
export async function authorizeAndFinish(client, key, submitter, { issuer }) {
  const store = loadStore()
  const rec = store.escrows[key]
  if (!rec) throw new Error(`unknown escrow ${key}`)
  if (rec.status !== 'locked') return { ok: false, reason: `already ${rec.status}` }
  for (const name of rec.rule.requiredCredentials) {
    const c = await checkCredential(client, rec.beneficiary, issuer, name)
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
  rec.status = 'released'
  rec.finishHash = res.hash
  saveStore(store)
  return { ok: true, hash: res.hash }
}

// Keeper: cancels every locked escrow whose CancelAfter has passed on the validated ledger.
export async function runKeeper(client, keeperWallet) {
  const store = loadStore()
  const ledger = await client.request({ command: 'ledger', ledger_index: 'validated' })
  const now = ledger.result.ledger.close_time
  const done = []
  for (const rec of Object.values(store.escrows)) {
    if (rec.status !== 'locked' || rec.cancelAfter >= now) continue
    const res = await submit(client, keeperWallet, {
      TransactionType: 'EscrowCancel',
      Account: keeperWallet.address,
      Owner: rec.owner,
      OfferSequence: rec.seq,
    })
    rec.status = 'reverted'
    rec.cancelHash = res.hash
    done.push({ key: escrowKey(rec.owner, rec.seq), hash: res.hash })
  }
  saveStore(store)
  return done
}

export const newClaimId = () => 'RM-' + crypto.randomBytes(5).toString('hex').toUpperCase()
