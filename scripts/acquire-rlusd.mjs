// Get Testnet RLUSD without a wallet app: swap faucet XRP -> RLUSD through the Testnet XRP/RLUSD AMM.
// Usage: node scripts/acquire-rlusd.mjs [targetPerDonor=40]
// Tops up donorA and donorB to the target RLUSD balance. Funds extra XRP from the faucet when needed.
import { connect, explorerTx, loadWallets, rlusd, rlusdBalance, submit } from './lib.mjs'

const TARGET = Number(process.argv[2] ?? 40)
if (!Number.isFinite(TARGET) || TARGET <= 0) throw new Error(`target must be a positive number, got ${process.argv[2]}`)
const XRP_RESERVE = 10 // keep for account reserve, trust line, escrow objects and fees
const client = await connect()
const w = loadWallets()

const rlusdBal = async (addr) => Number(await rlusdBalance(client, addr))
const xrpBal = async (addr) => Number(await client.getXrpBalance(addr))

for (const role of ['donorA', 'donorB']) {
  const wallet = w[role]
  if (!wallet) throw new Error(`missing ${role}; run setup-wallets first`)
  let have = await rlusdBal(wallet.address)
  while (have < TARGET) {
    const need = Number(Math.min(TARGET - have, 60).toFixed(6)) // avoid float noise the codec rejects
    let xrp = await xrpBal(wallet.address)
    const sendMax = Math.ceil(need * 1.2) // AMM price is ~1.08 XRP/RLUSD; 20% headroom, unused XRP is not spent
    if (xrp - XRP_RESERVE < sendMax) {
      await client.fundWallet(wallet) // faucet tops up an existing account
      xrp = await xrpBal(wallet.address)
    }
    const res = await submit(client, wallet, {
      TransactionType: 'Payment',
      Account: wallet.address,
      Destination: wallet.address, // self-payment = cross-currency swap via AMM
      Amount: rlusd(need),
      SendMax: String(sendMax * 1_000_000),
    })
    have = await rlusdBal(wallet.address)
    console.log(`${role}: +${need} RLUSD (balance ${have})  ${explorerTx(res.hash)}`)
  }
  console.log(`${role}: RLUSD ${have}, XRP ${await xrpBal(wallet.address)}`)
}
await client.disconnect()
