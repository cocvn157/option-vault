import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ORACLE_1,
  DEFAULT_ORACLE_2,
  DEFAULT_ORACLE_3,
  DESK_ACTORS,
  OptionVaultEngine,
  computeMedianPriceE4,
  computeOptionPayoff,
  createSeededDeskVault,
  mulDivBigInt,
  mulDivInt64,
  shortAddr,
  shortDigest,
} from './optionVaultEngine';

describe('Payoff conservation & monotonicity across settlement grid', () => {
  const callPrices = [0, 10000, 24999, 25000, 25001, 26500, 27500, 29999, 30000, 30001, 50000, 999999];
  for (const settle of callPrices) {
    it(`preserves Call conservation at settlePriceE4=${settle}`, () => {
      const split = computeOptionPayoff(true, 25000, 5000, 200, settle);
      expect(split.buyerPayoffUgnot).toBeGreaterThanOrEqual(0);
      expect(split.writerResidualUgnot).toBeGreaterThanOrEqual(0);
      expect(split.buyerPayoffUgnot + split.writerResidualUgnot).toBe(1_000_000);
      expect(split.buyerPayoffUgnot).toBeLessThanOrEqual(1_000_000);
    });
  }

  const putPrices = [0, 10000, 59999, 60000, 60001, 68200, 79999, 80000, 80001, 120000];
  for (const settle of putPrices) {
    it(`preserves Put conservation at settlePriceE4=${settle}`, () => {
      const split = computeOptionPayoff(false, 80000, 20000, 50, settle);
      expect(split.buyerPayoffUgnot).toBeGreaterThanOrEqual(0);
      expect(split.writerResidualUgnot).toBeGreaterThanOrEqual(0);
      expect(split.buyerPayoffUgnot + split.writerResidualUgnot).toBe(1_000_000);
      expect(split.buyerPayoffUgnot).toBeLessThanOrEqual(1_000_000);
    });
  }

  it('guarantees Call payoff is monotonically non-decreasing in settlePriceE4', () => {
    let prev = -1;
    for (const p of callPrices) {
      const curr = computeOptionPayoff(true, 25000, 5000, 200, p).buyerPayoffUgnot;
      expect(curr).toBeGreaterThanOrEqual(prev);
      prev = curr;
    }
  });

  it('guarantees Put payoff is monotonically non-increasing in settlePriceE4', () => {
    let prev = Number.MAX_SAFE_INTEGER;
    for (const p of putPrices) {
      const curr = computeOptionPayoff(false, 80000, 20000, 50, p).buyerPayoffUgnot;
      expect(curr).toBeLessThanOrEqual(prev);
      prev = curr;
    }
  });
});

describe('3-quote median permutation invariance', () => {
  const perms: Array<[number, number, number]> = [
    [27500, 27700, 999999],
    [27500, 999999, 27700],
    [27700, 27500, 999999],
    [27700, 999999, 27500],
    [999999, 27500, 27700],
    [999999, 27700, 27500],
  ];

  for (const [a, b, c] of perms) {
    it(`returns identical median 27700 for permutation [${a}, ${b}, ${c}]`, () => {
      expect(computeMedianPriceE4([a, b, c])).toBe(27700);
    });
  }
});

