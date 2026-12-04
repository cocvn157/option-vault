import { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  BookOpen,
  FastForward,
  FilePlus2,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Wallet,
} from 'lucide-react';
import { ConservationBar } from './components/ConservationBar';
import { GnowebPreview } from './components/GnowebPreview';
import { PayoffDiagram } from './components/PayoffDiagram';
import { SafetyLab } from './components/SafetyLab';
import {
  CHAIN_ID,
  DESK_ACTORS,
  REALM_PATH,
  actorLabel,
  computeBreakevenE4,
  createSeededDeskVault,
  formatGnot,
  formatPriceE4,
  formatUgnot,
  optionTicker,
  shortAddr,
  shortDigest,
  type OptionContract,
  type OptionStatus,
  type OptionVaultEngine,
} from './engine/optionVaultEngine';

type ActiveTab = 'desk' | 'write' | 'safety' | 'gnoweb';

interface BannerState {
  tone: 'success' | 'error';
  message: string;
}

function statusTagClass(status: OptionStatus): string {
  switch (status) {
    case 'OPEN':
      return 'tag-strike';
    case 'LIVE':
      return 'tag-oracle';
    case 'SETTLED_ITM':
      return 'tag-call';
    case 'SETTLED_OTM':
    case 'CANCELLED':
      return '';
    case 'EXPIRED_ORACLE_REFUND':
      return 'tag-put';
  }
}

function statusDotClass(status: OptionStatus): string {
  switch (status) {
    case 'OPEN':
      return 'dot-strike';
    case 'LIVE':
      return 'dot-oracle';
    case 'SETTLED_ITM':
      return 'dot-call';
    case 'EXPIRED_ORACLE_REFUND':
      return 'dot-put';
    default:
      return 'dot-muted';
  }
}

function defaultOracleQuotesForOption(opt: OptionContract): [string, string, string] {
  if (opt.assetSymbol === 'GNOT/USD' && opt.isCall && opt.strikeE4 === 25000) {
    return ['27500', '999999', '27700'];
  }
  const mid = opt.isCall
    ? opt.strikeE4 + Math.round(opt.capSpreadE4 * 0.5)
    : Math.max(100, opt.strikeE4 - Math.round(opt.capSpreadE4 * 0.5));
  const mid2 = mid + Math.max(100, Math.round(opt.capSpreadE4 * 0.04));
  const outlier = mid * 3 + 50000;
  return [String(mid), String(outlier), String(mid2)];
}

