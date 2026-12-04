import { describe, expect, it } from 'vitest';
import { sha256Hex } from './sha256';
import {
  ADVERSARIAL_VECTORS,
  DEFAULT_ADMIN_ADDR,
  DEFAULT_ORACLE_1,
  DEFAULT_ORACLE_2,
  DEFAULT_ORACLE_3,
  DESK_ACTORS,
  MAX_INT64_BIGINT,
  OptionVaultEngine,
  computeBreakevenE4,
  computeMedianPriceE4,
  computeOptionPayoff,
  createSeededDeskVault,
  formatGnot,
  formatPriceE4,
  isValidGnoAddress,
  mulDivBigInt,
  mulDivInt64,
  optionTicker,
  runAdversarialVector,
} from './optionVaultEngine';

describe('SHA-256 FIPS 180-4 bit-exact parity', () => {
  it('matches standard NIST empty-string digest', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('matches standard NIST "abc" digest', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('matches multi-block 64+ byte message digest', () => {
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });
});

describe('128-bit overflow-safe MulDiv & pure payoff math', () => {
  it('computes 10^12 * 10^12 / 10^12 without int64 overflow', () => {
    const trillion = 1_000_000_000_000n;
    expect(mulDivBigInt(trillion, trillion, trillion)).toBe(trillion);
  });

  it('computes large floor division cleanly via 128-bit intermediate', () => {
    expect(mulDivBigInt(5_000_000_000_000n, 3_000_000_000_000n, 1_500_000_000_000n)).toBe(10_000_000_000_000n);
  });

  it('returns 0 when either operand is 0', () => {
    expect(mulDivInt64(0, 999999, 17)).toBe(0);
    expect(mulDivInt64(999999, 0, 17)).toBe(0);
  });

  it('throws on zero denominator, negative operand, or int64 overflow', () => {
    expect(() => mulDivInt64(10, 10, 0)).toThrow('positive denominator');
    expect(() => mulDivInt64(-5, 10, 2)).toThrow('non-negative');
    expect(() => mulDivBigInt(MAX_INT64_BIGINT, 2n, 1n)).toThrow('overflows int64');
  });

  it('computes exact Call OTM payoff (0 buyer, full writer residual)', () => {
    const res = computeOptionPayoff(true, 25000, 5000, 200, 24999);
    expect(res.buyerPayoffUgnot).toBe(0);
    expect(res.writerResidualUgnot).toBe(1_000_000);
    expect(res.buyerPayoffUgnot + res.writerResidualUgnot).toBe(res.maxCollateralUgnot);
  });

  it('computes exact Call partial ITM payoff with 0 ugnot discrepancy', () => {
    const res = computeOptionPayoff(true, 25000, 5000, 200, 27700);
    expect(res.buyerPayoffUgnot).toBe(540_000);
    expect(res.writerResidualUgnot).toBe(460_000);
    expect(res.buyerPayoffUgnot + res.writerResidualUgnot).toBe(1_000_000);
  });

  it('clamps Call payoff strictly at capSpreadE4 when settle exceeds strike + cap', () => {
    const res = computeOptionPayoff(true, 25000, 5000, 200, 95000);
    expect(res.clampedSpreadE4).toBe(5000);
    expect(res.buyerPayoffUgnot).toBe(1_000_000);
    expect(res.writerResidualUgnot).toBe(0);
  });

  it('computes exact Put OTM payoff when settle >= strike', () => {
    const res = computeOptionPayoff(false, 80000, 20000, 50, 80000);
    expect(res.buyerPayoffUgnot).toBe(0);
    expect(res.writerResidualUgnot).toBe(1_000_000);
  });

  it('computes exact Put partial ITM payoff', () => {
    const res = computeOptionPayoff(false, 80000, 20000, 50, 68200);
    expect(res.buyerPayoffUgnot).toBe(590_000);
    expect(res.writerResidualUgnot).toBe(410_000);
    expect(res.buyerPayoffUgnot + res.writerResidualUgnot).toBe(1_000_000);
  });

  it('clamps Put payoff strictly at capSpreadE4 when price drops below floor', () => {
    const res = computeOptionPayoff(false, 80000, 20000, 50, 10000);
    expect(res.clampedSpreadE4).toBe(20000);
    expect(res.buyerPayoffUgnot).toBe(1_000_000);
    expect(res.writerResidualUgnot).toBe(0);
  });

  it('rejects Put where capSpreadE4 exceeds strikeE4', () => {
    expect(() => computeOptionPayoff(false, 50000, 60000, 10, 30000)).toThrow('cannot exceed strikeE4');
  });

  it('computes breakeven accurately for Call and Put', () => {
    expect(computeBreakevenE4({ isCall: true, strikeE4: 25000, premiumUgnot: 180000, notionalUnits: 200 })).toBe(25900);
    expect(computeBreakevenE4({ isCall: false, strikeE4: 80000, premiumUgnot: 140000, notionalUnits: 50 })).toBe(77200);
  });
});

describe('2-of-3 Median Oracle outlier resistance', () => {
  it('completely discards a high rogue outlier from 3 quotes', () => {
    expect(computeMedianPriceE4([27500, 999999, 27700])).toBe(27700);
  });

  it('completely discards a low rogue outlier from 3 quotes', () => {
    expect(computeMedianPriceE4([1, 27700, 27500])).toBe(27500);
  });

  it('computes exact floor midpoint for 2 oracle quotes regardless of order', () => {
    expect(computeMedianPriceE4([68400, 68000])).toBe(68200);
    expect(computeMedianPriceE4([68001, 68000])).toBe(68000);
  });

  it('rejects 1 quote, 4 quotes, or non-positive quotes', () => {
    expect(() => computeMedianPriceE4([27500])).toThrow('2 or 3');
    expect(() => computeMedianPriceE4([1, 2, 3, 4])).toThrow('2 or 3');
    expect(() => computeMedianPriceE4([27500, 0])).toThrow('positive');
  });
});

describe('OptionVaultEngine full lifecycle & strict 4-bucket conservation', () => {
  it('validates WriteOption bounds, symbol, collateral, and premium constraints', () => {
    const v = new OptionVaultEngine(1000);
    expect(() =>
      v.writeOption({
        caller: DESK_ACTORS.writerAlpha.addr,
        isCall: true,
        assetSymbol: 'GNOT/USD',
        strikeE4: 25000,
        capSpreadE4: 5000,
        notionalUnits: 200,
        premiumUgnot: 180000,
        expiryHeight: 1020,
        settlementWindowBlocks: 15,
        attachedUgnot: 999999,
      }),
    ).toThrow('exact maxCollateralUgnot');

    expect(() =>
      v.writeOption({
        caller: DESK_ACTORS.writerAlpha.addr,
        isCall: true,
        assetSymbol: 'GNOT/USD',
        strikeE4: 25000,
        capSpreadE4: 5000,
        notionalUnits: 200,
        premiumUgnot: 1000000, // premium == maxCollateral invalid
        expiryHeight: 1020,
        settlementWindowBlocks: 15,
        attachedUgnot: 1000000,
      }),
    ).toThrow('strictly between 0 and maxCollateralUgnot');

    expect(() =>
      v.writeOption({
        caller: DESK_ACTORS.writerAlpha.addr,
        isCall: true,
        assetSymbol: 'BAD SYMBOL!',
        strikeE4: 25000,
        capSpreadE4: 5000,
        notionalUnits: 200,
        premiumUgnot: 180000,
        expiryHeight: 1020,
        settlementWindowBlocks: 15,
        attachedUgnot: 1000000,
      }),
    ).toThrow('invalid characters');

    expect(() =>
      v.writeOption({
        caller: DESK_ACTORS.writerAlpha.addr,
        isCall: true,
        assetSymbol: 'GNOT/USD',
        strikeE4: 25000,
        capSpreadE4: 5000,
        notionalUnits: 200,
        premiumUgnot: 180000,
        expiryHeight: 1000, // not strictly > current height
        settlementWindowBlocks: 15,
        attachedUgnot: 1000000,
      }),
    ).toThrow('strictly greater');

    expect(() =>
      v.writeOption({
        caller: DESK_ACTORS.writerAlpha.addr,
        isCall: true,
        assetSymbol: 'GNOT/USD',
        strikeE4: 25000,
        capSpreadE4: 5000,
        notionalUnits: 200,
        premiumUgnot: 180000,
        expiryHeight: 1020,
        settlementWindowBlocks: 4, // < 5 min
        attachedUgnot: 1000000,
      }),
    ).toThrow('between 5 and 10000');

    expect(v.getStats().conservationDiscrepancy).toBe(0);
  });

  it('executes Call write -> buy (writer premium immediate credit) -> 3-oracle median -> ITM settle -> CEI claim', () => {
    const v = new OptionVaultEngine(5000);
    const opt = v.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'GNOT/USD',
      strikeE4: 25000,
      capSpreadE4: 5000,
      notionalUnits: 200,
      premiumUgnot: 180000,
      expiryHeight: 5020,
      settlementWindowBlocks: 15,
      attachedUgnot: 1000000,
    });
    expect(opt.status).toBe('OPEN');

    // Writer cannot self-buy
    expect(() => v.buyOption(DESK_ACTORS.writerAlpha.addr, opt.id, 180000)).toThrow('cannot buy own option');
    // Wrong premium rejected
    expect(() => v.buyOption(DESK_ACTORS.buyerNova.addr, opt.id, 179999)).toThrow('exact premiumUgnot');

    // Buyer buys option
    const live = v.buyOption(DESK_ACTORS.buyerNova.addr, opt.id, 180000);
    expect(live.status).toBe('LIVE');
    expect(v.getClaimable(DESK_ACTORS.writerAlpha.addr)).toBe(180000);
    expect(v.getStats().totalDepositedUgnot).toBe(1180000);
    expect(v.getStats().conservationDiscrepancy).toBe(0);

    // Advance to expiry
    v.advanceBlocks(20);
    expect(v.submitOraclePrice(DEFAULT_ORACLE_1, opt.id, 27500)).toBe(1);
    expect(v.submitOraclePrice(DEFAULT_ORACLE_2, opt.id, 999999)).toBe(2);
    expect(v.submitOraclePrice(DEFAULT_ORACLE_3, opt.id, 27700)).toBe(3);

    const settled = v.settleOption(DESK_ACTORS.outsider.addr, opt.id);
    expect(settled.status).toBe('SETTLED_ITM');
    expect(settled.medianPriceE4).toBe(27700);
    expect(settled.buyerPayoffUgnot).toBe(540000);
    expect(settled.writerResidualUgnot).toBe(460000);

    // Double settle reverts
    expect(() => v.settleOption(DESK_ACTORS.outsider.addr, opt.id)).toThrow('only LIVE options');

    // Both claim cleanly via CEI
    expect(v.claim(DESK_ACTORS.buyerNova.addr)).toBe(540000);
    expect(v.claim(DESK_ACTORS.writerAlpha.addr)).toBe(640000); // 180k premium + 460k residual
    expect(() => v.claim(DESK_ACTORS.buyerNova.addr)).toThrow('no claimable ugnot balance');

    const finalStats = v.getStats();
    expect(finalStats.lockedCollateralUgnot).toBe(0);
    expect(finalStats.claimableUgnot).toBe(0);
    expect(finalStats.claimedUgnot).toBe(1180000);
    expect(finalStats.totalDepositedUgnot).toBe(1180000);
    expect(finalStats.conservationDiscrepancy).toBe(0);
  });

  it('settles Call OTM cleanly with 0 buyer payoff and 100% writer collateral return', () => {
    const v = new OptionVaultEngine(6000);
    const opt = v.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'GNOT/USD',
      strikeE4: 25000,
      capSpreadE4: 5000,
      notionalUnits: 200,
      premiumUgnot: 150000,
      expiryHeight: 6010,
      settlementWindowBlocks: 10,
      attachedUgnot: 1000000,
    });
    v.buyOption(DESK_ACTORS.buyerNova.addr, opt.id, 150000);
    v.advanceBlocks(10);
    v.submitOraclePrice(DEFAULT_ORACLE_1, opt.id, 24000);
    v.submitOraclePrice(DEFAULT_ORACLE_2, opt.id, 24500);
    const settled = v.settleOption(DESK_ACTORS.writerAlpha.addr, opt.id);
    expect(settled.status).toBe('SETTLED_OTM');
    expect(settled.buyerPayoffUgnot).toBe(0);
    expect(settled.writerResidualUgnot).toBe(1000000);
    expect(v.getClaimable(DESK_ACTORS.buyerNova.addr)).toBe(0);
    expect(v.getClaimable(DESK_ACTORS.writerAlpha.addr)).toBe(1150000);
    expect(v.getStats().conservationDiscrepancy).toBe(0);
  });

  it('settles Put ITM, Put Capped-Max, and Put OTM accurately', () => {
    const v = new OptionVaultEngine(7000);
    const makePut = () =>
      v.writeOption({
        caller: DESK_ACTORS.writerBeta.addr,
        isCall: false,
        assetSymbol: 'ATOM/USD',
        strikeE4: 80000,
        capSpreadE4: 20000,
        notionalUnits: 50,
        premiumUgnot: 140000,
        expiryHeight: 7010,
        settlementWindowBlocks: 10,
        attachedUgnot: 1000000,
      });

    const p1 = makePut();
    const p2 = makePut();
    const p3 = makePut();
    for (const p of [p1, p2, p3]) v.buyOption(DESK_ACTORS.buyerNova.addr, p.id, 140000);
    v.advanceBlocks(10);

    // p1 ITM (median 68200)
    v.submitOraclePrice(DEFAULT_ORACLE_1, p1.id, 68000);
    v.submitOraclePrice(DEFAULT_ORACLE_3, p1.id, 68400);
    const s1 = v.settleOption(DESK_ACTORS.outsider.addr, p1.id);
    expect(s1.status).toBe('SETTLED_ITM');
    expect(s1.buyerPayoffUgnot).toBe(590000);
    expect(s1.writerResidualUgnot).toBe(410000);

    // p2 Capped-Max (median 46000)
    v.submitOraclePrice(DEFAULT_ORACLE_1, p2.id, 45000);
    v.submitOraclePrice(DEFAULT_ORACLE_2, p2.id, 46000);
    v.submitOraclePrice(DEFAULT_ORACLE_3, p2.id, 99000);
    const s2 = v.settleOption(DESK_ACTORS.outsider.addr, p2.id);
    expect(s2.buyerPayoffUgnot).toBe(1000000);
    expect(s2.writerResidualUgnot).toBe(0);

    // p3 OTM (median 85500)
    v.submitOraclePrice(DEFAULT_ORACLE_1, p3.id, 85000);
    v.submitOraclePrice(DEFAULT_ORACLE_2, p3.id, 86000);
    const s3 = v.settleOption(DESK_ACTORS.outsider.addr, p3.id);
    expect(s3.status).toBe('SETTLED_OTM');
    expect(s3.buyerPayoffUgnot).toBe(0);
    expect(s3.writerResidualUgnot).toBe(1000000);

    expect(v.getStats().conservationDiscrepancy).toBe(0);
  });

  it('handles CancelUnfilled authorization and prevents purchasing cancelled options', () => {
    const v = new OptionVaultEngine(8000);
    const opt = v.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'GNOT/USD',
      strikeE4: 20000,
      capSpreadE4: 5000,
      notionalUnits: 100,
      premiumUgnot: 75000,
      expiryHeight: 8020,
      settlementWindowBlocks: 10,
      attachedUgnot: 500000,
    });

    expect(() => v.cancelUnfilled(DESK_ACTORS.outsider.addr, opt.id)).toThrow('only the option writer');
    expect(v.cancelUnfilled(DESK_ACTORS.writerAlpha.addr, opt.id)).toBe(500000);
    expect(v.getOption(opt.id).status).toBe('CANCELLED');
    expect(v.getClaimable(DESK_ACTORS.writerAlpha.addr)).toBe(500000);
    expect(() => v.buyOption(DESK_ACTORS.buyerNova.addr, opt.id, 75000)).toThrow('not open for purchase');
    expect(v.getStats().conservationDiscrepancy).toBe(0);
  });

  it('routes settlement payoff to secondary transferee after TransferOption before expiry', () => {
    const v = new OptionVaultEngine(9000);
    const opt = v.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'GNOT/USD',
      strikeE4: 20000,
      capSpreadE4: 5000,
      notionalUnits: 100,
      premiumUgnot: 75000,
      expiryHeight: 9020,
      settlementWindowBlocks: 10,
      attachedUgnot: 500000,
    });
    v.buyOption(DESK_ACTORS.buyerNova.addr, opt.id, 75000);

    expect(() => v.transferOption(DESK_ACTORS.outsider.addr, opt.id, DESK_ACTORS.buyerVega.addr)).toThrow('only current option buyer');
    expect(() => v.transferOption(DESK_ACTORS.buyerNova.addr, opt.id, DESK_ACTORS.writerAlpha.addr)).toThrow('back to writer');
    expect(() => v.transferOption(DESK_ACTORS.buyerNova.addr, opt.id, DESK_ACTORS.buyerNova.addr)).toThrow('differ from current buyer');

    const transferred = v.transferOption(DESK_ACTORS.buyerNova.addr, opt.id, DESK_ACTORS.buyerVega.addr);
    expect(transferred.buyer).toBe(DESK_ACTORS.buyerVega.addr);
    expect(transferred.transferCount).toBe(1);

    v.advanceBlocks(20);
    expect(() => v.transferOption(DESK_ACTORS.buyerVega.addr, opt.id, DESK_ACTORS.buyerNova.addr)).toThrow('at or after expiryHeight');

    v.submitOraclePrice(DEFAULT_ORACLE_1, opt.id, 23000);
    v.submitOraclePrice(DEFAULT_ORACLE_2, opt.id, 23000);
    v.settleOption(DESK_ACTORS.buyerVega.addr, opt.id);

    expect(v.getClaimable(DESK_ACTORS.buyerNova.addr)).toBe(0);
    expect(v.getClaimable(DESK_ACTORS.buyerVega.addr)).toBe(300000);
    expect(v.getStats().conservationDiscrepancy).toBe(0);
  });

  it('enforces premature/stale oracle guards, duplicate quote rejection, and EXPIRED_ORACLE_REFUND', () => {
    const v = new OptionVaultEngine(10000);
    const opt = v.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'ETH/USD',
      strikeE4: 30000000,
      capSpreadE4: 600000,
      notionalUnits: 1,
      premiumUgnot: 90000,
      expiryHeight: 10010,
      settlementWindowBlocks: 8,
      attachedUgnot: 600000,
    });
    v.buyOption(DESK_ACTORS.buyerNova.addr, opt.id, 90000);

    expect(() => v.submitOraclePrice(DEFAULT_ORACLE_1, opt.id, 31000000)).toThrow('before expiryHeight');
    expect(() => v.settleOption(DESK_ACTORS.buyerNova.addr, opt.id)).toThrow('before expiryHeight');

    v.advanceBlocks(10); // #10010
    expect(() => v.submitOraclePrice(DESK_ACTORS.outsider.addr, opt.id, 31000000)).toThrow('authorized 3-oracle quorum');
    v.submitOraclePrice(DEFAULT_ORACLE_1, opt.id, 31000000);
    expect(() => v.submitOraclePrice(DEFAULT_ORACLE_1, opt.id, 31050000)).toThrow('already submitted');
    expect(() => v.settleOption(DESK_ACTORS.writerAlpha.addr, opt.id)).toThrow('awaiting 2-of-3 oracle quorum');

    v.advanceBlocks(9); // #10019 > deadline #10018
    expect(() => v.submitOraclePrice(DEFAULT_ORACLE_2, opt.id, 31000000)).toThrow('settlement window has closed');

    const refunded = v.settleOption(DESK_ACTORS.outsider.addr, opt.id);
    expect(refunded.status).toBe('EXPIRED_ORACLE_REFUND');
    expect(refunded.writerResidualUgnot).toBe(600000);
    expect(v.getClaimable(DESK_ACTORS.writerAlpha.addr)).toBe(690000); // 90k premium + 600k refund
    expect(v.getStats().expiredRefundCount).toBe(1);
    expect(v.getStats().conservationDiscrepancy).toBe(0);
  });

  it('protects live options via immutable creation-time oracle snapshot when admin rotates quorum', () => {
    const v = new OptionVaultEngine(11000);
    expect(() =>
      v.setOracleQuorum(
        DESK_ACTORS.outsider.addr,
        DESK_ACTORS.writerBeta.addr,
        DESK_ACTORS.buyerVega.addr,
        DESK_ACTORS.outsider.addr,
      ),
    ).toThrow('only vault admin');

    expect(() =>
      v.setOracleQuorum(
        DEFAULT_ADMIN_ADDR,
        DESK_ACTORS.writerBeta.addr,
        DESK_ACTORS.writerBeta.addr,
        DESK_ACTORS.outsider.addr,
      ),
    ).toThrow('must be distinct');

    const opt1 = v.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'GNOT/USD',
      strikeE4: 20000,
      capSpreadE4: 5000,
      notionalUnits: 100,
      premiumUgnot: 50000,
      expiryHeight: 11010,
      settlementWindowBlocks: 10,
      attachedUgnot: 500000,
    });
    v.buyOption(DESK_ACTORS.buyerNova.addr, opt1.id, 50000);

    // Admin rotates default quorum
    v.setOracleQuorum(
      DEFAULT_ADMIN_ADDR,
      DESK_ACTORS.writerBeta.addr,
      DESK_ACTORS.buyerVega.addr,
      DESK_ACTORS.outsider.addr,
    );

    const opt2 = v.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'GNOT/USD',
      strikeE4: 20000,
      capSpreadE4: 5000,
      notionalUnits: 100,
      premiumUgnot: 50000,
      expiryHeight: 11010,
      settlementWindowBlocks: 10,
      attachedUgnot: 500000,
    });
    v.buyOption(DESK_ACTORS.buyerNova.addr, opt2.id, 50000);

    v.advanceBlocks(10);
    // opt1 rejects new oracle
    expect(() => v.submitOraclePrice(DESK_ACTORS.writerBeta.addr, opt1.id, 22000)).toThrow('authorized 3-oracle quorum');
    // opt2 accepts new quorum
    v.submitOraclePrice(DESK_ACTORS.writerBeta.addr, opt2.id, 22000);
    v.submitOraclePrice(DESK_ACTORS.buyerVega.addr, opt2.id, 22000);
    expect(v.settleOption(DESK_ACTORS.buyerNova.addr, opt2.id).status).toBe('SETTLED_ITM');
  });

  it('maintains contiguous SHA-256 hash-chained audit ledger across seeded desk', () => {
    const v = createSeededDeskVault();
    const audits = v.listAudits().reverse(); // oldest -> newest
    expect(audits.length).toBeGreaterThanOrEqual(10);
    for (let i = 1; i < audits.length; i++) {
      expect(audits[i].prevDigest).toBe(audits[i - 1].digest);
    }
    expect(v.getStats().latestAuditDigest).toBe(audits[audits.length - 1].digest);
    expect(v.getStats().conservationDiscrepancy).toBe(0);
  });

  it('renders all Gnoweb routes and valid JSON stats/options', () => {
    const v = createSeededDeskVault();
    expect(v.render('')).toContain('OptionVault');
    expect(v.render('')).toContain('Δ = 0 ugnot');
    expect(v.render('option/2')).toContain('Option #2');
    expect(v.render('option/999')).toContain('Not Found');
    expect(v.render('oracles')).toContain(DEFAULT_ORACLE_1);
    expect(v.render('audit')).toContain('OPTION_WRITTEN');
    expect(v.render('safety')).toContain('100% Capped Payoff Collateralization');
    expect(v.render('invalid-path')).toContain('Unknown Route');

    const statsParsed = JSON.parse(v.getStatsJSON());
    expect(statsParsed.conservationDiscrepancy).toBe(0);
    expect(statsParsed.optionCount).toBe(4);

    const optParsed = JSON.parse(v.getOptionJSON(2));
    expect(optParsed.assetSymbol).toBe('GNOT/USD');
    expect(optParsed.maxCollateralUgnot).toBe(1000000);
  });

  it('formats prices, GNOT amounts, tickers, and validates Gno bech32 addresses', () => {
    expect(formatPriceE4(25000)).toBe('$2.5000');
    expect(formatPriceE4(30380000)).toBe('$3,038.0000');
    expect(formatPriceE4(0)).toBe('$0.0000');
    expect(formatGnot(1_180_000)).toBe('1.1800 GNOT');
    expect(formatGnot(-180_000)).toBe('-0.1800 GNOT');
    expect(
      optionTicker({ id: 2, assetSymbol: 'GNOT/USD', isCall: true, strikeE4: 25000, capSpreadE4: 5000 }),
    ).toBe('GNOT-C-2.50-CAP0.50-#2');
    expect(isValidGnoAddress(DEFAULT_ADMIN_ADDR)).toBe(true);
    expect(isValidGnoAddress('not-an-address')).toBe(false);
  });
});

describe('6-Vector Adversarial Safety Lab', () => {
  for (const vec of ADVERSARIAL_VECTORS) {
    it(`neutralizes vector: ${vec.id}`, () => {
      const res = runAdversarialVector(vec.id);
      expect(res.passed).toBe(true);
      expect(res.conservationDiscrepancy).toBe(0);
    });
  }
});