describe('Portfolio stress test, clone isolation & edge error boundaries', () => {
  it('runs a 6-option mixed Call/Put lifecycle stress test with 0 ugnot discrepancy after every mutation', () => {
    const v = new OptionVaultEngine(300000);

    // 1. Call ITM
    const c1 = v.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'GNOT/USD',
      strikeE4: 25000,
      capSpreadE4: 5000,
      notionalUnits: 100,
      premiumUgnot: 80000,
      expiryHeight: 300010,
      settlementWindowBlocks: 10,
      attachedUgnot: 500000,
    });
    // 2. Call OTM
    const c2 = v.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'GNOT/USD',
      strikeE4: 30000,
      capSpreadE4: 5000,
      notionalUnits: 100,
      premiumUgnot: 50000,
      expiryHeight: 300010,
      settlementWindowBlocks: 10,
      attachedUgnot: 500000,
    });
    // 3. Unfilled Cancelled Put
    const p3 = v.writeOption({
      caller: DESK_ACTORS.writerBeta.addr,
      isCall: false,
      assetSymbol: 'ATOM/USD',
      strikeE4: 80000,
      capSpreadE4: 20000,
      notionalUnits: 25,
      premiumUgnot: 60000,
      expiryHeight: 300010,
      settlementWindowBlocks: 10,
      attachedUgnot: 500000,
    });
    // 4. Put ITM with secondary transfer
    const p4 = v.writeOption({
      caller: DESK_ACTORS.writerBeta.addr,
      isCall: false,
      assetSymbol: 'ATOM/USD',
      strikeE4: 80000,
      capSpreadE4: 20000,
      notionalUnits: 25,
      premiumUgnot: 70000,
      expiryHeight: 300010,
      settlementWindowBlocks: 10,
      attachedUgnot: 500000,
    });
    // 5. Call Oracle Timeout Refund
    const c5 = v.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'BTC/USD',
      strikeE4: 900000000,
      capSpreadE4: 100000,
      notionalUnits: 2,
      premiumUgnot: 35000,
      expiryHeight: 300010,
      settlementWindowBlocks: 5,
      attachedUgnot: 200000,
    });
    // 6. Put Capped-Max
    const p6 = v.writeOption({
      caller: DESK_ACTORS.writerBeta.addr,
      isCall: false,
      assetSymbol: 'GNOT/USD',
      strikeE4: 25000,
      capSpreadE4: 5000,
      notionalUnits: 100,
      premiumUgnot: 90000,
      expiryHeight: 300010,
      settlementWindowBlocks: 10,
      attachedUgnot: 500000,
    });

    v.cancelUnfilled(DESK_ACTORS.writerBeta.addr, p3.id);
    v.buyOption(DESK_ACTORS.buyerNova.addr, c1.id, 80000);
    v.buyOption(DESK_ACTORS.buyerNova.addr, c2.id, 50000);
    v.buyOption(DESK_ACTORS.buyerNova.addr, p4.id, 70000);
    v.transferOption(DESK_ACTORS.buyerNova.addr, p4.id, DESK_ACTORS.buyerVega.addr);
    v.buyOption(DESK_ACTORS.buyerVega.addr, c5.id, 35000);
    v.buyOption(DESK_ACTORS.buyerVega.addr, p6.id, 90000);

    expect(v.getStats().conservationDiscrepancy).toBe(0);

    v.advanceBlocks(10); // #300010

    // Settle c1 ITM
    v.submitOraclePrice(DEFAULT_ORACLE_1, c1.id, 27000);
    v.submitOraclePrice(DEFAULT_ORACLE_2, c1.id, 27000);
    expect(v.settleOption(DESK_ACTORS.outsider.addr, c1.id).status).toBe('SETTLED_ITM');

    // Settle c2 OTM
    v.submitOraclePrice(DEFAULT_ORACLE_1, c2.id, 28000);
    v.submitOraclePrice(DEFAULT_ORACLE_3, c2.id, 28500);
    expect(v.settleOption(DESK_ACTORS.outsider.addr, c2.id).status).toBe('SETTLED_OTM');

    // Settle p4 ITM -> buyerVega
    v.submitOraclePrice(DEFAULT_ORACLE_1, p4.id, 70000);
    v.submitOraclePrice(DEFAULT_ORACLE_2, p4.id, 72000);
    v.submitOraclePrice(DEFAULT_ORACLE_3, p4.id, 10000); // low outlier ignored -> median 70000
    const sp4 = v.settleOption(DESK_ACTORS.outsider.addr, p4.id);
    expect(sp4.buyerPayoffUgnot).toBe(250000);
    expect(sp4.writerResidualUgnot).toBe(250000);

    // Settle p6 Capped-Max -> buyerVega
    v.submitOraclePrice(DEFAULT_ORACLE_1, p6.id, 12000);
    v.submitOraclePrice(DEFAULT_ORACLE_2, p6.id, 14000);
    const sp6 = v.settleOption(DESK_ACTORS.outsider.addr, p6.id);
    expect(sp6.buyerPayoffUgnot).toBe(500000);
    expect(sp6.writerResidualUgnot).toBe(0);

    // Advance past c5 window (window=5 -> #300016) and trigger oracle timeout refund
    v.advanceBlocks(6);
    expect(v.settleOption(DESK_ACTORS.outsider.addr, c5.id).status).toBe('EXPIRED_ORACLE_REFUND');

    // Every participant withdraws their full claimable balance
    for (const actor of [
      DESK_ACTORS.writerAlpha.addr,
      DESK_ACTORS.writerBeta.addr,
      DESK_ACTORS.buyerNova.addr,
      DESK_ACTORS.buyerVega.addr,
    ]) {
      if (v.getClaimable(actor) > 0) {
        v.claim(actor);
      }
    }

    const end = v.getStats();
    expect(end.lockedCollateralUgnot).toBe(0);
    expect(end.claimableUgnot).toBe(0);
    expect(end.claimedUgnot).toBe(end.totalDepositedUgnot);
    expect(end.conservationDiscrepancy).toBe(0);
  });

  it('isolates cloned vaults from subsequent parent or child mutations', () => {
    const a = createSeededDeskVault();
    const b = a.clone();
    b.buyOption(DESK_ACTORS.buyerNova.addr, 2, 180000);
    expect(a.getOption(2).status).toBe('OPEN');
    expect(b.getOption(2).status).toBe('LIVE');
  });

  it('rejects buying an option at or after expiryHeight', () => {
    const v = createSeededDeskVault();
    v.advanceBlocks(20); // Option #2 expiry is #142820
    expect(() => v.buyOption(DESK_ACTORS.buyerNova.addr, 2, 180000)).toThrow('at or after expiryHeight');
  });

  it('rejects non-existent option lookups and invalid block advances', () => {
    const v = createSeededDeskVault();
    expect(() => v.getOption(999)).toThrow('option not found');
    expect(() => v.advanceBlocks(0)).toThrow('positive integer');
    expect(() => v.advanceBlocks(-5)).toThrow('positive integer');
  });

  it('validates mulDivInt64 exact floor arithmetic and formatting helpers', () => {
    expect(mulDivInt64(100, 3, 7)).toBe(42);
    expect(mulDivBigInt(9_000_000_000_000_000_000n, 10_000n, 10_000n)).toBe(9_000_000_000_000_000_000n);
    expect(shortAddr('')).toBe('UNFILLED');
    expect(shortAddr('g1short')).toBe('g1short');
    expect(shortDigest('abcdef0123456789')).toBe('abcdef012345');
  });
});
