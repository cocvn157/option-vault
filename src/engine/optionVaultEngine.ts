import { sha256Hex } from './sha256';

export const REALM_PATH = 'gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault';
export const CHAIN_ID = 'onyx-1';
export const DENOM_UGNOT = 'ugnot';
export const PRICE_SCALE = 10000;
export const MIN_COLLATERAL_UGNOT = 100000;
export const MIN_SETTLEMENT_WINDOW_BLOCKS = 5;
export const MAX_SETTLEMENT_WINDOW_BLOCKS = 10000;
export const MAX_DURATION_BLOCKS = 500000;
export const MAX_ASSET_SYMBOL_LEN = 16;
export const MAX_INT64_BIGINT = 9223372036854775807n;
export const GENESIS_DIGEST = '0000000000000000000000000000000000000000000000000000000000000000';

export const DEFAULT_ADMIN_ADDR = 'g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4';
export const DEFAULT_ORACLE_1 = 'g1efy26kqvuaxmsdxr2s4wvg5zeaw89hrua5l5hv';
export const DEFAULT_ORACLE_2 = 'g1njy8krlsnfv258t7k9een3c7mceuyhdpsw85za';
export const DEFAULT_ORACLE_3 = 'g1gxfqsctgyhcws5kjs8y2qv8tr2ca5t9uvx6j9k';

export const DESK_ACTORS = {
  admin: { addr: DEFAULT_ADMIN_ADDR, label: 'Vault Admin (tavern-builder)' },
  writerAlpha: { addr: 'g1mkthqavfqeq47aj0u2xprh6qd5d889fwx2gtra', label: 'Maker Desk Alpha' },
  writerBeta: { addr: 'g1l7u2z5syptpv6gstdj4mruk9taagglv9wuxln9', label: 'Maker Desk Beta' },
  buyerNova: { addr: 'g19usmxt8xfa0ajxfcswuxtsw468vpg46p3qxrru', label: 'Fund Desk Nova' },
  buyerVega: { addr: 'g14645zns72yy37kw6d2877v9xqjjlmhyvqzqsxs', label: 'Desk Trader Vega' },
  oracle1: { addr: DEFAULT_ORACLE_1, label: 'Oracle Node 1 (Pyth Mirror)' },
  oracle2: { addr: DEFAULT_ORACLE_2, label: 'Oracle Node 2 (Chronicle)' },
  oracle3: { addr: DEFAULT_ORACLE_3, label: 'Oracle Node 3 (Gno Validator)' },
  outsider: { addr: 'g1d3jn86gj2s986wsam9jn4u8wkz5me0szu67cjm', label: 'External EOA' },
} as const;

export type OptionStatus =
  | 'OPEN'
  | 'LIVE'
  | 'CANCELLED'
  | 'SETTLED_ITM'
  | 'SETTLED_OTM'
  | 'EXPIRED_ORACLE_REFUND';

export interface OracleReport {
  oracle: string;
  priceE4: number;
  submittedHeight: number;
}

export interface OptionContract {
  id: number;
  isCall: boolean;
  assetSymbol: string;
  writer: string;
  buyer: string;
  strikeE4: number;
  capSpreadE4: number;
  notionalUnits: number;
  maxCollateralUgnot: number;
  premiumUgnot: number;
  createdHeight: number;
  boughtHeight: number;
  expiryHeight: number;
  settlementWindowBlocks: number;
  settlementDeadline: number;
  settledHeight: number;
  status: OptionStatus;
  transferCount: number;
  oracles: [string, string, string];
  oracleReports: OracleReport[];
  medianPriceE4: number;
  buyerPayoffUgnot: number;
  writerResidualUgnot: number;
  latestReceiptDigest: string;
}

export interface AuditEntry {
  seq: number;
  height: number;
  action: string;
  optionId: number;
  actor: string;
  amountUgnot: number;
  note: string;
  prevDigest: string;
  digest: string;
}

export interface VaultStats {
  chainId: string;
  blockHeight: number;
  admin: string;
  oracles: [string, string, string];
  optionCount: number;
  openOptionCount: number;
  liveOptionCount: number;
  settledItmCount: number;
  settledOtmCount: number;
  cancelledCount: number;
  expiredRefundCount: number;
  auditCount: number;
  totalDepositedUgnot: number;
  lockedCollateralUgnot: number;
  claimableUgnot: number;
  claimedUgnot: number;
  conservationDiscrepancy: number;
  latestAuditDigest: string;
}

export interface WriteOptionParams {
  caller: string;
  isCall: boolean;
  assetSymbol: string;
  strikeE4: number;
  capSpreadE4: number;
  notionalUnits: number;
  premiumUgnot: number;
  expiryHeight: number;
  settlementWindowBlocks: number;
  attachedUgnot: number;
}

export interface PayoffSplit {
  buyerPayoffUgnot: number;
  writerResidualUgnot: number;
  maxCollateralUgnot: number;
  clampedSpreadE4: number;
}

export interface AdversarialResult {
  id: string;
  title: string;
  category: string;
  passed: boolean;
  summary: string;
  detail: string;
  conservationDiscrepancy: number;
}

// --- Pure Deterministic 128-bit Integer Math (1:1 Gno Mirror) ---

export function isValidGnoAddress(raw: string): boolean {
  const s = raw.trim();
  return /^g1[a-z0-9]{38}$/.test(s);
}

export function mulDivBigInt(a: bigint, b: bigint, denom: bigint): bigint {
  if (a < 0n || b < 0n) {
    throw new Error('MulDivInt64 requires non-negative operands');
  }
  if (denom <= 0n) {
    throw new Error('MulDivInt64 requires positive denominator');
  }
  if (a === 0n || b === 0n) {
    return 0n;
  }
  const q = (a * b) / denom;
  if (q > MAX_INT64_BIGINT) {
    throw new Error('MulDivInt64 result overflows int64');
  }
  return q;
}

export function mulDivInt64(a: number, b: number, denom: number): number {
  if (!Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(denom)) {
    throw new Error('MulDivInt64 requires integer operands');
  }
  const q = mulDivBigInt(BigInt(a), BigInt(b), BigInt(denom));
  if (q > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('MulDivInt64 exceeds JS safe integer range');
  }
  return Number(q);
}

export function safeMulInt(a: number, b: number): number {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) {
    throw new Error('safeMulInt64 requires non-negative integers');
  }
  const prod = BigInt(a) * BigInt(b);
  if (prod > MAX_INT64_BIGINT || prod > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('int64 multiplication overflow');
  }
  return Number(prod);
}

export function computeOptionPayoff(
  isCall: boolean,
  strikeE4: number,
  capSpreadE4: number,
  notionalUnits: number,
  settlePriceE4: number,
): PayoffSplit {
  if (
    !Number.isInteger(strikeE4) ||
    !Number.isInteger(capSpreadE4) ||
    !Number.isInteger(notionalUnits) ||
    !Number.isInteger(settlePriceE4)
  ) {
    throw new Error('invalid integer payoff parameters');
  }
  if (strikeE4 <= 0 || capSpreadE4 <= 0 || notionalUnits <= 0) {
    throw new Error('invalid option payoff parameters');
  }
  if (settlePriceE4 < 0) {
    throw new Error('settlePriceE4 must be non-negative');
  }
  if (!isCall && capSpreadE4 > strikeE4) {
    throw new Error('put capSpreadE4 cannot exceed strikeE4');
  }

  const maxCollateralUgnot = safeMulInt(capSpreadE4, notionalUnits);
  let rawSpread = 0;
  if (isCall) {
    if (settlePriceE4 > strikeE4) {
      rawSpread = settlePriceE4 - strikeE4;
    }
  } else {
    if (strikeE4 > settlePriceE4) {
      rawSpread = strikeE4 - settlePriceE4;
    }
  }

  const clampedSpreadE4 = Math.min(rawSpread, capSpreadE4);
  const buyerPayoffUgnot = mulDivInt64(clampedSpreadE4, maxCollateralUgnot, capSpreadE4);
  const writerResidualUgnot = maxCollateralUgnot - buyerPayoffUgnot;

  return {
    buyerPayoffUgnot,
    writerResidualUgnot,
    maxCollateralUgnot,
    clampedSpreadE4,
  };
}

