// Shared XRPL helpers for ReliefMesh scripts (Testnet only).
import 'dotenv/config'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { Client, Wallet } from 'xrpl'

export const TESTNET_URL = process.env.XRPL_WS ?? 'wss://s.altnet.rippletest.net:51233'

// Ripple's Testnet RLUSD issuer. Verified on-ledger 2026-12-10:
// allowTrustLineLocking=true (required for TokenEscrow), obligations in currency RLUSD.
export const RLUSD_ISSUER = process.env.RLUSD_ISSUER ?? 'rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG'
export const RLUSD_CURRENCY = '524C555344000000000000000000000000000000' // "RLUSD" as 160-bit hex

export const ROLES = [
  'donorA', // National Fund: base aid for eligible households
  'donorB', // International Fund: top-up for high-hazard + vulnerable households
  'gov', // mock municipality: issues XRPL Credentials
  'hub', // authorized relief hub: PaperClaim redemption + keeper (EscrowCancel)
  'benA', // connected beneficiary (own wallet)
  'benB', // disconnected beneficiary (custodial wallet held by hub)
  'benC', // beneficiary who never claims (expiry + reversion demo)
]

export const rlusd = (value) => ({ currency: RLUSD_CURRENCY, issuer: RLUSD_ISSUER, value: String(value) })

export async function connect() {
  const client = new Client(TESTNET_URL)
  await client.connect()
  return client
}

export function loadWallets() {
  const out = {}
  for (const role of ROLES) {
    const seed = process.env[`SEED_${role.toUpperCase()}`]
    if (seed) out[role] = Wallet.fromSeed(seed)
  }
  return out
}

export async function submit(client, wallet, tx) {
  const res = await client.submitAndWait(tx, { autofill: true, wallet })
  const code = res.result.meta?.TransactionResult
  if (code !== 'tesSUCCESS') throw new Error(`${tx.TransactionType} failed: ${code} (${res.result.hash})`)
  return res.result
}

export const explorerTx = (hash) => `https://testnet.xrpl.org/transactions/${hash}`
export const explorerAcct = (addr) => `https://testnet.xrpl.org/accounts/${addr}`

// PREIMAGE-SHA-256 crypto-condition (RFC draft-thomas-crypto-conditions), binary DER encoding.
export function makeCondition(preimage = crypto.randomBytes(32)) {
  if (preimage.length !== 32) throw new Error('preimage must be exactly 32 bytes')
  const fulfillment = Buffer.concat([Buffer.from([0xa0, 0x22, 0x80, 0x20]), preimage])
  const hash = crypto.createHash('sha256').update(preimage).digest()
  const condition = Buffer.concat([Buffer.from([0xa0, 0x25, 0x80, 0x20]), hash, Buffer.from([0x81, 0x01, 0x20])])
  return { preimage, fulfillment: fulfillment.toString('hex').toUpperCase(), condition: condition.toString('hex').toUpperCase() }
}

// XRPL time = seconds since 2000-01-01T00:00:00Z
export const toRippleTime = (date) => Math.floor(date.getTime() / 1000) - 946684800

const ENV_FILE = process.env.DOTENV_CONFIG_PATH ?? '.env'
export function appendEnv(lines) {
  const prev = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8') : ''
  const sep = prev && !prev.endsWith('\n') ? '\n' : ''
  fs.appendFileSync(ENV_FILE, sep + lines.join('\n') + '\n', { mode: 0o600 })
  fs.chmodSync(ENV_FILE, 0o600) // mode above only applies on creation
}

export async function rlusdBalance(client, address) {
  const r = await client.request({ command: 'account_lines', account: address, peer: RLUSD_ISSUER })
  return r.result.lines.find((l) => l.currency === RLUSD_CURRENCY)?.balance ?? '0'
}

// Wait until the validated ledger's close time is past a ripple-time instant (e.g. an escrow's CancelAfter).
export async function waitForLedgerTime(client, rippleTime, timeoutMs = 300_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const r = await client.request({ command: 'ledger', ledger_index: 'validated' })
    if (r.result.ledger.close_time > rippleTime) return
    await new Promise((res) => setTimeout(res, 4000))
  }
  throw new Error(`ledger close_time did not pass ${rippleTime} within ${timeoutMs}ms`)
}
