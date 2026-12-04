import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import { DESK_ACTORS } from './engine/optionVaultEngine';

describe('OptionVault Derivatives Desk Workbench UI', () => {
  it('renders desk header, KPI strip, conservation badge, and featured Call payoff diagram', () => {
    render(<App />);
    expect(screen.getByText('OptionVault')).toBeInTheDocument();
    expect(screen.getByTestId('conservation-delta-badge')).toHaveTextContent('0 ugnot discrepancy');
    expect(screen.getByTestId('selected-option-status')).toHaveTextContent('OPEN');
    expect(screen.getByRole('img', { name: /Payoff diagram for GNOT-C-2\.50-CAP0\.50-#2/i })).toBeInTheDocument();
  });

  it('executes full end-to-end Covered Call lifecycle: Buy -> Expiry -> 3-Oracle Median Outlier Rejection -> Settle ITM -> CEI Claim', () => {
    render(<App />);

    // 1. Buy Option #2 (180,000 ugnot premium immediately credited to Maker Desk Alpha)
    fireEvent.click(screen.getByTestId('buy-option-btn'));
    expect(screen.getByTestId('selected-option-status')).toHaveTextContent('LIVE');
    expect(screen.getByTestId('status-banner')).toHaveTextContent('Credited 180,000 ugnot premium');

    // 2. Advance to expiry (+20 blocks -> #142,820)
    fireEvent.click(screen.getByTestId('advance-to-expiry-btn'));
    expect(screen.getByTestId('block-height-meter')).toHaveTextContent('#142,820');

    // 3. Submit all 3 oracle quotes (Oracle 1 = $2.75, Oracle 2 = $99.9999 outlier, Oracle 3 = $2.77)
    fireEvent.click(screen.getByTestId('submit-oracle-0'));
    fireEvent.click(screen.getByTestId('submit-oracle-1'));
    fireEvent.click(screen.getByTestId('submit-oracle-2'));
    expect(screen.getByTestId('provisional-median-tag')).toHaveTextContent('Median $2.7700');

    // 4. Settle Option #2 at $2.7700 median (540,000 buyer + 460,000 writer = 1,000,000)
    fireEvent.click(screen.getByTestId('settle-option-btn'));
    expect(screen.getByTestId('selected-option-status')).toHaveTextContent('SETTLED_ITM');
    expect(screen.getByTestId('status-banner')).toHaveTextContent('Buyer 540,000 ugnot + Writer 460,000 ugnot');

    // 5. CEI Claim() for Buyer Nova (540,000 ugnot) and Maker Alpha (640,000 ugnot)
    fireEvent.click(screen.getByTestId(`claim-btn-${DESK_ACTORS.buyerNova.addr}`));
    expect(screen.getByTestId('status-banner')).toHaveTextContent('540,000 ugnot');
    fireEvent.click(screen.getByTestId(`claim-btn-${DESK_ACTORS.writerAlpha.addr}`));
    expect(screen.getByTestId('status-banner')).toHaveTextContent('640,000 ugnot');
    expect(screen.getByTestId('conservation-delta-badge')).toHaveTextContent('0 ugnot discrepancy');
  });

  it('cancels an unfilled option and returns collateral to writer pull-claim balance', () => {
    render(<App />);
    fireEvent.click(screen.getByTestId('option-row-4'));
    expect(screen.getByTestId('selected-option-status')).toHaveTextContent('OPEN');

    fireEvent.click(screen.getByTestId('cancel-option-btn'));
    expect(screen.getByTestId('selected-option-status')).toHaveTextContent('CANCELLED');
    expect(screen.getByTestId('status-banner')).toHaveTextContent('600,000 ugnot collateral');
    expect(screen.getByTestId('conservation-delta-badge')).toHaveTextContent('0 ugnot discrepancy');
  });

  it('transfers a LIVE option to another buyer before expiry', () => {
    render(<App />);
    fireEvent.click(screen.getByTestId('option-row-3'));
    expect(screen.getByTestId('selected-option-status')).toHaveTextContent('LIVE');

    fireEvent.click(screen.getByTestId('transfer-option-btn'));
    expect(screen.getByTestId('status-banner')).toHaveTextContent('Transferred Option #3');
    expect(screen.getByTestId('conservation-delta-badge')).toHaveTextContent('0 ugnot discrepancy');
  });

  it('updates interactive settlement price scrubber presets cleanly', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Max cap' }));
    expect(screen.getByText(/1,000,000 ugnot \(\+820,000\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'OTM' }));
    expect(screen.getByText(/0 ugnot \(-180,000\)/i)).toBeInTheDocument();
  });

  it('mints a brand-new 100%-collateralized option from the Write option tab', () => {
    render(<App />);
    fireEvent.click(screen.getByTestId('tab-write'));
    fireEvent.click(screen.getByTestId('submit-write-option-btn'));

    expect(screen.getByTestId('status-banner')).toHaveTextContent('Minted Option #5');
    expect(screen.getByTestId('option-row-5')).toBeInTheDocument();
    expect(screen.getByTestId('conservation-delta-badge')).toHaveTextContent('0 ugnot discrepancy');
  });

  it('runs all 6 checks in the Adversarial Safety Lab and reports 6/6 neutralized', () => {
    render(<App />);
    fireEvent.click(screen.getByTestId('tab-safety'));
    fireEvent.click(screen.getByTestId('run-all-safety-btn'));
    expect(screen.getByTestId('safety-lab-summary')).toHaveTextContent('6/6 vectors neutralized');
  });

  it('renders live Gnoweb Render(path) routes and copyable gnokey CLI panel', () => {
    render(<App />);
    fireEvent.click(screen.getByTestId('tab-gnoweb'));
    expect(screen.getByTestId('gnoweb-render-output')).toHaveTextContent('4-Bucket Global Conservation Ledger');

    fireEvent.click(screen.getByRole('button', { name: 'Safety invariants' }));
    expect(screen.getByTestId('gnoweb-render-output')).toHaveTextContent('100% Capped Payoff Collateralization');

    fireEvent.click(screen.getByRole('button', { name: 'Audit ledger' }));
    expect(screen.getByTestId('gnoweb-render-output')).toHaveTextContent('SHA-256 Hash-Chained Audit Ledger');
  });

  it('resets the desk cleanly after mutations', () => {
    render(<App />);
    fireEvent.click(screen.getByTestId('advance-20-btn'));
    expect(screen.getByTestId('block-height-meter')).toHaveTextContent('#142,820');

    fireEvent.click(screen.getByRole('button', { name: /Reset desk/i }));
    expect(screen.getByTestId('block-height-meter')).toHaveTextContent('#142,800');
  });
});