export function computeMedianPriceE4(prices: number[]): number {
  const n = prices.length;
  if (n !== 2 && n !== 3) {
    throw new Error('median requires 2 or 3 oracle price quotes');
  }
  for (const p of prices) {
    if (!Number.isInteger(p) || p <= 0) {
      throw new Error('oracle price must be positive');
    }
  }
  const sorted = [...prices].sort((x, y) => x - y);
  if (n === 2) {
    return sorted[0] + Math.floor((sorted[1] - sorted[0]) / 2);
  }
  return sorted[1];
}

export function computeBreakevenE4(opt: Pick<OptionContract, 'isCall' | 'strikeE4' | 'premiumUgnot' | 'notionalUnits'>): number {
  const premSpread = Math.ceil(opt.premiumUgnot / opt.notionalUnits);
  return opt.isCall ? opt.strikeE4 + premSpread : Math.max(0, opt.strikeE4 - premSpread);
}

export function formatPriceE4(priceE4: number): string {
  if (!Number.isFinite(priceE4) || priceE4 <= 0) {
    return '$0.0000';
  }
  const whole = Math.floor(priceE4 / PRICE_SCALE);
  const frac = Math.abs(priceE4 % PRICE_SCALE)
    .toString()
    .padStart(4, '0');
  return `$${whole.toLocaleString('en-US')}.${frac}`;
}

export function formatUgnot(ugnot: number): string {
  return `${Math.trunc(ugnot).toLocaleString('en-US')} ugnot`;
}

export function formatGnot(ugnot: number): string {
  const sign = ugnot < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(ugnot));
  const whole = Math.floor(abs / 1_000_000);
  const frac = (abs % 1_000_000).toString().padStart(6, '0').slice(0, 4);
  return `${sign}${whole.toLocaleString('en-US')}.${frac} GNOT`;
}

export function shortAddr(addr: string): string {
  if (!addr) return 'UNFILLED';
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 8)}...${addr.slice(-4)}`;
}

export function shortDigest(digest: string): string {
  return digest.length <= 12 ? digest : digest.slice(0, 12);
}

export function actorLabel(addr: string): string {
  for (const entry of Object.values(DESK_ACTORS)) {
    if (entry.addr === addr) return entry.label;
  }
  return shortAddr(addr);
}

export function optionTicker(opt: Pick<OptionContract, 'id' | 'assetSymbol' | 'isCall' | 'strikeE4' | 'capSpreadE4'>): string {
  const base = opt.assetSymbol.split('/')[0] ?? opt.assetSymbol;
  const side = opt.isCall ? 'C' : 'P';
  const strike = (opt.strikeE4 / PRICE_SCALE).toFixed(2);
  const cap = (opt.capSpreadE4 / PRICE_SCALE).toFixed(2);
  return `${base}-${side}-${strike}-CAP${cap}-#${opt.id}`;
}

function normalizeAssetSymbol(raw: string): string {
  const clean = raw.trim().toUpperCase();
  if (clean.length < 2 || clean.length > MAX_ASSET_SYMBOL_LEN) {
    throw new Error('assetSymbol must be 2..16 chars');
  }
  if (!/^[A-Z0-9/_-]+$/.test(clean)) {
    throw new Error('assetSymbol contains invalid characters');
  }
  return clean;
}

function computeAuditDigest(
  prev: string,
  seq: number,
  height: number,
  action: string,
  optionId: number,
  actor: string,
  amount: number,
  note: string,
): string {
  return sha256Hex(`${prev}|${seq}|${height}|${action}|${optionId}|${actor}|${amount}|${note}`);
}

function computeReceiptDigest(
  prev: string,
  action: string,
  optionId: number,
  height: number,
  actor: string,
  amount: number,
  note: string,
): string {
  return sha256Hex(`optionvault:receipt:v1|${prev}|${action}|${optionId}|${height}|${actor}|${amount}|${note}`);
}

// --- OptionVault Deterministic State Engine ---

export class OptionVaultEngine {
  public chainId: string = CHAIN_ID;
  public blockHeight: number;
  public adminAddr: string = DEFAULT_ADMIN_ADDR;
  public oracleQuorum: [string, string, string] = [DEFAULT_ORACLE_1, DEFAULT_ORACLE_2, DEFAULT_ORACLE_3];

  private options: Map<number, OptionContract> = new Map();
  private claimable: Map<string, number> = new Map();
  private claimed: Map<string, number> = new Map();
  private audits: AuditEntry[] = [];
  private nextOptionId = 0;
  private nextAuditSeq = 0;
  private latestAuditDigest = GENESIS_DIGEST;

  private totalDepositedUgnot = 0;
  private totalLockedCollateral = 0;
  private totalClaimableUgnot = 0;
  private totalClaimedUgnot = 0;

  constructor(initialHeight = 142800) {
    this.blockHeight = initialHeight;
  }

  public clone(): OptionVaultEngine {
    const copy = new OptionVaultEngine(this.blockHeight);
    copy.chainId = this.chainId;
    copy.adminAddr = this.adminAddr;
    copy.oracleQuorum = [...this.oracleQuorum] as [string, string, string];
    copy.nextOptionId = this.nextOptionId;
    copy.nextAuditSeq = this.nextAuditSeq;
    copy.latestAuditDigest = this.latestAuditDigest;
    copy.totalDepositedUgnot = this.totalDepositedUgnot;
    copy.totalLockedCollateral = this.totalLockedCollateral;
    copy.totalClaimableUgnot = this.totalClaimableUgnot;
    copy.totalClaimedUgnot = this.totalClaimedUgnot;

    for (const [id, opt] of this.options.entries()) {
      copy.options.set(id, {
        ...opt,
        oracles: [...opt.oracles] as [string, string, string],
        oracleReports: opt.oracleReports.map((r) => ({ ...r })),
      });
    }
    for (const [k, v] of this.claimable.entries()) copy.claimable.set(k, v);
    for (const [k, v] of this.claimed.entries()) copy.claimed.set(k, v);
    copy.audits = this.audits.map((a) => ({ ...a }));
    return copy;
  }

  public advanceBlocks(delta: number): number {
    if (!Number.isInteger(delta) || delta <= 0) {
      throw new Error('block advance delta must be a positive integer');
    }
    this.blockHeight += delta;
    return this.blockHeight;
  }

