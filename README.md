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
