# DoraHacks Submission — OptionVault (Gnome Tavern Hackathon | Gno.land)

- **Project Name:** OptionVault
- **Tagline:** Deterministic 100%-Collateralized European Cash-Settled Covered Call & Put Option Vault on Gno.land (`gno = "0.9"`) with Capped Payoff Collateralization (zero liquidation / bad-debt risk), overflow-safe 128-bit `MulDivInt64`, immutable creation-time 2-of-3 Median Oracle settlement with outlier rejection and stale-block timeout refunds, pre-expiry secondary option transfers, strict 4-bucket global conservation (`0 ugnot discrepancy`), and CEI pull-claim withdrawals.
- **GitHub Repository:** `https://github.com/cocvn157/option-vault`
- **Live Interactive Workbench:** `https://cocvn157.github.io/option-vault/`
- **Demo Video (MP4):** `https://cdn.jsdelivr.net/gh/cocvn157/option-vault@media/option-vault-demo.mp4`
- **Gno.land Realm Path (`onyx-1`):** `gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault`
- **Builder Key:** `g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4` (`tavern-builder` / `@cocvn157`)
- **License:** MIT (`2026 Luu Quoc Trung (@cocvn157)`)

---

## Problem & Architecture

On-chain derivatives protocols routinely fail under volatility because under-collateralized margin vaults depend on keeper liquidations, single-oracle feeds can be manipulated at expiry, and rounding dust breaks contract accounting.

**OptionVault** eliminates all three failure modes deterministically in pure Gno v0.9 (`realm/optionvault/optionvault.gno`):

1. **100% Capped Payoff Collateralization (`WriteOption`)**:
   - Every European Call or Put locks exact `maxCollateralUgnot = capSpreadE4 * notionalUnits` upfront (with `capSpreadE4 <= strikeE4` enforced on Puts).
   - Liquidation cascades, margin calls, and socialized insolvency are mathematically impossible.
2. **Primary Purchase, Unfilled Cancellation & Secondary Transfer (`BuyOption`, `CancelUnfilled`, `TransferOption`)**:
   - `BuyOption(id)` accepts exact `premiumUgnot` strictly before `expiryHeight` and credits the writer's CEI pull-claim balance immediately (blocking writer self-buy wash trades).
   - `CancelUnfilled(id)` returns 100% of locked collateral to the writer's pull-claim balance for unbought contracts.
   - `TransferOption(id, newBuyer)` transfers live buyer ownership before `expiryHeight`, routing final ITM payoffs to the current holder.
3. **2-of-3 Outlier-Resistant Median Oracle + Immutable Snapshot (`SubmitOraclePrice`, `SettleOption`)**:
   - Each option snapshots the vault's 3 authorized oracle addresses at write time so future `SetOracleQuorum` updates cannot affect active contracts.
   - Oracles submit `priceE4` quotes strictly inside `[expiryHeight, expiryHeight + settlementWindowBlocks]`.
   - With 3 reports, the exact middle value (`ComputeMedianPriceE4`) discards any single compromised outlier quote completely; with 2 reports, computes the overflow-safe floor midpoint.
   - If fewer than 2 oracles report before `SettlementDeadline`, `SettleOption` safely executes `EXPIRED_ORACLE_REFUND`, returning 100% of collateral to the writer cleanly.
4. **Zero-Discrepancy Payoff Split & 4-Bucket Global Conservation (`MulDivInt64`, `Claim`)**:
   - Settlement computes `buyerPayoff` via pure `int64` + 128-bit overflow-safe `MulDivInt64` and `writerResidual = maxCollateralUgnot - buyerPayoff`, guaranteeing `buyerPayoff + writerResidual == maxCollateralUgnot` (`0 ugnot discrepancy`).
   - Every state mutation asserts `LockedCollateral + Claimable + Claimed == TotalDeposited`, cross-checked against live AVL sums.
   - `Claim()` applies strict Checks-Effects-Interactions: zeroes the caller's claimable entry and verifies global conservation strictly before `banker.SendCoins`.
   - Native Gnoweb `Render(path)` (`/`, `option/<id>`, `oracles`, `audit`, `safety`), `GetStatsJSON()`, `GetOptionJSON(id)`, and SHA-256 hash-chained audit ledger.
