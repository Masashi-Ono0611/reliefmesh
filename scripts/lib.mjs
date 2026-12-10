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
  const fulfillment = Buffer.concat([Buffer.from([0xa0, 0x22, 0x80, 0x20]), preimage])
  const hash = crypto.createHash('sha256').update(preimage).digest()
  const condition = Buffer.concat([Buffer.from([0xa0, 0x25, 0x80, 0x20]), hash, Buffer.from([0x81, 0x01, 0x20])])
  return { preimage, fulfillment: fulfillment.toString('hex').toUpperCase(), condition: condition.toString('hex').toUpperCase() }
}

// XRPL time = seconds since 2000-01-01T00:00:00Z
export const toRippleTime = (date) => Math.floor(date.getTime() / 1000) - 946684800

export function appendEnv(lines) {
  fs.appendFileSync('.env', lines.join('\n') + '\n', { mode: 0o600 })
}