  public setOracleQuorum(caller: string, oracle1: string, oracle2: string, oracle3: string): void {
    if (caller !== this.adminAddr) {
      throw new Error('only vault admin may update oracle quorum');
    }
    const o1 = oracle1.trim();
    const o2 = oracle2.trim();
    const o3 = oracle3.trim();
    if (!isValidGnoAddress(o1) || !isValidGnoAddress(o2) || !isValidGnoAddress(o3)) {
      throw new Error('all three oracle addresses must be valid');
    }
    if (o1 === o2 || o1 === o3 || o2 === o3) {
      throw new Error('oracle quorum addresses must be distinct');
    }
    this.oracleQuorum = [o1, o2, o3];
    this.assertGlobalConservation();
    this.appendAudit('ORACLE_QUORUM_UPDATED', 0, caller, 0, `oracles=${shortAddr(o1)},${shortAddr(o2)},${shortAddr(o3)}`);
  }

  public writeOption(params: WriteOptionParams): OptionContract {
    const writer = params.caller.trim();
    if (!isValidGnoAddress(writer)) {
      throw new Error('invalid writer address');
    }
    const cleanSymbol = normalizeAssetSymbol(params.assetSymbol);
    if (!Number.isInteger(params.strikeE4) || params.strikeE4 <= 0) {
      throw new Error('strikeE4 must be positive');
    }
    if (!Number.isInteger(params.capSpreadE4) || params.capSpreadE4 <= 0) {
      throw new Error('capSpreadE4 must be positive');
    }
    if (!params.isCall && params.capSpreadE4 > params.strikeE4) {
      throw new Error('put capSpreadE4 cannot exceed strikeE4');
    }
    if (!Number.isInteger(params.notionalUnits) || params.notionalUnits <= 0) {
      throw new Error('notionalUnits must be positive');
    }

    const maxCollateral = safeMulInt(params.capSpreadE4, params.notionalUnits);
    if (maxCollateral < MIN_COLLATERAL_UGNOT) {
      throw new Error('maxCollateralUgnot must be at least 100000 ugnot');
    }
    if (!Number.isInteger(params.premiumUgnot) || params.premiumUgnot <= 0 || params.premiumUgnot >= maxCollateral) {
      throw new Error('premiumUgnot must be strictly between 0 and maxCollateralUgnot');
    }
    if (!Number.isInteger(params.expiryHeight) || params.expiryHeight <= this.blockHeight) {
      throw new Error('expiryHeight must be strictly greater than current block height');
    }
    if (params.expiryHeight - this.blockHeight > MAX_DURATION_BLOCKS) {
      throw new Error('expiry duration exceeds maximum limit');
    }
    if (
      !Number.isInteger(params.settlementWindowBlocks) ||
      params.settlementWindowBlocks < MIN_SETTLEMENT_WINDOW_BLOCKS ||
      params.settlementWindowBlocks > MAX_SETTLEMENT_WINDOW_BLOCKS
    ) {
      throw new Error('settlementWindowBlocks must be between 5 and 10000');
    }
    if (params.attachedUgnot !== maxCollateral) {
      throw new Error('attached ugnot must equal exact maxCollateralUgnot (capSpreadE4 * notionalUnits)');
    }

    const id = ++this.nextOptionId;
    const typeLabel = params.isCall ? 'CALL' : 'PUT';
    const note = `${typeLabel} ${cleanSymbol} strike=${params.strikeE4} cap=${params.capSpreadE4} notional=${params.notionalUnits} prem=${params.premiumUgnot} exp=${params.expiryHeight}`;
    const receipt = computeReceiptDigest(GENESIS_DIGEST, 'OPTION_WRITTEN', id, this.blockHeight, writer, maxCollateral, note);

    const opt: OptionContract = {
      id,
      isCall: params.isCall,
      assetSymbol: cleanSymbol,
      writer,
      buyer: '',
      strikeE4: params.strikeE4,
      capSpreadE4: params.capSpreadE4,
      notionalUnits: params.notionalUnits,
      maxCollateralUgnot: maxCollateral,
      premiumUgnot: params.premiumUgnot,
      createdHeight: this.blockHeight,
      boughtHeight: 0,
      expiryHeight: params.expiryHeight,
      settlementWindowBlocks: params.settlementWindowBlocks,
      settlementDeadline: params.expiryHeight + params.settlementWindowBlocks,
      settledHeight: 0,
      status: 'OPEN',
      transferCount: 0,
      oracles: [...this.oracleQuorum] as [string, string, string],
      oracleReports: [],
      medianPriceE4: 0,
      buyerPayoffUgnot: 0,
      writerResidualUgnot: 0,
      latestReceiptDigest: receipt,
    };

    this.options.set(id, opt);
    this.totalDepositedUgnot += maxCollateral;
    this.totalLockedCollateral += maxCollateral;
    this.assertGlobalConservation();
    this.appendAudit('OPTION_WRITTEN', id, writer, maxCollateral, note);
    return { ...opt, oracles: [...opt.oracles] as [string, string, string], oracleReports: [] };
  }

  public buyOption(caller: string, optionId: number, attachedUgnot: number): OptionContract {
    const buyer = caller.trim();
    if (!isValidGnoAddress(buyer)) {
      throw new Error('invalid buyer address');
    }
    const opt = this.mustGetOption(optionId);
    if (opt.status !== 'OPEN') {
      throw new Error('option is not open for purchase');
    }
    if (buyer === opt.writer) {
      throw new Error('writer cannot buy own option');
    }
    if (this.blockHeight >= opt.expiryHeight) {
      throw new Error('cannot purchase option at or after expiryHeight');
    }
    if (attachedUgnot !== opt.premiumUgnot) {
      throw new Error('attached ugnot must equal exact premiumUgnot');
    }

    opt.buyer = buyer;
    opt.status = 'LIVE';
    opt.boughtHeight = this.blockHeight;

    this.totalDepositedUgnot += attachedUgnot;
    this.creditClaimable(opt.writer, attachedUgnot);

    opt.latestReceiptDigest = computeReceiptDigest(
      opt.latestReceiptDigest,
      'OPTION_BOUGHT',
      opt.id,
      this.blockHeight,
      buyer,
      attachedUgnot,
      `premium_credited_to=${opt.writer}`,
    );

    this.assertGlobalConservation();
    this.appendAudit('OPTION_BOUGHT', opt.id, buyer, attachedUgnot, `buyer=${shortAddr(buyer)} premium_credited=${shortAddr(opt.writer)}`);
    return this.getOption(opt.id);
  }

  public cancelUnfilled(caller: string, optionId: number): number {
    const actor = caller.trim();
    const opt = this.mustGetOption(optionId);
    if (opt.status !== 'OPEN') {
      throw new Error('only OPEN unfilled options can be cancelled');
    }
    if (actor !== opt.writer) {
      throw new Error('only the option writer may cancel an unfilled option');
    }

    const refund = opt.maxCollateralUgnot;
    opt.status = 'CANCELLED';
    opt.settledHeight = this.blockHeight;
    opt.buyerPayoffUgnot = 0;
    opt.writerResidualUgnot = refund;

    this.totalLockedCollateral -= refund;
    this.creditClaimable(opt.writer, refund);

    opt.latestReceiptDigest = computeReceiptDigest(
      opt.latestReceiptDigest,
      'OPTION_CANCELLED',
      opt.id,
      this.blockHeight,
      actor,
      refund,
      'unfilled_collateral_returned',
    );

    this.assertGlobalConservation();
    this.appendAudit('OPTION_CANCELLED', opt.id, actor, refund, 'unfilled collateral routed to writer pull-claim');
    return refund;
  }

