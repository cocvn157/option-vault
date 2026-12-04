import type { VaultStats } from '../engine/optionVaultEngine';
import { formatGnot, formatUgnot } from '../engine/optionVaultEngine';

interface ConservationBarProps {
  stats: VaultStats;
}

export function ConservationBar({ stats }: ConservationBarProps) {
  const total = Math.max(stats.totalDepositedUgnot, 1);
  const lockedPct = (stats.lockedCollateralUgnot / total) * 100;
  const claimablePct = (stats.claimableUgnot / total) * 100;
  const claimedPct = (stats.claimedUgnot / total) * 100;

  return (
    <section className="conservation-strip" aria-label="4-bucket global conservation ledger">
      <div className="conservation-top">
        <div>
          <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink-primary)' }}>
            4-bucket global conservation invariant
          </span>
          <span style={{ marginLeft: 10, fontSize: 12, color: 'var(--ink-muted)' }} className="mono">
            LockedCollateral + Claimable + Claimed == TotalDeposited
          </span>
        </div>
        <span
          className={`tag mono ${stats.conservationDiscrepancy === 0 ? 'tag-call' : 'tag-put'}`}
          data-testid="conservation-delta-badge"
        >
          <span className={`dot ${stats.conservationDiscrepancy === 0 ? 'dot-call' : 'dot-put'}`} />
          {stats.conservationDiscrepancy === 0
            ? '0 ugnot discrepancy'
            : `${stats.conservationDiscrepancy} ugnot discrepancy`}
        </span>
      </div>

      <div className="conservation-bar-track" role="img" aria-label="Proportional vault collateral buckets">
        <div className="conservation-seg-locked" style={{ width: `${lockedPct}%` }} title={`Locked Collateral: ${formatUgnot(stats.lockedCollateralUgnot)}`} />
        <div className="conservation-seg-claimable" style={{ width: `${claimablePct}%` }} title={`Claimable (CEI): ${formatUgnot(stats.claimableUgnot)}`} />
        <div className="conservation-seg-claimed" style={{ width: `${claimedPct}%` }} title={`Claimed: ${formatUgnot(stats.claimedUgnot)}`} />
      </div>

      <div className="conservation-legend">
        <span className="legend-item">
          <span className="dot dot-strike" />
          <span>Locked collateral:</span>
          <strong className="mono" style={{ fontWeight: 500, color: 'var(--ink-primary)' }}>
            {formatUgnot(stats.lockedCollateralUgnot)}
          </strong>
        </span>
        <span className="legend-item">
          <span className="dot dot-oracle" />
          <span>Claimable (CEI):</span>
          <strong className="mono" style={{ fontWeight: 500, color: 'var(--ink-primary)' }}>
            {formatUgnot(stats.claimableUgnot)}
          </strong>
        </span>
        <span className="legend-item">
          <span className="dot dot-call" />
          <span>Claimed:</span>
          <strong className="mono" style={{ fontWeight: 500, color: 'var(--ink-primary)' }}>
            {formatUgnot(stats.claimedUgnot)}
          </strong>
        </span>
        <span className="legend-item" style={{ marginLeft: 'auto' }}>
          <span>Total deposited:</span>
          <strong className="mono" style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>
            {formatUgnot(stats.totalDepositedUgnot)} ({formatGnot(stats.totalDepositedUgnot)})
          </strong>
        </span>
      </div>
    </section>
  );
}
