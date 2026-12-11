# ReliefMesh

**Disaster relief designed to reach people even when their phones go dark: programmable, expiring, auditable aid on the XRP Ledger, settled in RLUSD (Testnet).**

Built for the XRPL Hackathon at Blockchain Kaigi 2026 (Tokyo), challenge "Disaster Relief Disbursement with Time-Bound Aid".

**Scenario.** In an earthquake, flood, hurricane or heat wave, a phone is how people get news and send an SOS. When part of a region loses power, phones die, the hardest-hit areas go silent, and silence looks like safety. ReliefMesh treats that silence as an information gap, not as safety: those areas keep their share and are routed to paper vouchers. **The demo replays one real case, a Tokyo heat day (2025-08-05)**, so the hazard inputs you see are heat data. The current scoring (`heat-v1`) handles heat only; another hazard needs its own hazard inputs and rule version, while the eligibility, escrow, voucher and expiry flows stay the same.

| ▶ Demo (4:33, live on Testnet) | ▶ Pitch (3 min) |
|---|---|
| [![Demo video](https://img.youtube.com/vi/DDFesq_0LTM/maxresdefault.jpg)](https://youtu.be/DDFesq_0LTM) | [![Pitch video](https://img.youtube.com/vi/p0emR-evulQ/maxresdefault.jpg)](https://youtu.be/p0emR-evulQ) |

The demo video is also in the repo: [demo/reliefmesh-demo.mp4](demo/reliefmesh-demo.mp4).

> **One sentence:** ReliefMesh locks each donor's RLUSD in its own XRPL TokenEscrow per resident, releases it only after the resident's on-ledger Credential is checked, and lets the ledger itself return every unclaimed allocation to the donor who gave it, which a bank transfer or a database cannot do as well.

## Demo video

[demo/reliefmesh-demo.mp4](demo/reliefmesh-demo.mp4) (under 5 minutes, English narration and on-screen captions; subtitles in [demo/reliefmesh-demo.srt](demo/reliefmesh-demo.srt)). It was recorded by driving the real dashboard against XRPL Testnet: every credential, escrow, release, rejection and reversion in it is a live transaction. The narration is synthesized speech (OpenAI `gpt-4o-mini-tts`, voice `ash`) read from [demo/narration.json](demo/narration.json); the recording waits for each line, so voice and screen stay in step. Long waits for Testnet validation are fast-forwarded (8x, marked on screen); the narration is never sped up.

Re-record with `bash scripts/make-demo-video.sh` (needs `npx playwright install chromium`, ffmpeg and python3). With one `demo/vo/<id>.wav` per line of `demo/narration.json` it records with narration; without them it records captions only. The clips are not in the repo.

## At a glance

Screenshots are frames from the demo video. The weather replay and registry check are off-chain (mock data); every credential, escrow, release and refund is a real XRPL Testnet transaction.

| | |
|---|---|
| ![Disaster intelligence](docs/img/1-intelligence.jpg) **1. Damage oracle (rule-based heat scoring, `heat-v1`).** Hazard, need and evidence confidence per area. Area C is hit hardest but offline, so it is flagged as an information gap and routed to paper vouchers. | ![Credentials](docs/img/2-credentials.jpg) **2. Verified eligibility.** After a mock registry check, the municipality issues XRPL Credentials (ELIGIBLE, VULNERABLE). The applicant outside the zones gets none. |
| ![Escrows](docs/img/3-escrows-claimed.jpg) **3. Per-donor escrows.** One RLUSD TokenEscrow per donor and resident, with a deadline. Released only after the credentials are read from the ledger. | ![Paper voucher](docs/img/4-paper-voucher-redeemed.jpg) **4. PaperClaim.** A resident with no phone redeems a paper voucher at a relief hub. A second use is rejected. |
| ![Late claim refused](docs/img/5-late-claim-refused.jpg) **5. Expiry.** A claim after the deadline is refused by the XRP Ledger itself (`tecNO_PERMISSION`). | ![EscrowCancel](docs/img/6-escrowcancel-explorer.jpg) **6. Reversion.** The keeper submits EscrowCancel and the donor gets its own RLUSD back, visible on the public explorer. |

## What it does

1. **Disaster intelligence**: replays a real Tokyo heat day (Open-Meteo archive, 2025-08-05 14:00) and classifies field reports into per-mesh **Hazard**, **Humanitarian need** and **Evidence confidence**. A mesh we cannot see (comms outage) is flagged as an information gap and gets a guaranteed share, never a lower one. [Method](docs/scoring.md)
2. **Donor pool**: two donors with different rules. The National Fund gives base aid to every eligible resident of a flagged mesh, and the International Fund adds a top-up only when hazard >= 80 and the household is vulnerable. One campaign on screen, separate funds on the ledger.
3. **Verified eligibility**: a mock government registry check, after which the municipality account issues **XRPL Credentials** (`RM_ELIGIBLE_HEATWAVE`, `RM_VULNERABLE_HOUSEHOLD`) and the resident accepts them. An applicant outside the flagged zones is rejected.
4. **Programmable disbursement**: one **RLUSD TokenEscrow per donor × resident**, with memos (donor, mesh, programme, rule version) and a crypto-condition. The authorization service releases an escrow only after it reads the required credentials from one validated ledger.
5. **PaperClaim**: residents with no phone get a printed voucher carrying only a claim ID (no secret). An authorized relief hub verifies the voucher (single use) and the credential, then releases each donor's escrow to the resident's custodial account. Replaying a voucher or presenting an unknown ID is rejected.
6. **Daily aid**: on day 2 the system reassesses and opens small 2 RLUSD tranches with short claim windows. Residents who could not report are kept in and routed to a voucher; silence is not a reason to drop them.
7. **Expiry and reversion**: `CancelAfter` is on the ledger. A late claim is refused by the ledger itself (`tecNO_PERMISSION`). A keeper (every 20 s) submits `EscrowCancel`, and each donor gets its own funds back.
8. **Audit trail**: every step links to the transaction on the Testnet explorer.

## Run it

### Docker (recommended: creates its own Testnet wallets and RLUSD on first start)

```bash
docker compose up --build
# open http://localhost:3000
```

The first start takes about a minute. It creates 7 Testnet accounts from the faucet, opens RLUSD trust lines, and swaps faucet XRP for RLUSD through the Testnet XRP/RLUSD AMM. No wallet app and no faucet login are needed. Seeds and the escrow vault stay in the `reliefmesh-data` volume, never in the image or the repo.

### Node 24 without Docker

```bash
npm install
node scripts/setup-wallets.mjs      # accounts + RLUSD trust lines (seeds -> .env, gitignored)
node scripts/acquire-rlusd.mjs 60   # RLUSD for both donors via the Testnet AMM
node server.mjs                     # http://localhost:3000
```

### Demo click path (about 5 minutes)

The dashboard is the **operator console** (municipality + programme staff); in a deployment it sits behind staff login. The relief hub page needs the hub key (`HUB_KEY`, demo default `demo-hub-key`). Set `PUBLIC_URL` to an address phones can reach if you want voucher QR codes to open the hub page.

**Run assessment** → **Verify ID** for SYN-0001, SYN-0002, SYN-0003 and SYN-0099 (rejected) → **Lock aid in escrow** → **Claim** SYN-0001's two escrows → **Open hub scanner**, then paste SYN-0002's voucher ID and redeem; redeem it again to see it rejected → **Day + 1** → wait for SYN-0003's 2-minute window to lapse; the keeper reverts it. **Reset demo** revokes the demo credentials and archives the escrow vault, once no escrow is locked.

Tests against Testnet: `BASE=http://localhost:3000 bash scripts/smoke-api.sh` (15 API checks on a fresh instance: eligibility, idempotent disbursement, claim ownership, hub key, voucher replay, day 2) and `node scripts/test-reconcile.mjs` (crash recovery: a lost submit response is confirmed from the ledger, a create past its LastLedgerSequence is marked failed, one still in its window stays pending, and a donor with an unresolved create cannot start another).

CLI equivalents: `node scripts/p0-escrow-spike.mjs` (RLUSD escrow create / finish / expire / cancel) and `node scripts/p1-flow.mjs` (all four layers, headless).

## Architecture

```
 fixtures/ + Open-Meteo ──► src/intelligence.mjs ──► scores, allocation, entitlements
                                                         │
 mock registry ──► server.mjs ──► src/relief.mjs ────────┼──► XRPL Testnet
   (dashboard, hub)    │          Credentials             │     CredentialCreate/Accept
                       │          per-donor TokenEscrow   │     EscrowCreate (RLUSD, Condition, CancelAfter, Memos)
                       │          authorization service   │     EscrowFinish (after on-ledger credential check)
                       │          keeper                  │     EscrowCancel (anyone, after expiry)
                       └─ data/ (escrow vault: fulfillments, never exposed by the API)
```

| Account | Role |
|---|---|
| donorA, donorB | National Fund and International Fund: each funds its own escrows, so reversion goes back to it |
| gov | mock municipality, issues and revokes Credentials |
| hub | authorized relief hub: PaperClaim redemption and the keeper |
| benA, benB, benC | SYN-0001 (connected), SYN-0002 (no phone, custodial), SYN-0003 (never claims) |

### What is on the ledger and what is not

| On XRPL (enforced by the protocol) | Off-chain (minimal, documented) |
|---|---|
| Funds locked per donor × resident (TokenEscrow, RLUSD) | Scoring and allocation (deterministic rules, `heat-v1`) |
| Release requires the crypto-condition fulfillment | The fulfillment vault, released only after the credential check |
| Eligibility credentials, their issuer, acceptance and expiry | Mock registry lookup that decides whether to issue a credential |
| Deadline: no release after `CancelAfter`, cancel allowed for anyone | Keeper that submits `EscrowCancel` (anyone could) |
| Memo trail: donor, mesh, programme, rule version | Voucher single-use register at the hub |

## Assumptions

- XRPL Testnet only. RLUSD issuer `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG` has `allowTrustLineLocking`, and `TokenEscrow` and `Credentials` are enabled (verified 2026-12-10).
- All identities are synthetic (`fixtures/registry.json`). Nothing personal goes on the ledger: memos carry mock IDs and mesh IDs only.
- Weather is a replay of a past heat day, because the hackathon runs in December. Mesh attributes and reports are synthetic.
- Amounts are demo-scale (5 / 3 / 2 RLUSD), and claim windows are shortened (2 to 10 minutes instead of days) so expiry can be shown live.
- Disconnected residents have custodial accounts operated by the relief hub. In this PoC the server also signs their CredentialAccept.

## Threat model

| Threat | Mitigation in the PoC | What a real deployment needs |
|---|---|---|
| Ineligible person claims | Release only after the authorization service reads the required credentials from one validated ledger. Out-of-zone applicants are refused credentials | Real registry and KYC integration; multiple credential issuers (municipality + NGO) |
| Fulfillment leak (anyone with it can finish) | Fulfillments live only in the server vault (file mode 600) and are never returned by the API. The escrow destination is fixed, so a leak cannot redirect funds, only release them early to the right person | HSM or KMS for the vault, per-escrow access logs, or a ledger-native credential gate when available |
| Voucher theft or copying | The QR holds only a claim ID; redemption needs the hub key; a voucher releases only the escrows it was issued for and becomes single use once they are settled (a partial failure can be retried); ID check at the hub; payout goes to the resident's custodial account, never to the bearer | Signed vouchers with a hub-specific allowance, offline used-list sync, photo-ID binding |
| Double claim across hubs while offline | PoC hubs are online | Per-hub issuance quotas, local used-lists, reconciliation when connectivity returns |
| Compromised hub or keeper key | The keeper can only cancel expired escrows (funds go back to the donor); the hub can only finish towards the fixed destination | Hub credential (`RELIEF_HUB`) plus DepositAuth on custodial accounts, multisig for hubs, key rotation |
| Scoring manipulation (fake posts) | Source weighting, duplicate removal, confidence shown separately, deterministic versioned rules | Signed data sources (Wellbian Labs signs readings at source), anomaly review, human sign-off before allocation |
| Donor funds commingled | Each donor's escrows are created from its own account, so reversion is automatic per donor | Same, plus a public per-donor report |
| Seeds in the repo | `.env` and `data/` are gitignored; Docker keeps them in a volume | Custody service, no hot keys on app servers |

## Real deployment needs

Real ID and registry integration and real credential issuers; mainnet RLUSD with issuer approval; custody for disconnected residents (regulated agent or hub); signed hyper-local weather (Wellbian Labs) instead of a replay; a proper vault and HSM; the hub network with quotas and offline reconciliation; privacy review (no personal data on-chain is already the rule); and an appeal process, because no automated score should be able to deny aid on its own.

## Verification log (Testnet, 2026-12-10)

- **P0**: RLUSD EscrowCreate → EscrowFinish ([create](https://testnet.xrpl.org/transactions/90B2356B370ACD90974C6F238A62B589B3D04E21FD023FF296320DAE763E7D73), [finish](https://testnet.xrpl.org/transactions/5DCE1B6804484CFF1F6A0B147CC25B815DC71B4383612D2E1B1CCADF948E6A60)) and EscrowCreate → expiry → EscrowCancel ([create](https://testnet.xrpl.org/transactions/7287163CA020D764A38AA95DF78F61269BE168066D57010515E120836FFC7577), [cancel](https://testnet.xrpl.org/transactions/6384BDA392F4F4576142E0C0F551148ACF3D21AFEB9A1103713CCCBD7FE98EF2)).
- **P1** (`scripts/p1-flow.mjs`): credentials, two donors' escrows to one resident, hub redemption, a denied top-up (missing credential), a late claim rejected with `tecNO_PERMISSION`, and keeper reversion per donor. All balances matched the expected values.
- **Second-model review** (Codex) on each PR; all findings fixed and re-verified on Testnet (e.g. voucher bound to its own escrows, hub key, claim ownership check, single-ledger credential checks, persist-before-submit, resilient keeper).
- **Docker**: `docker compose up --build` on an empty volume bootstrapped fresh wallets, RLUSD and the server in about a minute; smoke-tested credentials, escrows and claims.
- **App**: full click path through the API. donorA 80 → 66 (5 + 5 released, 5 reverted, 2 + 2 day-2 tranches locked), donorB 80 → 77, voucher replay and an unknown claim ID rejected, applicant outside the zones rejected.

## Docs

- [docs/scoring.md](docs/scoring.md): scoring and allocation method
- [docs/design.md](docs/design.md): product design (JA)
- [docs/hackathon-brief.md](docs/hackathon-brief.md): challenge, judging signals, submission rules