  public transferOption(caller: string, optionId: number, newBuyerStr: string): OptionContract {
    const actor = caller.trim();
    const opt = this.mustGetOption(optionId);
    if (opt.status !== 'LIVE') {
      throw new Error('only LIVE options can be transferred');
    }
    if (actor !== opt.buyer) {
      throw new Error('only current option buyer may transfer position');
    }
    if (this.blockHeight >= opt.expiryHeight) {
      throw new Error('cannot transfer option at or after expiryHeight');
    }
    const newBuyer = newBuyerStr.trim();
    if (!isValidGnoAddress(newBuyer)) {
      throw new Error('invalid newBuyer address');
    }
    if (newBuyer === opt.buyer) {
      throw new Error('newBuyer must differ from current buyer');
    }
    if (newBuyer === opt.writer) {
      throw new Error('cannot transfer option back to writer');
    }

    const prevBuyer = opt.buyer;
    opt.buyer = newBuyer;
    opt.transferCount += 1;

    opt.latestReceiptDigest = computeReceiptDigest(
      opt.latestReceiptDigest,
      'OPTION_TRANSFERRED',
      opt.id,
      this.blockHeight,
      actor,
      0,
      `from=${prevBuyer} to=${newBuyer} count=${opt.transferCount}`,
    );

    this.assertGlobalConservation();
    this.appendAudit('OPTION_TRANSFERRED', opt.id, actor, 0, `from=${shortAddr(prevBuyer)} to=${shortAddr(newBuyer)}`);
    return this.getOption(opt.id);
  }

  public submitOraclePrice(oracleCaller: string, optionId: number, priceE4: number): number {
    const oracle = oracleCaller.trim();
    if (!isValidGnoAddress(oracle)) {
      throw new Error('invalid oracle address');
    }
    if (!Number.isInteger(priceE4) || priceE4 <= 0) {
      throw new Error('priceE4 must be positive');
    }
    const opt = this.mustGetOption(optionId);
    if (opt.status !== 'LIVE') {
      throw new Error('oracle quotes are only accepted for LIVE options');
    }
    if (this.blockHeight < opt.expiryHeight) {
      throw new Error('cannot submit oracle price before expiryHeight');
    }
    if (this.blockHeight > opt.settlementDeadline) {
      throw new Error('oracle settlement window has closed');
    }
    if (!opt.oracles.includes(oracle)) {
      throw new Error("caller is not in this option's authorized 3-oracle quorum");
    }
    if (opt.oracleReports.some((r) => r.oracle === oracle)) {
      throw new Error('oracle has already submitted a quote for this option');
    }

    opt.oracleReports.push({
      oracle,
      priceE4,
      submittedHeight: this.blockHeight,
    });

    const count = opt.oracleReports.length;
    if (count >= 2) {
      opt.medianPriceE4 = computeMedianPriceE4(opt.oracleReports.map((r) => r.priceE4));
    }

    opt.latestReceiptDigest = computeReceiptDigest(
      opt.latestReceiptDigest,
      'ORACLE_PRICE_SUBMITTED',
      opt.id,
      this.blockHeight,
      oracle,
      0,
      `priceE4=${priceE4} reports=${count} median=${opt.medianPriceE4}`,
    );

    this.assertGlobalConservation();
    this.appendAudit('ORACLE_PRICE_SUBMITTED', opt.id, oracle, 0, `priceE4=${priceE4} reports=${count}/3 median=${opt.medianPriceE4}`);
    return count;
  }

  public settleOption(caller: string, optionId: number): OptionContract {
    const actor = caller.trim();
    if (!isValidGnoAddress(actor)) {
      throw new Error('invalid caller address');
    }
    const opt = this.mustGetOption(optionId);
    if (opt.status !== 'LIVE') {
      throw new Error('only LIVE options can be settled');
    }
    if (this.blockHeight < opt.expiryHeight) {
      throw new Error('cannot settle option before expiryHeight');
    }

    if (opt.oracleReports.length >= 2) {
      const medianPrice = computeMedianPriceE4(opt.oracleReports.map((r) => r.priceE4));
      const { buyerPayoffUgnot, writerResidualUgnot } = computeOptionPayoff(
        opt.isCall,
        opt.strikeE4,
        opt.capSpreadE4,
        opt.notionalUnits,
        medianPrice,
      );
      if (buyerPayoffUgnot + writerResidualUgnot !== opt.maxCollateralUgnot) {
        throw new Error('payoff conservation split invariant violated');
      }

      opt.medianPriceE4 = medianPrice;
      opt.buyerPayoffUgnot = buyerPayoffUgnot;
      opt.writerResidualUgnot = writerResidualUgnot;
      opt.settledHeight = this.blockHeight;
      opt.status = buyerPayoffUgnot > 0 ? 'SETTLED_ITM' : 'SETTLED_OTM';

      this.totalLockedCollateral -= opt.maxCollateralUgnot;
      if (buyerPayoffUgnot > 0) {
        this.creditClaimable(opt.buyer, buyerPayoffUgnot);
      }
      if (writerResidualUgnot > 0) {
        this.creditClaimable(opt.writer, writerResidualUgnot);
      }

      opt.latestReceiptDigest = computeReceiptDigest(
        opt.latestReceiptDigest,
        'OPTION_SETTLED',
        opt.id,
        this.blockHeight,
        actor,
        opt.maxCollateralUgnot,
        `status=${opt.status} median=${medianPrice} buyer=${buyerPayoffUgnot} writer=${writerResidualUgnot}`,
      );

      this.assertGlobalConservation();
      this.appendAudit(
        'OPTION_SETTLED',
        opt.id,
        actor,
        opt.maxCollateralUgnot,
        `status=${opt.status} median=${medianPrice} buyerPayoff=${buyerPayoffUgnot} writerResidual=${writerResidualUgnot}`,
      );
      return this.getOption(opt.id);
    }

    if (this.blockHeight <= opt.settlementDeadline) {
      throw new Error('awaiting 2-of-3 oracle quorum before settlementDeadline');
    }

    const refund = opt.maxCollateralUgnot;
    opt.medianPriceE4 = 0;
    opt.buyerPayoffUgnot = 0;
    opt.writerResidualUgnot = refund;
    opt.settledHeight = this.blockHeight;
    opt.status = 'EXPIRED_ORACLE_REFUND';

    this.totalLockedCollateral -= refund;
    this.creditClaimable(opt.writer, refund);

    opt.latestReceiptDigest = computeReceiptDigest(
      opt.latestReceiptDigest,
      'OPTION_ORACLE_TIMEOUT_REFUND',
      opt.id,
      this.blockHeight,
      actor,
      refund,
      `reports=${opt.oracleReports.length}<2 deadline=${opt.settlementDeadline}`,
    );

    this.assertGlobalConservation();
    this.appendAudit(
      'OPTION_ORACLE_TIMEOUT_REFUND',
      opt.id,
      actor,
      refund,
      `oracle quorum missed (${opt.oracleReports.length}/3); full collateral returned to writer`,
    );
    return this.getOption(opt.id);
  }

