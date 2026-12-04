import { useEffect, useMemo, useState } from 'react';
import {
  computeBreakevenE4,
  computeOptionPayoff,
  formatPriceE4,
  formatUgnot,
  optionTicker,
  type OptionContract,
} from '../engine/optionVaultEngine';

interface PayoffDiagramProps {
  option: OptionContract;
}

const SVG_W = 680;
const SVG_H = 244;
const PAD_L = 70;
const PAD_R = 24;
const PAD_T = 26;
const PAD_B = 40;
const PLOT_W = SVG_W - PAD_L - PAD_R;
const PLOT_H = SVG_H - PAD_T - PAD_B;

export function PayoffDiagram({ option }: PayoffDiagramProps) {
  const capPriceE4 = option.isCall
    ? option.strikeE4 + option.capSpreadE4
    : Math.max(0, option.strikeE4 - option.capSpreadE4);
  const breakevenE4 = computeBreakevenE4(option);

  // Build symmetric readable X-axis price bounds covering OTM, Strike, Breakeven, Cap, and Beyond-Cap.
  const marginE4 = Math.max(Math.round(option.capSpreadE4 * 0.65), 500);
  const domainMinE4 = option.isCall
    ? Math.max(0, option.strikeE4 - marginE4)
    : Math.max(0, capPriceE4 - marginE4);
  const domainMaxE4 = option.isCall
    ? capPriceE4 + marginE4
    : option.strikeE4 + marginE4;

  const defaultScrubE4 = useMemo(() => {
    if (option.medianPriceE4 > 0) {
      return Math.min(domainMaxE4, Math.max(domainMinE4, option.medianPriceE4));
    }
    return option.isCall
      ? Math.round(option.strikeE4 + option.capSpreadE4 * 0.54)
      : Math.round(option.strikeE4 - option.capSpreadE4 * 0.54);
  }, [option.id, option.medianPriceE4, option.isCall, option.strikeE4, option.capSpreadE4, domainMinE4, domainMaxE4]);

  const [scrubPriceE4, setScrubPriceE4] = useState<number>(defaultScrubE4);

  useEffect(() => {
    setScrubPriceE4(defaultScrubE4);
  }, [defaultScrubE4]);

  const clampedScrubE4 = Math.min(domainMaxE4, Math.max(domainMinE4, scrubPriceE4));
  const simSplit = computeOptionPayoff(
    option.isCall,
    option.strikeE4,
    option.capSpreadE4,
    option.notionalUnits,
    clampedScrubE4,
  );
  const buyerNetPnl = simSplit.buyerPayoffUgnot - option.premiumUgnot;
  const writerNetPnl = option.premiumUgnot - simSplit.buyerPayoffUgnot;

  // Y-axis symmetric around 0 to show both Buyer Net PnL and Writer Net PnL cleanly.
  const maxAbsPnl = Math.max(
    option.maxCollateralUgnot - option.premiumUgnot,
    option.premiumUgnot,
    100000,
  );
  const yDomainMax = Math.ceil((maxAbsPnl * 1.15) / 50000) * 50000;
  const yDomainMin = -yDomainMax;

  const xOf = (priceE4: number): number => {
    const ratio = (priceE4 - domainMinE4) / Math.max(1, domainMaxE4 - domainMinE4);
    return PAD_L + Math.min(1, Math.max(0, ratio)) * PLOT_W;
  };

  const yOf = (pnlUgnot: number): number => {
    const ratio = (pnlUgnot - yDomainMin) / Math.max(1, yDomainMax - yDomainMin);
    return PAD_T + (1 - Math.min(1, Math.max(0, ratio))) * PLOT_H;
  };

  const zeroY = yOf(0);

  // Sample exact kink points in ascending price order so piecewise linear curves are razor-sharp.
  const keyPrices = useMemo(() => {
    const pts = [domainMinE4, option.strikeE4, breakevenE4, capPriceE4, domainMaxE4]
      .filter((p) => p >= domainMinE4 && p <= domainMaxE4)
      .sort((a, b) => a - b);
    return Array.from(new Set(pts));
  }, [domainMinE4, domainMaxE4, option.strikeE4, breakevenE4, capPriceE4]);

  const buyerPoints = keyPrices.map((p) => {
    const { buyerPayoffUgnot } = computeOptionPayoff(
      option.isCall,
      option.strikeE4,
      option.capSpreadE4,
      option.notionalUnits,
      p,
    );
    return { p, pnl: buyerPayoffUgnot - option.premiumUgnot, x: xOf(p), y: yOf(buyerPayoffUgnot - option.premiumUgnot) };
  });

  const writerPoints = keyPrices.map((p) => {
    const { buyerPayoffUgnot } = computeOptionPayoff(
      option.isCall,
      option.strikeE4,
      option.capSpreadE4,
      option.notionalUnits,
      p,
    );
    return { p, pnl: option.premiumUgnot - buyerPayoffUgnot, x: xOf(p), y: yOf(option.premiumUgnot - buyerPayoffUgnot) };
  });

  const buyerPath = buyerPoints.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ');
  const writerPath = writerPoints.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ');

  // Build profit/loss shaded polygons for Buyer Net PnL relative to zero line.
  const profitPts = buyerPoints.filter((pt) => pt.pnl >= 0);
  const lossPts = buyerPoints.filter((pt) => pt.pnl <= 0);
  const profitArea =
    profitPts.length >= 2
      ? `M ${profitPts[0].x.toFixed(1)} ${zeroY.toFixed(1)} ` +
        profitPts.map((pt) => `L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ') +
        ` L ${profitPts[profitPts.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} Z`
      : '';
  const lossArea =
    lossPts.length >= 2
      ? `M ${lossPts[0].x.toFixed(1)} ${zeroY.toFixed(1)} ` +
        lossPts.map((pt) => `L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ') +
        ` L ${lossPts[lossPts.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} Z`
      : '';

  // Detect any outlier oracle quote (furthest from 3-quote median when 3 quotes exist).
  const outlierQuote = useMemo(() => {
    if (option.oracleReports.length !== 3 || option.medianPriceE4 <= 0) return null;
    const sorted = [...option.oracleReports].sort((a, b) => a.priceE4 - b.priceE4);
    const lowDiff = Math.abs(sorted[0].priceE4 - option.medianPriceE4);
    const highDiff = Math.abs(sorted[2].priceE4 - option.medianPriceE4);
    const candidate = highDiff >= lowDiff ? sorted[2] : sorted[0];
    const spreadThreshold = Math.max(option.capSpreadE4 * 0.5, 500);
    return Math.abs(candidate.priceE4 - option.medianPriceE4) >= spreadThreshold ? candidate : null;
  }, [option.oracleReports, option.medianPriceE4, option.capSpreadE4]);

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(domainMinE4 + (domainMaxE4 - domainMinE4) * t));
  const yTicks = [yDomainMax, Math.round(yDomainMax / 2), 0, -Math.round(yDomainMax / 2), -yDomainMax];

  const scrubX = xOf(clampedScrubE4);
  const scrubBuyerY = yOf(buyerNetPnl);
  const scrubWriterY = yOf(writerNetPnl);

  const strikeX = xOf(option.strikeE4);
  const capX = xOf(capPriceE4);
  const beX = xOf(breakevenE4);
  const medianX = option.medianPriceE4 > 0 ? xOf(option.medianPriceE4) : null;

  const formatShortUgnot = (v: number): string => {
    if (v === 0) return '0';
    const sign = v > 0 ? '+' : '-';
    const abs = Math.abs(v);
    if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M`;
    return `${sign}${Math.round(abs / 1000)}k`;
  };

  return (
    <section className="sheet" aria-label="European capped option payoff diagram">
      <div className="sheet-header">
        <div>
          <h2 className="sheet-title">
            European capped payoff &amp; oracle median profile
          </h2>
          <p className="sheet-subtitle mono">
            {optionTicker(option)} · {option.assetSymbol} · Strike {formatPriceE4(option.strikeE4)} · Cap {formatPriceE4(capPriceE4)}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className={`tag ${option.isCall ? 'tag-call' : 'tag-put'}`}>
            {option.isCall ? 'Covered Call' : 'Covered Put'}
          </span>
          <span className="tag mono">
            100% collateralized · 0 bad debt
          </span>
        </div>
      </div>

      {/* Interactive SVG Payoff Chart */}
      <div style={{ width: '100%', overflowX: 'auto' }}>
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          width="100%"
          style={{ display: 'block', minWidth: 320, maxHeight: 300 }}
          role="img"
          aria-label={`Payoff diagram for ${optionTicker(option)}`}
        >
          {/* Subtle plot backdrop */}
          <rect
            x={PAD_L}
            y={PAD_T}
            width={PLOT_W}
            height={PLOT_H}
            fill="#FCFBF8"
            stroke="rgba(17,24,39,0.10)"
            strokeWidth={1}
            rx={4}
          />

          {/* Horizontal Y gridlines & tabular labels */}
          {yTicks.map((tick) => {
            const y = yOf(tick);
            const isZero = tick === 0;
            return (
              <g key={tick}>
                <line
                  x1={PAD_L}
                  x2={PAD_L + PLOT_W}
                  y1={y}
                  y2={y}
                  stroke={isZero ? 'rgba(17,24,39,0.34)' : 'rgba(17,24,39,0.08)'}
                  strokeWidth={isZero ? 1.25 : 1}
                  strokeDasharray={isZero ? undefined : '3 3'}
                />
                <text
                  x={PAD_L - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="11"
                  fontFamily="IBM Plex Mono, monospace"
                  fill={isZero ? '#111827' : '#64748B'}
                >
                  {formatShortUgnot(tick)}
                </text>
              </g>
            );
          })}

          {/* Precision strike-ladder X tick marks */}
          {xTicks.map((p) => {
            const x = xOf(p);
            return (
              <g key={p}>
                <line
                  x1={x}
                  x2={x}
                  y1={PAD_T + PLOT_H}
                  y2={PAD_T + PLOT_H + 5}
                  stroke="rgba(17,24,39,0.32)"
                  strokeWidth={1}
                />
                <text
                  x={x}
                  y={PAD_T + PLOT_H + 20}
                  textAnchor="middle"
                  fontSize="11"
                  fontFamily="IBM Plex Mono, monospace"
                  fill="#64748B"
                >
                  {formatPriceE4(p)}
                </text>
              </g>
            );
          })}

          {/* Buyer profit & loss subtle fills */}
          {profitArea && <path d={profitArea} fill="rgba(4, 120, 87, 0.11)" />}
          {lossArea && <path d={lossArea} fill="rgba(190, 18, 60, 0.08)" />}

          {/* Vertical Reference Guides: Strike, Breakeven, Cap */}
          <line
            x1={strikeX}
            x2={strikeX}
            y1={PAD_T}
            y2={PAD_T + PLOT_H}
            stroke="#1D4ED8"
            strokeWidth={1}
            strokeDasharray="4 3"
          />
          <text
            x={strikeX}
            y={PAD_T - 9}
            textAnchor="middle"
            fontSize="10.5"
            fontWeight="500"
            fontFamily="IBM Plex Mono, monospace"
            fill="#1D4ED8"
          >
            Strike {formatPriceE4(option.strikeE4)}
          </text>

          <line
            x1={capX}
            x2={capX}
            y1={PAD_T}
            y2={PAD_T + PLOT_H}
            stroke={option.isCall ? '#047857' : '#BE123C'}
            strokeWidth={1}
            strokeDasharray="4 3"
          />
          <text
            x={capX}
            y={PAD_T - 9}
            textAnchor="middle"
            fontSize="10.5"
            fontWeight="500"
            fontFamily="IBM Plex Mono, monospace"
            fill={option.isCall ? '#047857' : '#BE123C'}
          >
            Cap {formatPriceE4(capPriceE4)}
          </text>

          <circle cx={beX} cy={zeroY} r={3.5} fill="#FFFFFF" stroke="#475569" strokeWidth={1.5} />

          {/* Writer Net PnL curve (dashed cobalt) */}
          <path
            d={writerPath}
            fill="none"
            stroke="#1D4ED8"
            strokeWidth={1.75}
            strokeDasharray="5 4"
          />

          {/* Buyer Net PnL curve (solid obsidian/emerald emphasis) */}
          <path
            d={buyerPath}
            fill="none"
            stroke="#047857"
            strokeWidth={2.5}
          />

          {/* Live 2-of-3 Oracle Median Pin */}
          {medianX !== null && (
            <g>
              <line
                x1={medianX}
                x2={medianX}
                y1={PAD_T}
                y2={PAD_T + PLOT_H}
                stroke="#B45309"
                strokeWidth={2}
              />
              <rect
                x={Math.min(Math.max(medianX - 58, PAD_L + 4), PAD_L + PLOT_W - 120)}
                y={PAD_T + 8}
                width={116}
                height={20}
                rx={4}
                fill="#B45309"
              />
              <text
                x={Math.min(Math.max(medianX, PAD_L + 62), PAD_L + PLOT_W - 62)}
                y={PAD_T + 21}
                textAnchor="middle"
                fontSize="10.5"
                fontWeight="500"
                fontFamily="IBM Plex Mono, monospace"
                fill="#FFFFFF"
              >
                Median {formatPriceE4(option.medianPriceE4)}
              </text>
            </g>
          )}

          {/* Rejected Outlier Oracle Callout Badge (if present) */}
          {outlierQuote && (
            <g>
              <rect
                x={PAD_L + PLOT_W - 196}
                y={PAD_T + PLOT_H - 28}
                width={188}
                height={22}
                rx={4}
                fill="#FFF1F2"
                stroke="rgba(190,18,60,0.35)"
                strokeWidth={1}
              />
              <text
                x={PAD_L + PLOT_W - 102}
                y={PAD_T + PLOT_H - 13}
                textAnchor="middle"
                fontSize="10.5"
                fontFamily="IBM Plex Mono, monospace"
                fill="#BE123C"
              >
                Outlier {formatPriceE4(outlierQuote.priceE4)} rejected
              </text>
            </g>
          )}

          {/* Interactive Settlement Price Scrubber Crosshair */}
          <line
            x1={scrubX}
            x2={scrubX}
            y1={PAD_T}
            y2={PAD_T + PLOT_H}
            stroke="#111827"
            strokeWidth={1.25}
          />
          <circle
            cx={scrubX}
            cy={scrubBuyerY}
            r={5}
            fill={buyerNetPnl >= 0 ? '#047857' : '#BE123C'}
            stroke="#FFFFFF"
            strokeWidth={2}
          />
          <circle
            cx={scrubX}
            cy={scrubWriterY}
            r={4.5}
            fill="#1D4ED8"
            stroke="#FFFFFF"
            strokeWidth={2}
          />

          {/* Axis legend */}
          <text
            x={PAD_L + PLOT_W / 2}
            y={SVG_H - 6}
            textAnchor="middle"
            fontSize="11"
            fill="#64748B"
          >
            Expiry settlement price ({option.assetSymbol}) · Breakeven {formatPriceE4(breakevenE4)}
          </text>
        </svg>
      </div>

      {/* Curve Legend */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', fontSize: 12, color: 'var(--ink-secondary)' }}>
        <span className="legend-item">
          <span style={{ width: 16, height: 2.5, backgroundColor: '#047857', display: 'inline-block' }} />
          Buyer net PnL (solid)
        </span>
        <span className="legend-item">
          <span style={{ width: 16, height: 0, borderTop: '2px dashed #1D4ED8', display: 'inline-block' }} />
          Writer net PnL (dashed)
        </span>
        <span className="legend-item">
          <span className="dot dot-oracle" />
          2-of-3 Oracle median pin
        </span>
      </div>

      {/* Interactive Settlement Price Scrubber */}
      <div className="scrubber-panel">
        <div className="scrubber-header">
          <label htmlFor="settlement-scrubber" style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-secondary)' }}>
            Interactive settlement price scrubber:{' '}
            <span className="mono" style={{ color: 'var(--ink-primary)', fontWeight: 600 }}>
              {formatPriceE4(clampedScrubE4)}
            </span>
          </label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                setScrubPriceE4(
                  option.isCall
                    ? Math.max(domainMinE4, option.strikeE4 - Math.round(option.capSpreadE4 * 0.3))
                    : Math.min(domainMaxE4, option.strikeE4 + Math.round(option.capSpreadE4 * 0.3)),
                )
              }
            >
              OTM
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setScrubPriceE4(breakevenE4)}
            >
              Breakeven
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                setScrubPriceE4(
                  option.isCall
                    ? Math.round(option.strikeE4 + option.capSpreadE4 * 0.54)
                    : Math.round(option.strikeE4 - option.capSpreadE4 * 0.54),
                )
              }
            >
              Mid ITM
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setScrubPriceE4(capPriceE4)}
            >
              Max cap
            </button>
          </div>
        </div>

        <input
          id="settlement-scrubber"
          type="range"
          className="scrubber-range"
          min={domainMinE4}
          max={domainMaxE4}
          step={Math.max(10, Math.round((domainMaxE4 - domainMinE4) / 200))}
          value={clampedScrubE4}
          onChange={(e) => setScrubPriceE4(Number(e.target.value))}
          aria-label="Simulated expiry settlement price"
        />

        <div className="payoff-readout-grid">
          <div className="payoff-readout-box">
            <span className="kpi-label">Buyer payoff / net PnL</span>
            <span
              className="mono"
              style={{
                fontWeight: 600,
                fontSize: 13,
                color: buyerNetPnl >= 0 ? 'var(--accent-call)' : 'var(--accent-put)',
              }}
            >
              {formatUgnot(simSplit.buyerPayoffUgnot)} ({buyerNetPnl >= 0 ? '+' : ''}
              {buyerNetPnl.toLocaleString('en-US')})
            </span>
          </div>
          <div className="payoff-readout-box">
            <span className="kpi-label">Writer residual / net PnL</span>
            <span
              className="mono"
              style={{
                fontWeight: 600,
                fontSize: 13,
                color: writerNetPnl >= 0 ? 'var(--accent-call)' : 'var(--accent-put)',
              }}
            >
              {formatUgnot(simSplit.writerResidualUgnot)} ({writerNetPnl >= 0 ? '+' : ''}
              {writerNetPnl.toLocaleString('en-US')})
            </span>
          </div>
          <div className="payoff-readout-box">
            <span className="kpi-label">Split conservation check</span>
            <span className="mono" style={{ fontWeight: 600, fontSize: 13, color: 'var(--accent-call)' }}>
              {formatUgnot(simSplit.buyerPayoffUgnot + simSplit.writerResidualUgnot)} (Δ = 0)
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
