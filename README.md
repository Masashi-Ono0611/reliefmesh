# ReliefMesh

Adaptive Disaster Relief & Programmable Aid Protocol on XRPL (Testnet).

Built for the XRPL Hackathon at Blockchain Kaigi 2026 (Tokyo). Demo track: urban heatwave.

## Concept

ReliefMesh scores disaster risk and humanitarian need per geographic mesh, then disburses RLUSD from multiple donors to eligible beneficiaries with conditions and expiry:

1. **Disaster Intelligence** - Hazard Score / Humanitarian Need Score / Evidence Confidence per mesh
2. **Geographic Allocation** - per-mesh budget from scores and population
3. **Donor Pool** - per-donor sub-pools with their own disbursement rules
4. **Adaptive Distribution** - direct RLUSD for connected beneficiaries, PaperClaim (QR voucher) for disconnected ones
5. **XRPL Settlement & Audit** - Credentials, RLUSD TokenEscrow, EscrowFinish, CancelAfter + EscrowCancel reversion

## Status

Work in progress. Testnet only. Mock / synthetic ID data only - no real personal data.

## Quick start (XRPL Testnet, no wallet app needed)

```bash
npm install
node scripts/setup-wallets.mjs     # creates + funds role wallets, opens RLUSD trust lines (seeds -> .env, gitignored)
node scripts/acquire-rlusd.mjs 40  # swaps faucet XRP -> RLUSD via the Testnet XRP/RLUSD AMM (no phone / faucet login)
node scripts/p0-escrow-spike.mjs   # RLUSD TokenEscrow: create -> finish, and create -> expire -> cancel (reversion)
```

| Role | Purpose |
|---|---|
| donorA | National Fund - base aid for eligible households |
| donorB | International Fund - top-up for high-hazard + vulnerable households |
| gov | mock municipality, issues XRPL Credentials |
| hub | authorized relief hub: PaperClaim redemption, keeper for EscrowCancel |
| benA / benB / benC | connected / disconnected (custodial) / never-claims (expiry demo) beneficiaries |

## P0 verification (2026-12-10, Testnet)

- RLUSD issuer `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG` has `allowTrustLineLocking=true`; `TokenEscrow` and `Credentials` amendments are enabled.
- RLUSD EscrowCreate -> EscrowFinish (PREIMAGE-SHA-256 fulfillment): [create](https://testnet.xrpl.org/transactions/90B2356B370ACD90974C6F238A62B589B3D04E21FD023FF296320DAE763E7D73) / [finish](https://testnet.xrpl.org/transactions/5DCE1B6804484CFF1F6A0B147CC25B815DC71B4383612D2E1B1CCADF948E6A60)
- RLUSD EscrowCreate -> CancelAfter passes -> EscrowCancel by keeper, funds back to donor: [create](https://testnet.xrpl.org/transactions/7287163CA020D764A38AA95DF78F61269BE168066D57010515E120836FFC7577) / [cancel](https://testnet.xrpl.org/transactions/6384BDA392F4F4576142E0C0F551148ACF3D21AFEB9A1103713CCCBD7FE98EF2)