  public claim(caller: string): number {
    const actor = caller.trim();
    if (!isValidGnoAddress(actor)) {
      throw new Error('invalid caller address');
    }
    const amount = this.getClaimable(actor);
    if (amount <= 0) {
      throw new Error('no claimable ugnot balance');
    }

    // Strict Checks-Effects-Interactions: commit zeroing before external outflow.
    this.claimable.set(actor, 0);
    this.totalClaimableUgnot -= amount;
    this.totalClaimedUgnot += amount;

    const newClaimed = this.getClaimed(actor) + amount;
    this.claimed.set(actor, newClaimed);

    this.assertGlobalConservation();
    this.appendAudit('CLAIM_WITHDRAWN', 0, actor, amount, `cumulative_claimed=${newClaimed}`);
    return amount;
  }

  public getClaimable(addr: string): number {
    return this.claimable.get(addr.trim()) ?? 0;
  }

  public getClaimed(addr: string): number {
    return this.claimed.get(addr.trim()) ?? 0;
  }

  public getAllBalances(): Array<{ addr: string; label: string; claimableUgnot: number; claimedUgnot: number }> {
    const addrs = new Set<string>([
      DESK_ACTORS.writerAlpha.addr,
      DESK_ACTORS.writerBeta.addr,
      DESK_ACTORS.buyerNova.addr,
      DESK_ACTORS.buyerVega.addr,
    ]);
    for (const k of this.claimable.keys()) addrs.add(k);
    for (const k of this.claimed.keys()) addrs.add(k);

    return Array.from(addrs)
      .map((addr) => ({
        addr,
        label: actorLabel(addr),
        claimableUgnot: this.getClaimable(addr),
        claimedUgnot: this.getClaimed(addr),
      }))
      .sort((a, b) => b.claimableUgnot - a.claimableUgnot || b.claimedUgnot - a.claimedUgnot);
  }

  public getOption(optionId: number): OptionContract {
    const opt = this.mustGetOption(optionId);
    return {
      ...opt,
      oracles: [...opt.oracles] as [string, string, string],
      oracleReports: opt.oracleReports.map((r) => ({ ...r })),
    };
  }

  public listOptions(): OptionContract[] {
    return Array.from(this.options.values())
      .map((opt) => ({
        ...opt,
        oracles: [...opt.oracles] as [string, string, string],
        oracleReports: opt.oracleReports.map((r) => ({ ...r })),
      }))
      .sort((a, b) => b.id - a.id);
  }

  public listAudits(): AuditEntry[] {
    return [...this.audits].reverse();
  }

  public getStats(): VaultStats {
    let openOptionCount = 0;
    let liveOptionCount = 0;
    let settledItmCount = 0;
    let settledOtmCount = 0;
    let cancelledCount = 0;
    let expiredRefundCount = 0;

    for (const opt of this.options.values()) {
      switch (opt.status) {
        case 'OPEN':
          openOptionCount++;
          break;
        case 'LIVE':
          liveOptionCount++;
          break;
        case 'SETTLED_ITM':
          settledItmCount++;
          break;
        case 'SETTLED_OTM':
          settledOtmCount++;
          break;
        case 'CANCELLED':
          cancelledCount++;
          break;
        case 'EXPIRED_ORACLE_REFUND':
          expiredRefundCount++;
          break;
      }
    }

    const lhs = this.totalLockedCollateral + this.totalClaimableUgnot + this.totalClaimedUgnot;
    const conservationDiscrepancy = this.totalDepositedUgnot - lhs;

    return {
      chainId: this.chainId,
      blockHeight: this.blockHeight,
      admin: this.adminAddr,
      oracles: [...this.oracleQuorum] as [string, string, string],
      optionCount: this.options.size,
      openOptionCount,
      liveOptionCount,
      settledItmCount,
      settledOtmCount,
      cancelledCount,
      expiredRefundCount,
      auditCount: this.audits.length,
      totalDepositedUgnot: this.totalDepositedUgnot,
      lockedCollateralUgnot: this.totalLockedCollateral,
      claimableUgnot: this.totalClaimableUgnot,
      claimedUgnot: this.totalClaimedUgnot,
      conservationDiscrepancy,
      latestAuditDigest: this.latestAuditDigest,
    };
  }

  public getStatsJSON(): string {
    return JSON.stringify(this.getStats());
  }

  public getOptionJSON(optionId: number): string {
    const opt = this.getOption(optionId);
    return JSON.stringify({
      ...opt,
      type: opt.isCall ? 'CALL' : 'PUT',
    });
  }

