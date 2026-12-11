# Hackathon brief (our notes)

Summary of the BCK26 XRPL Hackathon opening slides (shared by the organizers in the participant Drive, 2026-12-09) and the event page, written in our own words. The original PDFs are kept locally under `refs/` and are not committed.

## Challenge

Disaster Relief Disbursement with Time-Bound Aid: make relief money programmable, expiring and auditable on the XRP Ledger, settled in RLUSD, targeted by an AI damage oracle plus a mock government identity check.

Failure modes the PoC must answer:

| Failure | What our PoC must show |
|---|---|
| Speed | Rules release money in minutes, not after a manual approval chain |
| Targeting / leakage | Eligibility resolved against a (mock) victim database before money moves |
| Donor opacity | Each donor can follow its own funds to the recipient even when stacked on one person |
| Idle capital | Unclaimed allocations expire and return to the pool or donor |

## Required layers (all four, depth in one does not excuse a missing one)

1. Verified eligibility - damage score + identity check (Credentials / DID)
2. Programmable disbursement - programme rules release RLUSD (Escrow)
3. Layered donor flows - separate escrows per donor, memos, own rule and trail per donor
4. Expiry and reversion - CancelAfter + EscrowCancel

Out of scope: real KYC / personal data, live government ID systems, mainnet RLUSD.

AI oracle expectations: document data sources and the scoring method; judges will ask why a zone was flagged. Published assessments, pre-computed layers or synthetic feeds are fine.

## Heatwave track (our demo case; the pitch frames it as partial blackouts in any disaster)

A known vulnerable group, small payouts, claim windows of days, reversion at scale.

## Judging signals

- Feature coverage with minimum reliance on off-chain logic
- One-sentence test: which XRPL primitive does work a conventional payment system cannot do as well
- No database clones (would work equally well on a DB = marked down)
- Easy deployment (VM / container) gets special consideration

## Submission

- Deadline: 11 Dec 23:59 JST, repo link shared by email (one link per team; the jury reviews everything from the repo)
- Demo video in the repo: 3-5 minutes, all four layers and at least one live expiry + reversion, file under 100 MB
- README with how to run, plus a short note: assumptions, threat model, what a real deployment needs
- Pitches: 12 Dec 11:00 (10 shortlisted teams), awards 12:50

## Technical notes from the primer

- Testnet RLUSD issuer `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG`; escrow of a token needs the issuer's Allow Trust Line Locking (verified on: see README).
- An expired escrow does not return by itself; someone must submit EscrowCancel (any account can).
- Ledger time counts from 2000-01-01. Reserve: 1 XRP per account + 0.2 XRP per object.
- Keep seeds out of the repo.
- AI Starter Kit: xrpl.org/resources/dev-tools/ai-tools. x402 on XRPL via the t54 Testnet facilitator (optional, agent pay-per-request).
- Resources hub: https://xrpasia.org/bck26-hackathon

## Data partner: Wellbian Labs

Hyper-local weather: 50 m grid, updated every 10 minutes and corrected with live observations, wind computed in 3D between buildings. Direction: readings signed at source, anchored on-chain, paid per request by agents over XRPL. Today they show a Tokyo weather twin and live quake bulletins; on-chain proofs and payments are "building next". Their Q&A offered API access to hackathon teams (ask the mentors).

## Mentors

Rafik Hadfi (Kyoto University), Sabrina Tachdjian and Divgun (XRP Asia), Wellbian Labs. Mentor hours Dec 10 and 11.
