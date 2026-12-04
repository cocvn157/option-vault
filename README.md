# OptionVault — 100%-Collateralized European Capped Call & Put Option Vault on Gno.land

![OptionVault Derivatives Desk Workbench](demo/screenshot.png)

**Live Interactive Derivatives Desk:** https://cocvn157.github.io/option-vault/  
**HD Demo Video (1280×720 30fps):** https://cdn.jsdelivr.net/gh/cocvn157/option-vault@media/option-vault-demo.mp4  
**Gno.land Realm (`gno = "0.9"` / `onyx-1`):** `gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault`  
**Deployer Key:** `g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4` (`tavern-builder` / `@cocvn157`)

---

## Overview

**OptionVault** is a deterministic, **100%-collateralized European cash-settled Covered Call & Put Option Vault** written in pure Gno v0.9 (`realm/optionvault/optionvault.gno`) with zero liquidation cascades, zero socialized bad debt, and exact `0 ugnot` accounting discrepancy.

By capping option payoff width at `capSpreadE4` and requiring writers to lock `maxCollateralUgnot = capSpreadE4 * notionalUnits` upfront, solvency is guaranteed mathematically at mint time rather than relying on keeper liquidations or volatile margin auctions.

### Core Protocol Mechanics

1. **100% Capped Payoff Collateralization (`WriteOption`)**:
   - Writers specify `isCall`, `assetSymbol`, `strikeE4`, `capSpreadE4`, `notionalUnits`, `premiumUgnot`, `expiryHeight`, and `settlementWindowBlocks`, funding exact `maxCollateralUgnot = capSpreadE4 * notionalUnits` in `ugnot`.
   - Each option snapshots the active 3-oracle quorum at creation time so subsequent admin rotations cannot retroactively alter live contracts.
2. **Primary Orderbook Purchase (`BuyOption`) & Unfilled Cancellation (`CancelUnfilled`)**:
   - Buyers purchase `OPEN` contracts strictly before `expiryHeight` by attaching exact `premiumUgnot`, which is credited immediately to the writer's CEI pull-claim ledger.
   - Writers can cancel unbought `OPEN` contracts anytime via `CancelUnfilled(id)` to route locked collateral back to their pull-claim balance.
3. **Pre-Expiry Secondary Transfer (`TransferOption`)**:
   - Current buyers can transfer `LIVE` contracts to a new beneficiary strictly before `expiryHeight` (rejecting self-transfers and transfers back to the writer).
4. **Outlier-Resistant 2-of-3 Median Oracle Settlement (`SubmitOraclePrice`, `SettleOption`)**:
   - Authorized snapshotted oracles submit `priceE4` quotes strictly inside `[expiryHeight, expiryHeight + settlementWindowBlocks]` (stale-block protection).
   - With 3 quotes, `ComputeMedianPriceE4` selects the middle sorted quote — completely discarding any single compromised outlier quote.
   - With 2 quotes, computes the overflow-safe floor midpoint.
   - Settlement splits collateral via pure `int64` arithmetic backed by 128-bit overflow-safe `MulDivInt64`:
     - **Call:** `buyerPayoff = clamp(0, median - strike, capSpread) * notionalUnits`
     - **Put:** `buyerPayoff = clamp(0, strike - median, capSpread) * notionalUnits`
     - **Conservation Guarantee:** `buyerPayoff + writerResidual == maxCollateralUgnot` (`0 ugnot discrepancy`).
   - If fewer than 2 oracles report by `expiryHeight + settlementWindowBlocks`, `SettleOption` safely executes `EXPIRED_ORACLE_REFUND`, returning 100% of locked collateral to the writer.
5. **Strict 4-Bucket Global Conservation & CEI Pull-Claims (`Claim`)**:
   - Every single state mutation asserts:
     ```
     LockedCollateral + Claimable + Claimed == TotalDeposited   (Δ = 0 ugnot)
     ```
     cross-checked against live AVL tree sums.
   - `Claim()` commits zeroing of the caller's claimable ledger entry and re-asserts global conservation strictly before `banker.SendCoins`.
6. **Native Gnoweb `Render(path)` & Hash-Chained Audit Ledger**:
   - Routes: `/`, `option/<id>`, `oracles`, `audit`, `safety`, plus `GetStatsJSON()` and `GetOptionJSON(id)`.
   - Every mutation is linked into a SHA-256 hash-chained audit ledger (`auditsBySeq`).

---

## Repository Layout

```text
├── .github/workflows/gno-ci.yml      # Linux Gno v1.8.0 CI (`gno test -root-dir /tmp/gno -v .`)
├── realm/optionvault/
│   ├── gnomod.toml                   # gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault (gno 0.9)
│   ├── optionvault.gno               # Core European Capped Options realm + 128-bit MulDiv + Render()
│   └── optionvault_test.gno          # Comprehensive Gno v1.8.0 unit tests (Call/Put ITM/OTM/Cap, median, CEI)
├── src/
│   ├── engine/
│   │   ├── sha256.ts                 # Synchronous FIPS 180-4 SHA-256 matching Gno crypto/sha256
│   │   ├── optionVaultEngine.ts      # 1:1 deterministic TypeScript mirror + 6-vector Safety Lab
│   │   ├── optionVaultEngine.test.ts # Engine lifecycle & adversarial tests
│   │   └── optionVaultInvariants.test.ts # Payoff monotonicity, median permutation & portfolio stress tests
│   ├── components/
│   │   ├── PayoffDiagram.tsx         # Interactive SVG Capped Payoff & 2-of-3 Oracle Median Diagram
│   │   ├── ConservationBar.tsx       # Live 4-bucket conservation ledger bar
│   │   ├── SafetyLab.tsx             # 6-vector Adversarial Safety Lab UI
│   │   └── GnowebPreview.tsx         # Live Render(path) preview & gnokey onyx-1 CLI drawer
│   ├── App.tsx                       # Institutional Daylight Derivatives Desk Workbench
│   └── App.test.tsx                  # React Testing Library UI integration tests
├── demo/screenshot.png               # Desktop 1280×720 QA screenshot
├── DORAHACKS_SUBMISSION.md           # DoraHacks submission brief & exact onyx-1 gnokey commands
└── LICENSE                           # MIT
```

---

## Local Verification

```powershell
# TypeScript typecheck (0 errors)
npx.cmd tsc --noEmit

# Run full Vitest suite (80 deterministic unit, invariant & UI tests)
npx.cmd vitest run

# Production Vite bundle
npm.cmd run build
```

Gno v1.8.0 realm tests execute automatically on Linux in GitHub Actions (`.github/workflows/gno-ci.yml`):

```bash
cd realm/optionvault
gno test -root-dir /tmp/gno -v .
```

## License

MIT — Copyright (c) 2026 Luu Quoc Trung (`@cocvn157`).