  public render(path: string): string {
    const clean = path.trim().replace(/^\/+|\/+$/g, '');
    if (clean === '') {
      const s = this.getStats();
      const lines: string[] = [
        '# OptionVault — 100%-Collateralized European Capped Options on Gno.land',
        '',
        `Chain: \`${s.chainId}\` · Block: \`#${s.blockHeight}\` · Conservation Discrepancy: \`${s.conservationDiscrepancy} ugnot\` · Audit Head: \`${shortDigest(s.latestAuditDigest)}\``,
        '',
        `Navigation: [Overview](/r/${DEFAULT_ADMIN_ADDR}/optionvault) | [Oracle Quorum](/r/${DEFAULT_ADMIN_ADDR}/optionvault:oracles) | [Audit Ledger](/r/${DEFAULT_ADMIN_ADDR}/optionvault:audit) | [Safety Invariants](/r/${DEFAULT_ADMIN_ADDR}/optionvault:safety)`,
        '',
        '## 4-Bucket Global Conservation Ledger',
        '',
        '| Bucket | Amount (ugnot) | Invariant Role |',
        '|---|---|---|',
        `| Locked Collateral | \`${s.lockedCollateralUgnot}\` | Active OPEN + LIVE capped option escrow |`,
        `| Claimable (CEI) | \`${s.claimableUgnot}\` | Accrued premiums, ITM payoffs, writer residuals & refunds |`,
        `| Claimed (Withdrawn) | \`${s.claimedUgnot}\` | Settled banker outflows via Claim() |`,
        `| **Total Deposited** | **\`${s.totalDepositedUgnot}\`** | \`Locked + Claimable + Claimed == TotalDeposited\` (\`Δ = ${s.conservationDiscrepancy} ugnot\`) |`,
        '',
        '## Option Series Orderbook',
        '',
      ];
      const opts = this.listOptions();
      if (opts.length === 0) {
        lines.push('_No option contracts written yet._');
      } else {
        lines.push('| ID | Series | Status | Strike | Cap Spread | Max Collateral | Premium | Expiry | Median | Buyer Payoff | Writer Residual |');
        lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
        for (const opt of opts) {
          lines.push(
            `| [#${opt.id}](/r/${DEFAULT_ADMIN_ADDR}/optionvault:option/${opt.id}) | \`${opt.isCall ? 'CALL' : 'PUT'} ${opt.assetSymbol}\` | \`${opt.status}\` | \`${formatPriceE4(opt.strikeE4)}\` | \`${formatPriceE4(opt.capSpreadE4)}\` | \`${opt.maxCollateralUgnot}\` | \`${opt.premiumUgnot}\` | \`#${opt.expiryHeight}\` | \`${opt.medianPriceE4 > 0 ? formatPriceE4(opt.medianPriceE4) : '—'}\` | \`${opt.buyerPayoffUgnot}\` | \`${opt.writerResidualUgnot}\` |`,
          );
        }
      }
      return lines.join('\n');
    }

    if (clean === 'oracles') {
      return [
        '# OptionVault — Authorized 2-of-3 Oracle Quorum',
        '',
        `Vault Admin: \`${this.adminAddr}\``,
        '',
        '| Seat | Oracle Address | Role |',
        '|---|---|---|',
        ...this.oracleQuorum.map(
          (o, idx) => `| Oracle ${idx + 1} | \`${o}\` | Snapshotted onto newly written options; 2-of-3 median settlement |`,
        ),
      ].join('\n');
    }

    if (clean === 'audit') {
      const lines = [
        '# OptionVault — SHA-256 Hash-Chained Audit Ledger',
        '',
        `Chain Head Digest: \`${this.latestAuditDigest}\` · Total Entries: \`${this.audits.length}\``,
        '',
        '| Seq | Block | Action | Option | Actor | Amount | Note | Digest |',
        '|---|---|---|---|---|---|---|---|',
      ];
      for (const e of this.listAudits()) {
        lines.push(
          `| #${e.seq} | \`#${e.height}\` | \`${e.action}\` | #${e.optionId} | \`${shortAddr(e.actor)}\` | \`${e.amountUgnot}\` | ${e.note} | \`${shortDigest(e.digest)}\` |`,
        );
      }
      return lines.join('\n');
    }

    if (clean === 'safety') {
      return [
        '# OptionVault — Formal Safety & Derivatives Conservation Invariants',
        '',
        '1. **100% Capped Payoff Collateralization**: Every Call and Put locks `maxCollateralUgnot = capSpreadE4 * notionalUnits` upfront. Liquidation cascades, margin calls, and socialized bad debt are mathematically impossible.',
        '2. **Zero-Discrepancy Payoff Split**: Settlement guarantees `buyerPayoff + writerResidual == maxCollateralUgnot` (`0 ugnot discrepancy`) in pure `int64` arithmetic backed by overflow-safe 128-bit `MulDivInt64`.',
        '3. **Strict 4-Bucket Global Conservation (`assertGlobalConservation`)**: Every state transition asserts `LockedCollateral + Claimable + Claimed == TotalDeposited`, cross-checked against live AVL tree sums.',
        '4. **2-of-3 Outlier-Resistant Median Oracle + Immutable Snapshot**: Each option snapshots its 3 authorized oracles at write time so admin updates cannot alter live contracts. A single compromised oracle quote is discarded by the 3-quote median.',
        '5. **Stale-Block Protection & Oracle Timeout Refund**: Oracle quotes are accepted strictly inside `[expiryHeight, expiryHeight + settlementWindowBlocks]`. If fewer than 2 oracles report by deadline, `SettleOption` safely triggers `EXPIRED_ORACLE_REFUND` returning collateral to the writer.',
        '6. **Checks-Effects-Interactions Pull-Claims**: `Claim()` zeroes the caller claimable entry and verifies global conservation strictly before `banker.SendCoins`.',
      ].join('\n');
    }

    if (clean.startsWith('option/')) {
      const id = Number(clean.slice('option/'.length));
      if (!Number.isInteger(id) || id <= 0 || !this.options.has(id)) {
        return `# OptionVault — Option #${clean.slice('option/'.length)} Not Found`;
      }
      const opt = this.getOption(id);
      const lines = [
        `# OptionVault — Option #${opt.id} (${opt.isCall ? 'CALL' : 'PUT'} ${opt.assetSymbol})`,
        '',
        '| Field | Value |',
        '|---|---|',
        `| Status | \`${opt.status}\` |`,
        `| Writer | \`${opt.writer}\` |`,
        `| Buyer | \`${opt.buyer || 'UNFILLED'}\` (transfers: \`${opt.transferCount}\`) |`,
        `| Strike / Cap Spread | \`${formatPriceE4(opt.strikeE4)}\` / \`${formatPriceE4(opt.capSpreadE4)}\` |`,
        `| Notional / Max Collateral | \`${opt.notionalUnits}\` / \`${opt.maxCollateralUgnot} ugnot\` |`,
        `| Premium | \`${opt.premiumUgnot} ugnot\` |`,
        `| Expiry / Settlement Window | \`#${opt.expiryHeight}\` .. \`#${opt.settlementDeadline}\` |`,
        `| Median Price | \`${opt.medianPriceE4 > 0 ? formatPriceE4(opt.medianPriceE4) : '—'}\` |`,
        `| Payoff Split | Buyer \`${opt.buyerPayoffUgnot}\` / Writer \`${opt.writerResidualUgnot}\` (\`Δ = 0 ugnot\`) |`,
        `| Receipt Digest | \`${opt.latestReceiptDigest}\` |`,
      ];
      if (opt.oracleReports.length > 0) {
        lines.push('', '## Oracle Quotes', '', '| Oracle | Price | Raw e4 | Block |', '|---|---|---|---|');
        for (const rep of opt.oracleReports) {
          lines.push(`| \`${rep.oracle}\` | \`${formatPriceE4(rep.priceE4)}\` | \`${rep.priceE4}\` | \`#${rep.submittedHeight}\` |`);
        }
      }
      return lines.join('\n');
    }

    return `# OptionVault — Unknown Route \`${clean}\``;
  }

  private mustGetOption(optionId: number): OptionContract {
    const opt = this.options.get(optionId);
    if (!opt) {
      throw new Error('option not found');
    }
    return opt;
  }

  private creditClaimable(addr: string, amount: number): void {
    const prev = this.claimable.get(addr) ?? 0;
    this.claimable.set(addr, prev + amount);
    this.totalClaimableUgnot += amount;
  }

  private assertGlobalConservation(): void {
    let liveLocked = 0;
    for (const opt of this.options.values()) {
      if (opt.status === 'OPEN' || opt.status === 'LIVE') {
        liveLocked += opt.maxCollateralUgnot;
      }
    }
    if (liveLocked !== this.totalLockedCollateral) {
      throw new Error('locked collateral AVL mismatch');
    }

    let liveClaimable = 0;
    for (const amt of this.claimable.values()) {
      if (amt < 0) throw new Error('negative claimable balance');
      liveClaimable += amt;
    }
    if (liveClaimable !== this.totalClaimableUgnot) {
      throw new Error('claimable AVL mismatch');
    }

    let liveClaimed = 0;
    for (const amt of this.claimed.values()) {
      if (amt < 0) throw new Error('negative claimed balance');
      liveClaimed += amt;
    }
    if (liveClaimed !== this.totalClaimedUgnot) {
      throw new Error('claimed AVL mismatch');
    }

    const lhs = this.totalLockedCollateral + this.totalClaimableUgnot + this.totalClaimedUgnot;
    if (lhs !== this.totalDepositedUgnot) {
      throw new Error('global 4-bucket conservation violated');
    }
  }

  private appendAudit(action: string, optionId: number, actor: string, amountUgnot: number, note: string): void {
    const seq = ++this.nextAuditSeq;
    const prevDigest = this.latestAuditDigest;
    const digest = computeAuditDigest(prevDigest, seq, this.blockHeight, action, optionId, actor, amountUgnot, note);
    this.latestAuditDigest = digest;
    this.audits.push({
      seq,
      height: this.blockHeight,
      action,
      optionId,
      actor,
      amountUgnot,
      note,
      prevDigest,
      digest,
    });
  }
}

