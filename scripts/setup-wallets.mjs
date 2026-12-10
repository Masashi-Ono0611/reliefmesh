// Create + fund Testnet wallets for every role and open RLUSD trust lines.
// Idempotent: roles that already have SEED_* in .env are reused.
import { ROLES, RLUSD_CURRENCY, RLUSD_ISSUER, appendEnv, connect, explorerAcct, loadWallets, submit } from './lib.mjs'

const client = await connect()
const wallets = loadWallets()

for (const role of ROLES) {
  if (wallets[role]) continue
  const { wallet } = await client.fundWallet()
  wallets[role] = wallet
  appendEnv([`SEED_${role.toUpperCase()}=${wallet.seed}`])
  console.log(`funded ${role} ${wallet.address}`)
}

// Everyone except the credential issuer holds or receives RLUSD.
for (const role of ROLES.filter((r) => r !== 'gov')) {
  const w = wallets[role]
  const lines = await client.request({ command: 'account_lines', account: w.address, peer: RLUSD_ISSUER })
  if (lines.result.lines.some((l) => l.currency === RLUSD_CURRENCY)) continue
  await submit(client, w, {
    TransactionType: 'TrustSet',
    Account: w.address,
    LimitAmount: { currency: RLUSD_CURRENCY, issuer: RLUSD_ISSUER, value: '1000000' },
  })
  console.log(`trust line RLUSD set for ${role}`)
}

console.log('\nAddresses:')
for (const role of ROLES) console.log(`${role.padEnd(7)} ${wallets[role].address}  ${explorerAcct(wallets[role].address)}`)
await client.disconnect()