5. **Verification & Institutional Derivatives Desk Workbench**:
   - Linux GitHub Actions CI building Gno `v1.8.0` and running `gno test -root-dir /tmp/gno -v .` inside `realm/optionvault`.
   - Quantitative Derivatives Desk Workbench (`src/`) featuring a 1:1 deterministic TypeScript mirror, bespoke **Interactive SVG European Capped Payoff & 2-of-3 Oracle Median Diagram** with live Settlement Price Scrubber and rejected-outlier badge, live `0 ugnot discrepancy` 4-bucket conservation bar, 6-vector Adversarial Safety Lab, live Gnoweb `Render(path)` preview, `80` Vitest tests, `tsc --noEmit` 0 errors, and Playwright Chrome QA (`1280×720` desktop & `390×844` mobile, `0` console errors, `0` page errors, `0` horizontal overflow).

---

## Exact `onyx-1` Deployment & Call Commands (`tavern-builder`)

```powershell
# 1. Deploy OptionVault Gno v0.9 realm to onyx-1
gnokey maketx addpkg `
  -pkgpath "gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault" `
  -pkgdir ".\realm\optionvault" `
  -max-deposit "50000000ugnot" `
  -gas-fee 100000ugnot -gas-wanted 9000000 `
  -chainid "onyx-1" -remote "https://rpc.onyx.testnets.gno.land:443" `
  tavern-builder
```

```powershell
# 2. Write a 100%-collateralized GNOT/USD Covered Call
# Strike $2.5000 (25000), Cap Spread $0.5000 (5000), Notional 200 -> 1,000,000 ugnot exact collateral
# Premium 180,000 ugnot, Expiry block #142820, Settlement Window 15 blocks
gnokey maketx call `
  -pkgpath "gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault" `
  -func "WriteOption" `
  -args "true" `
  -args "GNOT/USD" `
  -args "25000" `
  -args "5000" `
  -args "200" `
  -args "180000" `
  -args "142820" `
  -args "15" `
  -send "1000000ugnot" `
  -gas-fee 100000ugnot -gas-wanted 5000000 `
  -chainid "onyx-1" -remote "https://rpc.onyx.testnets.gno.land:443" `
  tavern-builder
```

```powershell
# 3. Purchase Option #1 before expiry (180,000 ugnot premium credited immediately to writer CEI balance)
gnokey maketx call `
  -pkgpath "gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault" `
  -func "BuyOption" `
  -args "1" `
  -send "180000ugnot" `
  -gas-fee 100000ugnot -gas-wanted 5000000 `
  -chainid "onyx-1" -remote "https://rpc.onyx.testnets.gno.land:443" `
  tavern-builder
```

```powershell
# 4. Optional: Transfer LIVE Option #1 to a new buyer strictly before expiryHeight
gnokey maketx call `
  -pkgpath "gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault" `
  -func "TransferOption" `
  -args "1" `
  -args "g14645zns72yy37kw6d2877v9xqjjlmhyvqzqsxs" `
  -gas-fee 100000ugnot -gas-wanted 4000000 `
  -chainid "onyx-1" -remote "https://rpc.onyx.testnets.gno.land:443" `
  tavern-builder
```

```powershell
# 5. Authorized oracle submits expiry price quote inside [expiryHeight, settlementDeadline]
gnokey maketx call `
  -pkgpath "gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault" `
  -func "SubmitOraclePrice" `
  -args "1" `
  -args "27700" `
  -gas-fee 100000ugnot -gas-wanted 4000000 `
  -chainid "onyx-1" -remote "https://rpc.onyx.testnets.gno.land:443" `
  tavern-builder
```

```powershell
# 6. Settle Option #1 at 2-of-3 median price (exact buyerPayoff + writerResidual == maxCollateralUgnot)
gnokey maketx call `
  -pkgpath "gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault" `
  -func "SettleOption" `
  -args "1" `
  -gas-fee 100000ugnot -gas-wanted 5000000 `
  -chainid "onyx-1" -remote "https://rpc.onyx.testnets.gno.land:443" `
  tavern-builder
```

```powershell
# 7. Withdraw accrued premiums, ITM payoffs, writer residuals, or timeout refunds via CEI Claim()
gnokey maketx call `
  -pkgpath "gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault" `
  -func "Claim" `
  -gas-fee 100000ugnot -gas-wanted 4000000 `
  -chainid "onyx-1" -remote "https://rpc.onyx.testnets.gno.land:443" `
  tavern-builder
```