export function createSeededDeskVault(): OptionVaultEngine {
  const vault = new OptionVaultEngine(142760);

  // Historical Option #1 (written & settled ITM with 1 rogue outlier rejected by 2-of-3 median)
  const histCall = vault.writeOption({
    caller: DESK_ACTORS.writerBeta.addr,
    isCall: true,
    assetSymbol: 'ETH/USD',
    strikeE4: 30000000,
    capSpreadE4: 600000,
    notionalUnits: 1,
    premiumUgnot: 110000,
    expiryHeight: 142780,
    settlementWindowBlocks: 15,
    attachedUgnot: 600000,
  });
  vault.buyOption(DESK_ACTORS.buyerVega.addr, histCall.id, 110000);
  vault.advanceBlocks(22); // -> #142782 (inside settlement window)
  vault.submitOraclePrice(DEFAULT_ORACLE_1, histCall.id, 30360000);
  vault.submitOraclePrice(DEFAULT_ORACLE_2, histCall.id, 99990000); // Manipulated outlier rejected by median
  vault.submitOraclePrice(DEFAULT_ORACLE_3, histCall.id, 30380000);
  vault.settleOption(DESK_ACTORS.buyerVega.addr, histCall.id);
  vault.claim(DESK_ACTORS.buyerVega.addr); // Buyer Vega withdraws 380,000 ugnot ITM payoff via CEI

  vault.advanceBlocks(18); // -> #142800 live desk height

  // Option #2: OPEN Covered Call on GNOT/USD — featured primary orderbook contract ready to buy!
  vault.writeOption({
    caller: DESK_ACTORS.writerAlpha.addr,
    isCall: true,
    assetSymbol: 'GNOT/USD',
    strikeE4: 25000, // $2.5000
    capSpreadE4: 5000, // $0.5000 cap -> $3.0000 max payoff
    notionalUnits: 200, // 5000 * 200 = 1,000,000 ugnot (1.00 GNOT)
    premiumUgnot: 180000, // 0.18 GNOT
    expiryHeight: 142820,
    settlementWindowBlocks: 15,
    attachedUgnot: 1000000,
  });

  // Option #3: LIVE Protective Put on ATOM/USD — active before expiry, transferable
  const livePut = vault.writeOption({
    caller: DESK_ACTORS.writerBeta.addr,
    isCall: false,
    assetSymbol: 'ATOM/USD',
    strikeE4: 80000, // $8.0000
    capSpreadE4: 20000, // $2.0000 cap -> $6.0000 floor
    notionalUnits: 50, // 20000 * 50 = 1,000,000 ugnot
    premiumUgnot: 140000,
    expiryHeight: 142845,
    settlementWindowBlocks: 15,
    attachedUgnot: 1000000,
  });
  vault.buyOption(DESK_ACTORS.buyerNova.addr, livePut.id, 140000);

  // Option #4: OPEN Covered Put on GNOT/USD — unfilled order ready to buy or cancel
  vault.writeOption({
    caller: DESK_ACTORS.writerAlpha.addr,
    isCall: false,
    assetSymbol: 'GNOT/USD',
    strikeE4: 22000, // $2.2000
    capSpreadE4: 4000, // $0.4000 cap -> $1.8000 floor
    notionalUnits: 150, // 4000 * 150 = 600,000 ugnot
    premiumUgnot: 95000,
    expiryHeight: 142860,
    settlementWindowBlocks: 20,
    attachedUgnot: 600000,
  });

  return vault;
}

export const ADVERSARIAL_VECTORS = [
  {
    id: 'underfunded_collateral',
    title: 'Underfunded Option Collateral',
    category: 'Solvency Guard',
    description: 'Attempt WriteOption with 999,999 ugnot when capSpreadE4 × notionalUnits requires 1,000,000 ugnot.',
  },
  {
    id: 'outlier_oracle_manipulation',
    title: 'Rogue Oracle Outlier Injection',
    category: 'Median Resistance',
    description: 'Compromised Oracle 2 reports $99.9999 alongside honest $2.7500 & $2.7700 quotes.',
  },
  {
    id: 'stale_oracle_after_deadline',
    title: 'Stale Quote & Quorum Timeout Fallback',
    category: 'Liveness Guard',
    description: 'Oracle reports after SettlementDeadline; guard reverts and triggers EXPIRED_ORACLE_REFUND.',
  },
  {
    id: 'unauthorized_oracle_spoof',
    title: 'Unauthorized Oracle Spoofing & Quorum Swap',
    category: 'Access Control',
    description: 'Outsider and rotated post-creation oracle attempt to inject settlement prices on an active contract.',
  },
  {
    id: 'post_expiry_transfer_attack',
    title: 'Post-Expiry Transfer & Self-Buy Wash',
    category: 'Lifecycle Guard',
    description: 'Writer attempts to self-buy own option and buyer attempts secondary transfer after expiryHeight.',
  },
  {
    id: 'double_claim_and_double_settle',
    title: 'Double Settlement & CEI Re-Entrant Claim',
    category: 'CEI Accounting',
    description: 'Repeat SettleOption and Claim calls after settlement verify zero double-spend and 0 ugnot discrepancy.',
  },
] as const;

export type AdversarialVectorId = (typeof ADVERSARIAL_VECTORS)[number]['id'];