export function App() {
  const [vault, setVault] = useState<OptionVaultEngine>(() => createSeededDeskVault());
  const [activeTab, setActiveTab] = useState<ActiveTab>('desk');
  const [selectedOptionId, setSelectedOptionId] = useState<number>(2);
  const [buyerActor, setBuyerActor] = useState<string>(DESK_ACTORS.buyerNova.addr);
  const [transferTarget, setTransferTarget] = useState<string>(DESK_ACTORS.buyerVega.addr);
  const [banner, setBanner] = useState<BannerState | null>(null);

  // Per-option oracle quote drafts keyed by option id
  const [oracleDrafts, setOracleDrafts] = useState<Record<number, [string, string, string]>>({});

  // Write Option Form State
  const [writeWriter, setWriteWriter] = useState<string>(DESK_ACTORS.writerAlpha.addr);
  const [writeIsCall, setWriteIsCall] = useState<boolean>(true);
  const [writeAsset, setWriteAsset] = useState<string>('GNOT/USD');
  const [writeStrikeE4, setWriteStrikeE4] = useState<string>('26000');
  const [writeCapSpreadE4, setWriteCapSpreadE4] = useState<string>('5000');
  const [writeNotional, setWriteNotional] = useState<string>('200');
  const [writePremium, setWritePremium] = useState<string>('165000');
  const [writeDuration, setWriteDuration] = useState<string>('25');
  const [writeWindow, setWriteWindow] = useState<string>('15');

  const stats = useMemo(() => vault.getStats(), [vault]);
  const options = useMemo(() => vault.listOptions(), [vault]);
  const balances = useMemo(() => vault.getAllBalances(), [vault]);

  const selectedOption = useMemo(
    () => options.find((o) => o.id === selectedOptionId) ?? options[0] ?? null,
    [options, selectedOptionId],
  );

  const currentDrafts: [string, string, string] = useMemo(() => {
    if (!selectedOption) return ['27500', '999999', '27700'];
    return oracleDrafts[selectedOption.id] ?? defaultOracleQuotesForOption(selectedOption);
  }, [oracleDrafts, selectedOption]);

  const mutateVault = (fn: (next: OptionVaultEngine) => string) => {
    try {
      const next = vault.clone();
      const message = fn(next);
      setVault(next);
      setBanner({ tone: 'success', message });
    } catch (err) {
      setBanner({ tone: 'error', message: (err as Error).message });
    }
  };

  const handleAdvanceBlocks = (delta: number) => {
    mutateVault((next) => {
      const h = next.advanceBlocks(delta);
      return `Advanced chain height by +${delta} blocks to #${h.toLocaleString('en-US')}`;
    });
  };

  const handleReset = () => {
    const fresh = createSeededDeskVault();
    setVault(fresh);
    setSelectedOptionId(2);
    setOracleDrafts({});
    setBanner({ tone: 'success', message: 'Reset OptionVault desk state to block #142,800 with 0 ugnot discrepancy' });
  };

  const handleBuyOption = (opt: OptionContract) => {
    const buyer = buyerActor === opt.writer ? DESK_ACTORS.buyerNova.addr : buyerActor;
    mutateVault((next) => {
      next.buyOption(buyer, opt.id, opt.premiumUgnot);
      return `Purchased Option #${opt.id} as ${actorLabel(buyer)} · Credited ${formatUgnot(opt.premiumUgnot)} premium to ${actorLabel(opt.writer)} CEI ledger`;
    });
  };

  const handleCancelUnfilled = (opt: OptionContract) => {
    mutateVault((next) => {
      const refunded = next.cancelUnfilled(opt.writer, opt.id);
      return `Cancelled unfilled Option #${opt.id} · Routed ${formatUgnot(refunded)} collateral to ${actorLabel(opt.writer)} pull-claim`;
    });
  };

  const handleTransferOption = (opt: OptionContract) => {
    mutateVault((next) => {
      next.transferOption(opt.buyer, opt.id, transferTarget);
      return `Transferred Option #${opt.id} from ${actorLabel(opt.buyer)} to ${actorLabel(transferTarget)}`;
    });
  };

  const handleSubmitOracle = (opt: OptionContract, oracleIndex: number) => {
    const oracleAddr = opt.oracles[oracleIndex];
    const rawPrice = Number(currentDrafts[oracleIndex]);
    mutateVault((next) => {
      const count = next.submitOraclePrice(oracleAddr, opt.id, rawPrice);
      const updated = next.getOption(opt.id);
      const medianText =
        updated.medianPriceE4 > 0 ? ` · Provisional median ${formatPriceE4(updated.medianPriceE4)}` : '';
      return `Oracle ${oracleIndex + 1} quoted ${formatPriceE4(rawPrice)} for Option #${opt.id} (${count}/3 reports)${medianText}`;
    });
  };

  const handleSettleOption = (opt: OptionContract) => {
    mutateVault((next) => {
      const settled = next.settleOption(DESK_ACTORS.outsider.addr, opt.id);
      if (settled.status === 'EXPIRED_ORACLE_REFUND') {
        return `Option #${opt.id} finalized as EXPIRED_ORACLE_REFUND · Returned ${formatUgnot(settled.writerResidualUgnot)} to ${actorLabel(settled.writer)}`;
      }
      return `Settled Option #${opt.id} (${settled.status}) at median ${formatPriceE4(settled.medianPriceE4)} · Buyer ${formatUgnot(settled.buyerPayoffUgnot)} + Writer ${formatUgnot(settled.writerResidualUgnot)} (Δ = 0 ugnot)`;
    });
  };

  const handleClaim = (addr: string) => {
    mutateVault((next) => {
      const amount = next.claim(addr);
      return `CEI Claim() transferred ${formatUgnot(amount)} to ${actorLabel(addr)} · 0 ugnot discrepancy`;
    });
  };

  const handleWriteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const strikeE4 = Number(writeStrikeE4);
    const capSpreadE4 = Number(writeCapSpreadE4);
    const notionalUnits = Number(writeNotional);
    const premiumUgnot = Number(writePremium);
    const duration = Number(writeDuration);
    const windowBlocks = Number(writeWindow);
    const maxCollateral = capSpreadE4 * notionalUnits;

    mutateVault((next) => {
      const created = next.writeOption({
        caller: writeWriter,
        isCall: writeIsCall,
        assetSymbol: writeAsset,
        strikeE4,
        capSpreadE4,
        notionalUnits,
        premiumUgnot,
        expiryHeight: next.blockHeight + duration,
        settlementWindowBlocks: windowBlocks,
        attachedUgnot: maxCollateral,
      });
      setSelectedOptionId(created.id);
      setActiveTab('desk');
      return `Minted Option #${created.id} (${optionTicker(created)}) with ${formatUgnot(created.maxCollateralUgnot)} locked collateral`;
    });
  };

  const previewMaxCollateral = Math.max(0, Number(writeCapSpreadE4) * Number(writeNotional));
  const previewBreakeven =
    Number(writeNotional) > 0
      ? computeBreakevenE4({
          isCall: writeIsCall,
          strikeE4: Number(writeStrikeE4) || 0,
          premiumUgnot: Number(writePremium) || 0,
          notionalUnits: Number(writeNotional) || 1,
        })
      : 0;

  const updateOracleDraft = (optId: number, idx: number, value: string) => {
    setOracleDrafts((prev) => {
      const base: [string, string, string] = prev[optId]
        ? ([...prev[optId]] as [string, string, string])
        : ([...currentDrafts] as [string, string, string]);
      base[idx] = value;
      return { ...prev, [optId]: base };
    });
  };

  return (
    <div className="app-shell">
      {/* Quiet Institutional Topbar */}
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <span className="brand-mark" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <path
                  d="M2.5 13.5H6.5L11.5 5.5H15.5"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="6.5" cy="13.5" r="1.5" fill="currentColor" />
                <circle cx="11.5" cy="5.5" r="1.5" fill="currentColor" />
              </svg>
            </span>
            <div>
              <div className="brand-title">OptionVault</div>
              <div className="brand-meta mono">
                European Capped Options · {CHAIN_ID} · {REALM_PATH.split('/').slice(-2).join('/')}
              </div>
            </div>
          </div>

          <div className="topbar-controls">
            <div className="block-meter" data-testid="block-height-meter">
              <span>Block</span>
              <span className="block-value">#{stats.blockHeight.toLocaleString('en-US')}</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => handleAdvanceBlocks(5)}
                title="Advance chain by 5 blocks"
              >
                +5
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => handleAdvanceBlocks(20)}
                title="Advance chain by 20 blocks"
                data-testid="advance-20-btn"
              >
                +20
              </button>
            </div>

            <button type="button" className="btn btn-sm" onClick={handleReset}>
              <RotateCcw size={14} strokeWidth={1.5} />
              Reset desk
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">
        {/* Quiet Hairline Tab Navigation */}
        <div className="tab-bar">
          <nav className="tab-list" aria-label="OptionVault sections">
            <button
              type="button"
              className={`tab-btn ${activeTab === 'desk' ? 'active' : ''}`}
              onClick={() => setActiveTab('desk')}
              data-testid="tab-desk"
            >
              <BookOpen size={16} strokeWidth={1.5} />
              Trading desk
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'write' ? 'active' : ''}`}
              onClick={() => setActiveTab('write')}
              data-testid="tab-write"
            >
              <FilePlus2 size={16} strokeWidth={1.5} />
              Write option
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'safety' ? 'active' : ''}`}
              onClick={() => setActiveTab('safety')}
              data-testid="tab-safety"
            >
              <ShieldCheck size={16} strokeWidth={1.5} />
              Safety lab
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'gnoweb' ? 'active' : ''}`}
              onClick={() => setActiveTab('gnoweb')}
              data-testid="tab-gnoweb"
            >
              <Terminal size={16} strokeWidth={1.5} />
              Gnoweb &amp; CLI
            </button>
          </nav>

          <div className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)', paddingBottom: 6 }}>
            Audit head {shortDigest(stats.latestAuditDigest)} · {stats.auditCount} events
          </div>
        </div>

        {/* Live Action Feedback Banner */}
        {banner && (
          <div className={`status-banner ${banner.tone}`} role="status" data-testid="status-banner">
            <span>{banner.message}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setBanner(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Compact 4-Card KPI Strip */}
        <section className="kpi-grid" aria-label="Vault accounting summary">
          <div className="kpi-card">
            <span className="kpi-label">Total deposited</span>
            <span className="kpi-value">{formatUgnot(stats.totalDepositedUgnot)}</span>
            <span className="kpi-sub mono">{formatGnot(stats.totalDepositedUgnot)} cumulative inflow</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Locked collateral</span>
            <span className="kpi-value">{formatUgnot(stats.lockedCollateralUgnot)}</span>
            <span className="kpi-sub">
              {stats.openOptionCount} open · {stats.liveOptionCount} live contracts (100% covered)
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Claimable (CEI pull-ledger)</span>
            <span className="kpi-value">{formatUgnot(stats.claimableUgnot)}</span>
            <span className="kpi-sub">
              {formatUgnot(stats.claimedUgnot)} withdrawn via Claim()
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Conservation discrepancy</span>
            <span className={`kpi-value ${stats.conservationDiscrepancy === 0 ? 'emerald' : ''}`}>
              {stats.conservationDiscrepancy} ugnot
            </span>
            <span className="kpi-sub">
              {stats.settledItmCount} ITM · {stats.settledOtmCount} OTM · {stats.expiredRefundCount} timeout refunds
            </span>
          </div>
        </section>

        {/* Global 4-Bucket Conservation Strip */}
        <ConservationBar stats={stats} />

        {/* TAB 1: TRADING DESK */}
        {activeTab === 'desk' && selectedOption && (
          <>
            <div className="desk-primary-grid">
              {/* Hero SVG Capped Payoff & Oracle Median Diagram */}
              <PayoffDiagram option={selectedOption} />

              {/* Right Column: Dynamic Contract Execution Ticket */}
              <section className="sheet" aria-label="Contract execution ticket">
                <div className="sheet-header">
                  <div>
                    <h2 className="sheet-title">
                      Contract ticket · Option #{selectedOption.id}
                    </h2>
                    <p className="sheet-subtitle mono">{optionTicker(selectedOption)}</p>
                  </div>
                  <span className={`tag mono ${statusTagClass(selectedOption.status)}`} data-testid="selected-option-status">
                    <span className={`dot ${statusDotClass(selectedOption.status)}`} />
                    {selectedOption.status}
                  </span>
                </div>

                {/* Structured Contract Terms */}
                <div className="spec-grid">
                  <div className="spec-row">
                    <span className="spec-key">Writer</span>
                    <span className="spec-val">{actorLabel(selectedOption.writer)}</span>
                  </div>
                  <div className="spec-row">
                    <span className="spec-key">Buyer</span>
                    <span className="spec-val">
                      {selectedOption.buyer ? actorLabel(selectedOption.buyer) : 'Unfilled'}
                    </span>
                  </div>
                  <div className="spec-row">
                    <span className="spec-key">Max collateral</span>
                    <span className="spec-val">{formatUgnot(selectedOption.maxCollateralUgnot)}</span>
                  </div>
                  <div className="spec-row">
                    <span className="spec-key">Premium</span>
                    <span className="spec-val">{formatUgnot(selectedOption.premiumUgnot)}</span>
                  </div>
                  <div className="spec-row">
                    <span className="spec-key">Expiry block</span>
                    <span className="spec-val">#{selectedOption.expiryHeight.toLocaleString('en-US')}</span>
                  </div>
                  <div className="spec-row">
                    <span className="spec-key">Oracle window</span>
                    <span className="spec-val">
                      #{selectedOption.expiryHeight}..#{selectedOption.settlementDeadline}
                    </span>
                  </div>
                </div>

                {/* Lifecycle Stage 1: OPEN */}
                {selectedOption.status === 'OPEN' && (
                  <div className="action-box">
                    <div className="field-group">
                      <label htmlFor="buyer-select" className="field-label">
                        Buy contract as
                      </label>
                      <select
                        id="buyer-select"
                        className="select"
                        value={buyerActor}
                        onChange={(e) => setBuyerActor(e.target.value)}
                      >
                        <option value={DESK_ACTORS.buyerNova.addr}>{DESK_ACTORS.buyerNova.label}</option>
                        <option value={DESK_ACTORS.buyerVega.addr}>{DESK_ACTORS.buyerVega.label}</option>
                        <option value={DESK_ACTORS.outsider.addr}>{DESK_ACTORS.outsider.label}</option>
                      </select>
                    </div>
                    <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-secondary)' }}>
                      Paying exact premium ({formatUgnot(selectedOption.premiumUgnot)}) transfers ownership and immediately credits the writer&apos;s CEI pull-claim balance.
                    </p>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ flex: 1 }}
                        disabled={stats.blockHeight >= selectedOption.expiryHeight}
                        onClick={() => handleBuyOption(selectedOption)}
                        data-testid="buy-option-btn"
                      >
                        Buy option ({formatUgnot(selectedOption.premiumUgnot)})
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-outline"
                        onClick={() => handleCancelUnfilled(selectedOption)}
                        data-testid="cancel-option-btn"
                      >
                        Cancel unfilled
                      </button>
                    </div>
                  </div>
                )}

                {/* Lifecycle Stage 2: LIVE BEFORE EXPIRY */}
                {selectedOption.status === 'LIVE' && stats.blockHeight < selectedOption.expiryHeight && (
                  <div className="action-box">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontSize: 13, fontWeight: 500 }}>
                        Active position · {selectedOption.expiryHeight - stats.blockHeight} blocks until expiry
                      </span>
                      <button
                        type="button"
                        className="btn btn-amber btn-sm"
                        onClick={() => handleAdvanceBlocks(selectedOption.expiryHeight - stats.blockHeight)}
                        data-testid="advance-to-expiry-btn"
                      >
                        <FastForward size={14} strokeWidth={1.5} />
                        Advance to expiry (+{selectedOption.expiryHeight - stats.blockHeight})
                      </button>
                    </div>

                    <div className="field-group">
                      <label htmlFor="transfer-select" className="field-label">
                        Secondary transfer before expiry (owner: {actorLabel(selectedOption.buyer)})
                      </label>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <select
                          id="transfer-select"
                          className="select"
                          value={transferTarget}
                          onChange={(e) => setTransferTarget(e.target.value)}
                        >
                          {[DESK_ACTORS.buyerNova, DESK_ACTORS.buyerVega, DESK_ACTORS.outsider]
                            .filter((a) => a.addr !== selectedOption.buyer && a.addr !== selectedOption.writer)
                            .map((a) => (
                              <option key={a.addr} value={a.addr}>
                                {a.label}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => handleTransferOption(selectedOption)}
                          data-testid="transfer-option-btn"
                        >
                          <ArrowRightLeft size={14} strokeWidth={1.5} />
                          Transfer
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Lifecycle Stage 3: LIVE AT/AFTER EXPIRY -> 2-of-3 ORACLE QUORUM & SETTLEMENT */}
                {selectedOption.status === 'LIVE' && stats.blockHeight >= selectedOption.expiryHeight && (
                  <div className="action-box">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontSize: 13, fontWeight: 500 }}>
                        2-of-3 Oracle settlement window ({selectedOption.oracleReports.length}/3 reported)
                      </span>
                      {selectedOption.medianPriceE4 > 0 && (
                        <span className="tag tag-oracle mono" data-testid="provisional-median-tag">
                          Median {formatPriceE4(selectedOption.medianPriceE4)}
                        </span>
                      )}
                    </div>

                    {stats.blockHeight <= selectedOption.settlementDeadline ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {selectedOption.oracles.map((oracleAddr, idx) => {
                          const existing = selectedOption.oracleReports.find((r) => r.oracle === oracleAddr);
                          return (
                            <div key={oracleAddr} className="oracle-row">
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-primary)' }}>
                                  Oracle {idx + 1}
                                  {idx === 1 && !existing ? ' (outlier test)' : ''}
                                </div>
                                <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                                  {shortAddr(oracleAddr)}
                                </div>
                              </div>

                              {existing ? (
                                <span className="mono" style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-primary)' }}>
                                  {formatPriceE4(existing.priceE4)} (#{existing.submittedHeight})
                                </span>
                              ) : (
                                <input
                                  type="number"
                                  className="input input-mono"
                                  style={{ height: 28, fontSize: 12 }}
                                  value={currentDrafts[idx]}
                                  onChange={(e) => updateOracleDraft(selectedOption.id, idx, e.target.value)}
                                  aria-label={`Oracle ${idx + 1} priceE4`}
                                />
                              )}

                              {existing ? (
                                <span className="tag tag-call">Quoted</span>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => handleSubmitOracle(selectedOption, idx)}
                                  data-testid={`submit-oracle-${idx}`}
                                >
                                  Submit
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p style={{ margin: 0, fontSize: 12, color: 'var(--accent-put)' }}>
                        Settlement deadline #{selectedOption.settlementDeadline} passed with {selectedOption.oracleReports.length}/3 quotes. Stale quotes are blocked.
                      </p>
                    )}

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-emerald"
                        style={{ flex: 1 }}
                        disabled={
                          selectedOption.oracleReports.length < 2 &&
                          stats.blockHeight <= selectedOption.settlementDeadline
                        }
                        onClick={() => handleSettleOption(selectedOption)}
                        data-testid="settle-option-btn"
                      >
                        {selectedOption.oracleReports.length >= 2
                          ? 'Settle option at median price'
                          : stats.blockHeight > selectedOption.settlementDeadline
                            ? 'Trigger EXPIRED_ORACLE_REFUND'
                            : 'Awaiting 2-of-3 quorum'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Lifecycle Stage 4: FINALIZED SETTLEMENT RECEIPT */}
                {(selectedOption.status === 'SETTLED_ITM' ||
                  selectedOption.status === 'SETTLED_OTM' ||
                  selectedOption.status === 'CANCELLED' ||
                  selectedOption.status === 'EXPIRED_ORACLE_REFUND') && (
                  <div className="action-box">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontSize: 13, fontWeight: 600 }}>Final settlement receipt</span>
                      <span className="tag tag-call mono">Δ = 0 ugnot</span>
                    </div>

                    <div className="spec-grid">
                      <div className="spec-row">
                        <span className="spec-key">Settled block</span>
                        <span className="spec-val">#{selectedOption.settledHeight.toLocaleString('en-US')}</span>
                      </div>
                      <div className="spec-row">
                        <span className="spec-key">Median price</span>
                        <span className="spec-val">
                          {selectedOption.medianPriceE4 > 0 ? formatPriceE4(selectedOption.medianPriceE4) : '—'}
                        </span>
                      </div>
                      <div className="spec-row">
                        <span className="spec-key">Buyer payoff</span>
                        <span className="spec-val" style={{ color: 'var(--accent-call)' }}>
                          {formatUgnot(selectedOption.buyerPayoffUgnot)}
                        </span>
                      </div>
                      <div className="spec-row">
                        <span className="spec-key">Writer residual</span>
                        <span className="spec-val">{formatUgnot(selectedOption.writerResidualUgnot)}</span>
                      </div>
                    </div>

                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      Receipt digest: {shortDigest(selectedOption.latestReceiptDigest)} · Sum ={' '}
                      {formatUgnot(selectedOption.buyerPayoffUgnot + selectedOption.writerResidualUgnot)}
                    </div>
                  </div>
                )}
              </section>
            </div>

            {/* Bottom Asymmetric Grid: Orderbook Table + CEI Pull-Claim Ledger */}
            <div className="desk-secondary-grid">
              <section className="sheet" aria-label="Option series orderbook">
                <div className="sheet-header">
                  <div>
                    <h2 className="sheet-title">Option series orderbook</h2>
                    <p className="sheet-subtitle">
                      Select any contract to inspect its capped payoff curve, oracle quotes, and execution ticket
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setActiveTab('write')}
                  >
                    <FilePlus2 size={14} strokeWidth={1.5} />
                    Write new option
                  </button>
                </div>

                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Contract</th>
                        <th>Status</th>
                        <th className="right">Strike</th>
                        <th className="right">Cap spread</th>
                        <th className="right">Collateral</th>
                        <th className="right">Premium</th>
                        <th className="right">Expiry</th>
                        <th className="right">Payoff split</th>
                      </tr>
                    </thead>
                    <tbody>
                      {options.map((opt) => {
                        const isSelected = opt.id === selectedOption.id;
                        return (
                          <tr
                            key={opt.id}
                            className={isSelected ? 'selected' : ''}
                            onClick={() => setSelectedOptionId(opt.id)}
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedOptionId(opt.id);
                              }
                            }}
                            data-testid={`option-row-${opt.id}`}
                          >
                            <td>
                              <div className="mono" style={{ fontWeight: 500, fontSize: 12.5 }}>
                                {optionTicker(opt)}
                              </div>
                              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                                {opt.assetSymbol} · {opt.isCall ? 'Call' : 'Put'}
                              </div>
                            </td>
                            <td>
                              <span className={`tag mono ${statusTagClass(opt.status)}`}>
                                <span className={`dot ${statusDotClass(opt.status)}`} />
                                {opt.status}
                              </span>
                            </td>
                            <td className="right mono">{formatPriceE4(opt.strikeE4)}</td>
                            <td className="right mono">{formatPriceE4(opt.capSpreadE4)}</td>
                            <td className="right mono">{opt.maxCollateralUgnot.toLocaleString('en-US')}</td>
                            <td className="right mono">{opt.premiumUgnot.toLocaleString('en-US')}</td>
                            <td className="right mono">#{opt.expiryHeight.toLocaleString('en-US')}</td>
                            <td className="right mono">
                              {opt.status === 'OPEN' || opt.status === 'LIVE'
                                ? 'Locked'
                                : `${opt.buyerPayoffUgnot.toLocaleString('en-US')} / ${opt.writerResidualUgnot.toLocaleString('en-US')}`}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* CEI Pull-Claim Counterparty Ledger */}
              <section className="sheet" aria-label="CEI pull-claim settlement ledger">
                <div className="sheet-header">
                  <div>
                    <h2 className="sheet-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Wallet size={16} strokeWidth={1.5} />
                      CEI pull-claim ledger
                    </h2>
                    <p className="sheet-subtitle">
                      State zeroes before banker transfer on Claim()
                    </p>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {balances.map((b) => (
                    <div
                      key={b.addr}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 8,
                        border: '1px solid var(--border-hairline)',
                        backgroundColor: b.claimableUgnot > 0 ? 'var(--bg-well)' : 'var(--bg-sheet)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-primary)' }}>{b.label}</div>
                        <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          Claimable: <strong style={{ color: 'var(--ink-primary)' }}>{b.claimableUgnot.toLocaleString('en-US')}</strong> · Claimed: {b.claimedUgnot.toLocaleString('en-US')}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`btn btn-sm ${b.claimableUgnot > 0 ? 'btn-emerald' : ''}`}
                        disabled={b.claimableUgnot <= 0}
                        onClick={() => handleClaim(b.addr)}
                        data-testid={`claim-btn-${b.addr}`}
                      >
                        Claim
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </>
        )}

        {/* TAB 2: WRITE OPTION */}
        {activeTab === 'write' && (
          <section className="sheet" aria-label="Write 100%-collateralized European option">
            <div className="sheet-header">
              <div>
                <h2 className="sheet-title">Write 100%-collateralized European option</h2>
                <p className="sheet-subtitle">
                  Locks exact capSpreadE4 × notionalUnits ugnot collateral upfront; snapshots current 3-oracle quorum
                </p>
              </div>
              <span className="tag mono tag-call">Zero liquidation risk</span>
            </div>

            <form onSubmit={handleWriteSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="form-grid">
                <div className="field-group">
                  <label htmlFor="write-writer" className="field-label">Writer address</label>
                  <select
                    id="write-writer"
                    className="select"
                    value={writeWriter}
                    onChange={(e) => setWriteWriter(e.target.value)}
                  >
                    <option value={DESK_ACTORS.writerAlpha.addr}>{DESK_ACTORS.writerAlpha.label}</option>
                    <option value={DESK_ACTORS.writerBeta.addr}>{DESK_ACTORS.writerBeta.label}</option>
                  </select>
                </div>

                <div className="field-group">
                  <label htmlFor="write-type" className="field-label">Option style</label>
                  <select
                    id="write-type"
                    className="select"
                    value={writeIsCall ? 'CALL' : 'PUT'}
                    onChange={(e) => setWriteIsCall(e.target.value === 'CALL')}
                  >
                    <option value="CALL">European Capped Call</option>
                    <option value="PUT">European Capped Put</option>
                  </select>
                </div>

                <div className="field-group">
                  <label htmlFor="write-asset" className="field-label">Underlying asset symbol</label>
                  <input
                    id="write-asset"
                    type="text"
                    className="input input-mono"
                    value={writeAsset}
                    onChange={(e) => setWriteAsset(e.target.value)}
                    required
                  />
                </div>

                <div className="field-group">
                  <label htmlFor="write-strike" className="field-label">Strike price (priceE4, e.g. 26000 = $2.6000)</label>
                  <input
                    id="write-strike"
                    type="number"
                    className="input input-mono"
                    value={writeStrikeE4}
                    onChange={(e) => setWriteStrikeE4(e.target.value)}
                    min={1}
                    required
                  />
                </div>

                <div className="field-group">
                  <label htmlFor="write-cap" className="field-label">Cap spread (priceE4, max payoff width)</label>
                  <input
                    id="write-cap"
                    type="number"
                    className="input input-mono"
                    value={writeCapSpreadE4}
                    onChange={(e) => setWriteCapSpreadE4(e.target.value)}
                    min={1}
                    required
                  />
                </div>

                <div className="field-group">
                  <label htmlFor="write-notional" className="field-label">Notional units (ugnot per 1e-4 spread)</label>
                  <input
                    id="write-notional"
                    type="number"
                    className="input input-mono"
                    value={writeNotional}
                    onChange={(e) => setWriteNotional(e.target.value)}
                    min={1}
                    required
                  />
                </div>

                <div className="field-group">
                  <label htmlFor="write-premium" className="field-label">Ask premium (ugnot)</label>
                  <input
                    id="write-premium"
                    type="number"
                    className="input input-mono"
                    value={writePremium}
                    onChange={(e) => setWritePremium(e.target.value)}
                    min={1}
                    required
                  />
                </div>

                <div className="field-group">
                  <label htmlFor="write-duration" className="field-label">Expiry offset (blocks from #{stats.blockHeight})</label>
                  <input
                    id="write-duration"
                    type="number"
                    className="input input-mono"
                    value={writeDuration}
                    onChange={(e) => setWriteDuration(e.target.value)}
                    min={1}
                    max={500000}
                    required
                  />
                </div>

                <div className="field-group">
                  <label htmlFor="write-window" className="field-label">Oracle settlement window (5..10000 blocks)</label>
                  <input
                    id="write-window"
                    type="number"
                    className="input input-mono"
                    value={writeWindow}
                    onChange={(e) => setWriteWindow(e.target.value)}
                    min={5}
                    max={10000}
                    required
                  />
                </div>
              </div>

              <div className="spec-grid">
                <div className="spec-row">
                  <span className="spec-key">Required collateral (100% covered)</span>
                  <span className="spec-val">{formatUgnot(previewMaxCollateral)}</span>
                </div>
                <div className="spec-row">
                  <span className="spec-key">Buyer breakeven price</span>
                  <span className="spec-val">{formatPriceE4(previewBreakeven)}</span>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button type="button" className="btn" onClick={() => setActiveTab('desk')}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" data-testid="submit-write-option-btn">
                  Mint &amp; lock {formatUgnot(previewMaxCollateral)}
                </button>
              </div>
            </form>
          </section>
        )}

        {/* TAB 3: ADVERSARIAL SAFETY LAB */}
        {activeTab === 'safety' && <SafetyLab />}

        {/* TAB 4: GNOWEB & CLI */}
        {activeTab === 'gnoweb' && <GnowebPreview vault={vault} selectedOption={selectedOption} />}
      </main>
    </div>
  );
}
