import { useState } from 'react';
import { CheckCircle2, Play, ShieldCheck, XCircle } from 'lucide-react';
import {
  ADVERSARIAL_VECTORS,
  runAdversarialVector,
  type AdversarialResult,
  type AdversarialVectorId,
} from '../engine/optionVaultEngine';

export function SafetyLab() {
  const [results, setResults] = useState<Record<string, AdversarialResult>>({});

  const runOne = (id: AdversarialVectorId) => {
    const res = runAdversarialVector(id);
    setResults((prev) => ({ ...prev, [id]: res }));
  };

  const runAll = () => {
    const next: Record<string, AdversarialResult> = {};
    for (const v of ADVERSARIAL_VECTORS) {
      next[v.id] = runAdversarialVector(v.id);
    }
    setResults(next);
  };

  const completed = Object.values(results);
  const passedCount = completed.filter((r) => r.passed).length;

  return (
    <section className="sheet" aria-label="6-vector adversarial safety lab">
      <div className="sheet-header">
        <div>
          <h2 className="sheet-title">Adversarial safety lab (6 exploit vectors)</h2>
          <p className="sheet-subtitle">
            Each simulation executes against an isolated OptionVault state engine mirroring Gno v0.9 guards
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {completed.length > 0 && (
            <span className="tag tag-call mono" data-testid="safety-lab-summary">
              <ShieldCheck size={14} strokeWidth={1.5} />
              {passedCount}/{ADVERSARIAL_VECTORS.length} vectors neutralized
            </span>
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={runAll}
            data-testid="run-all-safety-btn"
          >
            <Play size={15} strokeWidth={1.5} />
            Run all 6 checks
          </button>
        </div>
      </div>

      <div className="safety-grid">
        {ADVERSARIAL_VECTORS.map((vec) => {
          const res = results[vec.id];
          return (
            <article key={vec.id} className="safety-card">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span className="tag">{vec.category}</span>
                {res ? (
                  <span className={`tag mono ${res.passed ? 'tag-call' : 'tag-put'}`}>
                    {res.passed ? (
                      <CheckCircle2 size={14} strokeWidth={1.5} />
                    ) : (
                      <XCircle size={14} strokeWidth={1.5} />
                    )}
                    {res.passed ? 'Pass · Δ = 0 ugnot' : 'Failed'}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => runOne(vec.id)}
                  >
                    Execute
                  </button>
                )}
              </div>

              <div>
                <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--ink-primary)' }}>
                  {vec.title}
                </h3>
                <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {vec.description}
                </p>
              </div>

              {res && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    backgroundColor: 'var(--bg-well)',
                    border: '1px solid var(--border-hairline)',
                    fontSize: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <strong style={{ fontWeight: 500, color: 'var(--ink-primary)' }}>{res.summary}</strong>
                  <span className="mono" style={{ color: 'var(--ink-secondary)', fontSize: 11.5 }}>
                    {res.detail}
                  </span>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