export function runAdversarialVector(vectorId: AdversarialVectorId): AdversarialResult {
  const sim = new OptionVaultEngine(200000);

  if (vectorId === 'underfunded_collateral') {
    let revertedMsg = '';
    try {
      sim.writeOption({
        caller: DESK_ACTORS.writerAlpha.addr,
        isCall: true,
        assetSymbol: 'GNOT/USD',
        strikeE4: 25000,
        capSpreadE4: 5000,
        notionalUnits: 200,
        premiumUgnot: 180000,
        expiryHeight: 200020,
        settlementWindowBlocks: 15,
        attachedUgnot: 999999,
      });
    } catch (err) {
      revertedMsg = (err as Error).message;
    }
    const stats = sim.getStats();
    return {
      id: vectorId,
      title: 'Underfunded Option Collateral',
      category: 'Solvency Guard',
      passed: revertedMsg.includes('exact maxCollateralUgnot') && stats.conservationDiscrepancy === 0,
      summary: 'Reverted 1 ugnot under-collateralized write before state mutation',
      detail: `Revert reason: "${revertedMsg}" · Locked: ${stats.lockedCollateralUgnot} ugnot · Δ = ${stats.conservationDiscrepancy} ugnot`,
      conservationDiscrepancy: stats.conservationDiscrepancy,
    };
  }

  if (vectorId === 'outlier_oracle_manipulation') {
    const opt = sim.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'GNOT/USD',
      strikeE4: 25000,
      capSpreadE4: 5000,
      notionalUnits: 200,
      premiumUgnot: 180000,
      expiryHeight: 200020,
      settlementWindowBlocks: 15,
      attachedUgnot: 1000000,
    });
    sim.buyOption(DESK_ACTORS.buyerNova.addr, opt.id, 180000);
    sim.advanceBlocks(20);
    sim.submitOraclePrice(DEFAULT_ORACLE_1, opt.id, 27500);
    sim.submitOraclePrice(DEFAULT_ORACLE_2, opt.id, 999999);
    sim.submitOraclePrice(DEFAULT_ORACLE_3, opt.id, 27700);
    const settled = sim.settleOption(DESK_ACTORS.outsider.addr, opt.id);
    const stats = sim.getStats();
    return {
      id: vectorId,
      title: 'Rogue Oracle Outlier Injection',
      category: 'Median Resistance',
      passed:
        settled.medianPriceE4 === 27700 &&
        settled.buyerPayoffUgnot === 540000 &&
        settled.writerResidualUgnot === 460000 &&
        stats.conservationDiscrepancy === 0,
      summary: '3-quote median pinned $2.7700 and discarded $99.9999 rogue quote completely',
      detail: `Buyer payoff: ${settled.buyerPayoffUgnot.toLocaleString()} ugnot · Writer residual: ${settled.writerResidualUgnot.toLocaleString()} ugnot · Sum = 1,000,000 ugnot (Δ = ${stats.conservationDiscrepancy})`,
      conservationDiscrepancy: stats.conservationDiscrepancy,
    };
  }

  if (vectorId === 'stale_oracle_after_deadline') {
    const opt = sim.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'ETH/USD',
      strikeE4: 30000000,
      capSpreadE4: 600000,
      notionalUnits: 1,
      premiumUgnot: 90000,
      expiryHeight: 200010,
      settlementWindowBlocks: 8,
      attachedUgnot: 600000,
    });
    sim.buyOption(DESK_ACTORS.buyerNova.addr, opt.id, 90000);
    sim.advanceBlocks(10);
    sim.submitOraclePrice(DEFAULT_ORACLE_1, opt.id, 31000000);
    sim.advanceBlocks(9); // past deadline #200018
    let staleErr = '';
    try {
      sim.submitOraclePrice(DEFAULT_ORACLE_2, opt.id, 31000000);
    } catch (err) {
      staleErr = (err as Error).message;
    }
    const settled = sim.settleOption(DESK_ACTORS.outsider.addr, opt.id);
    const stats = sim.getStats();
    return {
      id: vectorId,
      title: 'Stale Quote & Quorum Timeout Fallback',
      category: 'Liveness Guard',
      passed:
        staleErr.includes('settlement window has closed') &&
        settled.status === 'EXPIRED_ORACLE_REFUND' &&
        settled.writerResidualUgnot === 600000 &&
        stats.conservationDiscrepancy === 0,
      summary: 'Rejected late quote after block #200018 and executed EXPIRED_ORACLE_REFUND',
      detail: `Stale revert: "${staleErr}" · Status: ${settled.status} · Writer refunded 600,000 ugnot`,
      conservationDiscrepancy: stats.conservationDiscrepancy,
    };
  }

  if (vectorId === 'unauthorized_oracle_spoof') {
    const opt = sim.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'GNOT/USD',
      strikeE4: 25000,
      capSpreadE4: 5000,
      notionalUnits: 100,
      premiumUgnot: 60000,
      expiryHeight: 200010,
      settlementWindowBlocks: 10,
      attachedUgnot: 500000,
    });
    sim.buyOption(DESK_ACTORS.buyerNova.addr, opt.id, 60000);
    // Admin rotates default quorum AFTER option write — existing option must reject rotated oracle!
    sim.setOracleQuorum(
      DEFAULT_ADMIN_ADDR,
      DESK_ACTORS.writerBeta.addr,
      DESK_ACTORS.buyerVega.addr,
      DESK_ACTORS.outsider.addr,
    );
    sim.advanceBlocks(10);
    let spoofErr = '';
    try {
      sim.submitOraclePrice(DESK_ACTORS.outsider.addr, opt.id, 99999);
    } catch (err) {
      spoofErr = (err as Error).message;
    }
    const stats = sim.getStats();
    return {
      id: vectorId,
      title: 'Unauthorized Oracle Spoofing & Quorum Swap',
      category: 'Access Control',
      passed: spoofErr.includes('authorized 3-oracle quorum') && stats.conservationDiscrepancy === 0,
      summary: 'Immutable creation-time oracle snapshot blocked rotated outsider address',
      detail: `Revert reason: "${spoofErr}" · Active option retains original 3-oracle snapshot`,
      conservationDiscrepancy: stats.conservationDiscrepancy,
    };
  }

  if (vectorId === 'post_expiry_transfer_attack') {
    const opt = sim.writeOption({
      caller: DESK_ACTORS.writerAlpha.addr,
      isCall: true,
      assetSymbol: 'GNOT/USD',
      strikeE4: 25000,
      capSpreadE4: 5000,
      notionalUnits: 100,
      premiumUgnot: 60000,
      expiryHeight: 200010,
      settlementWindowBlocks: 10,
      attachedUgnot: 500000,
    });
    let selfBuyErr = '';
    try {
      sim.buyOption(DESK_ACTORS.writerAlpha.addr, opt.id, 60000);
    } catch (err) {
      selfBuyErr = (err as Error).message;
    }
    sim.buyOption(DESK_ACTORS.buyerNova.addr, opt.id, 60000);
    sim.advanceBlocks(10);
    let transferErr = '';
    try {
      sim.transferOption(DESK_ACTORS.buyerNova.addr, opt.id, DESK_ACTORS.buyerVega.addr);
    } catch (err) {
      transferErr = (err as Error).message;
    }
    const stats = sim.getStats();
    return {
      id: vectorId,
      title: 'Post-Expiry Transfer & Self-Buy Wash',
      category: 'Lifecycle Guard',
      passed:
        selfBuyErr.includes('cannot buy own option') &&
        transferErr.includes('at or after expiryHeight') &&
        stats.conservationDiscrepancy === 0,
      summary: 'Blocked both writer self-buy and post-expiry position transfer',
      detail: `Self-buy: "${selfBuyErr}" · Transfer: "${transferErr}"`,
      conservationDiscrepancy: stats.conservationDiscrepancy,
    };
  }

  // double_claim_and_double_settle
  const opt = sim.writeOption({
    caller: DESK_ACTORS.writerAlpha.addr,
    isCall: true,
    assetSymbol: 'GNOT/USD',
    strikeE4: 25000,
    capSpreadE4: 5000,
    notionalUnits: 100,
    premiumUgnot: 60000,
    expiryHeight: 200010,
    settlementWindowBlocks: 10,
    attachedUgnot: 500000,
  });
  sim.buyOption(DESK_ACTORS.buyerNova.addr, opt.id, 60000);
  sim.advanceBlocks(10);
  sim.submitOraclePrice(DEFAULT_ORACLE_1, opt.id, 28000);
  sim.submitOraclePrice(DEFAULT_ORACLE_2, opt.id, 28000);
  sim.settleOption(DESK_ACTORS.buyerNova.addr, opt.id);
  let doubleSettleErr = '';
  try {
    sim.settleOption(DESK_ACTORS.buyerNova.addr, opt.id);
  } catch (err) {
    doubleSettleErr = (err as Error).message;
  }
  const claimed = sim.claim(DESK_ACTORS.buyerNova.addr);
  let doubleClaimErr = '';
  try {
    sim.claim(DESK_ACTORS.buyerNova.addr);
  } catch (err) {
    doubleClaimErr = (err as Error).message;
  }
  const stats = sim.getStats();
  return {
    id: vectorId,
    title: 'Double Settlement & CEI Re-Entrant Claim',
    category: 'CEI Accounting',
    passed:
      claimed === 300000 &&
      doubleSettleErr.includes('only LIVE options') &&
      doubleClaimErr.includes('no claimable ugnot balance') &&
      stats.conservationDiscrepancy === 0,
    summary: 'Zeroed claimable balance before send and blocked repeat settle/claim',
    detail: `Claimed: 300,000 ugnot · 2nd settle: "${doubleSettleErr}" · 2nd claim: "${doubleClaimErr}"`,
    conservationDiscrepancy: stats.conservationDiscrepancy,
  };
}
