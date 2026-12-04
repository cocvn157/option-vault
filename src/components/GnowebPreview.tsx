import { useState } from 'react';
import { Check, Copy, Terminal } from 'lucide-react';
import {
  CHAIN_ID,
  REALM_PATH,
  type OptionContract,
  type OptionVaultEngine,
} from '../engine/optionVaultEngine';

interface GnowebPreviewProps {
  vault: OptionVaultEngine;
  selectedOption: OptionContract | null;
}

export function GnowebPreview({ vault, selectedOption }: GnowebPreviewProps) {
  const [route, setRoute] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeId = selectedOption?.id ?? 2;
  const routes = [
    { path: '', label: 'Overview (/)' },
    { path: `option/${activeId}`, label: `Option #${activeId}` },
    { path: 'oracles', label: 'Oracle quorum' },
    { path: 'audit', label: 'Audit ledger' },
    { path: 'safety', label: 'Safety invariants' },
  ];

  const markdownOutput = vault.render(route);

  const cliSnippets = [
    {
      id: 'addpkg',
      title: 'Deploy OptionVault realm to onyx-1',
      cmd: `gnokey maketx addpkg \\
  -pkgpath "${REALM_PATH}" \\
  -pkgdir "./realm/optionvault" \\
  -max-deposit "50000000ugnot" \\
  -gas-fee 100000ugnot -gas-wanted 9000000 \\
  -chainid "${CHAIN_ID}" -remote "https://rpc.onyx.testnets.gno.land:443" \\
  tavern-builder`,
    },
    {
      id: 'write',
      title: 'Write 100%-collateralized GNOT/USD Covered Call (1,000,000 ugnot)',
      cmd: `gnokey maketx call \\
  -pkgpath "${REALM_PATH}" \\
  -func "WriteOption" \\
  -args "true" -args "GNOT/USD" -args "25000" -args "5000" \\
  -args "200" -args "180000" -args "142820" -args "15" \\
  -send "1000000ugnot" \\
  -gas-fee 100000ugnot -gas-wanted 5000000 \\
  -chainid "${CHAIN_ID}" -remote "https://rpc.onyx.testnets.gno.land:443" \\
  tavern-builder`,
    },
    {
      id: 'settle',
      title: 'Submit oracle quote, settle ITM split & execute CEI Claim()',
      cmd: `gnokey maketx call -pkgpath "${REALM_PATH}" -func "SubmitOraclePrice" -args "1" -args "27700" -gas-fee 100000ugnot -gas-wanted 4000000 -chainid "${CHAIN_ID}" -remote "https://rpc.onyx.testnets.gno.land:443" tavern-builder
gnokey maketx call -pkgpath "${REALM_PATH}" -func "SettleOption" -args "1" -gas-fee 100000ugnot -gas-wanted 5000000 -chainid "${CHAIN_ID}" -remote "https://rpc.onyx.testnets.gno.land:443" tavern-builder
gnokey maketx call -pkgpath "${REALM_PATH}" -func "Claim" -gas-fee 100000ugnot -gas-wanted 4000000 -chainid "${CHAIN_ID}" -remote "https://rpc.onyx.testnets.gno.land:443" tavern-builder`,
    },
  ];

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <section className="sheet" aria-label="Live Gnoweb Render preview">
        <div className="sheet-header">
          <div>
            <h2 className="sheet-title">Live Gnoweb Render(path) preview</h2>
            <p className="sheet-subtitle mono">
              {REALM_PATH}:{route || '/'}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {routes.map((r) => (
              <button
                key={r.path}
                type="button"
                className={`btn btn-sm ${route === r.path ? 'btn-primary' : ''}`}
                onClick={() => setRoute(r.path)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        <pre className="gnoweb-sheet" data-testid="gnoweb-render-output">
          {markdownOutput}
        </pre>
      </section>

      <section className="sheet" aria-label="gnokey onyx-1 CLI commands">
        <div className="sheet-header">
          <div>
            <h2 className="sheet-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Terminal size={16} strokeWidth={1.5} />
              gnokey CLI commands ({CHAIN_ID} · tavern-builder)
            </h2>
            <p className="sheet-subtitle">
              Copy-ready deployment and transaction calls targeting {REALM_PATH}
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {cliSnippets.map((snip) => (
            <div key={snip.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-primary)' }}>{snip.title}</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => handleCopy(snip.id, snip.cmd)}
                >
                  {copiedId === snip.id ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
                  {copiedId === snip.id ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="code-block">{snip.cmd}</pre>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
