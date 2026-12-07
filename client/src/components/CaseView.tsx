import { useEffect, useState } from 'react';
import type { AutonomyMode, CaseDetailResponse, MetaResponse, RunDetail } from '../../../shared/contracts';
import { api, ApiError } from '../api';
import { CaseDetails } from './CaseDetails';
import { RunView } from './RunView';
import { Badge, Card, OutcomeBadge, fmtTime, label, recTone, runStateTone } from './ui';

const MODES: { value: AutonomyMode; title: string; text: string }[] = [
  { value: 'HUMAN_APPROVAL', title: 'Human approval required', text: 'Agents recommend; a human approves or rejects every case.' },
  { value: 'EXCEPTION_ONLY', title: 'Human review on exception', text: 'Clean, high-confidence approvals execute automatically; anything else goes to a human.' },
];

interface Props {
  caseId: string;
  meta: MetaResponse | null;
  onChanged: () => void;
}

export function CaseView({ caseId, meta, onChanged }: Props) {
  const [detail, setDetail] = useState<CaseDetailResponse | null>(null);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [mode, setMode] = useState<AutonomyMode>('EXCEPTION_ONLY');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (selectLatest: boolean) => {
    const d = await api.getCase(caseId);
    setDetail(d);
    const latest = d.runs[0];
    if (selectLatest) setRun(latest ? await api.getRun(latest.id) : null);
  };

  useEffect(() => {
    setDetail(null);
    setRun(null);
    setError(null);
    load(true).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Failed to load case'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId]);

  const startRun = async () => {
    setRunning(true);
    setError(null);
    try {
      const r = await api.startRun(caseId, mode);
      setRun(r);
      await load(false);
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Review failed to start');
    } finally {
      setRunning(false);
    }
  };

  const onDecided = async (r: RunDetail) => {
    setRun(r);
    await load(false);
    onChanged();
  };

  if (error && !detail) return <p className="error">{error}</p>;
  if (!detail) return <p className="muted">Loading case…</p>;

  const c = detail.data;
  const closed = detail.status === 'APPROVED' || detail.status === 'REJECTED';

  return (
    <div className="stack">
      <div className="case-head">
        <div>
          <h2>{c.customer.fullName}</h2>
          <code>{c.id}</code>
        </div>
        <div className="case-outcome">
          <OutcomeBadge status={detail.status} channel={detail.decisionChannel} />
          {detail.decidedBy && (
            <span className="small muted">
              {detail.decisionChannel === 'AUTO' ? 'Executed automatically by ' : 'Decided by '}
              <strong>{detail.decidedBy.replace(/^(human|system):/, '')}</strong>
            </span>
          )}
        </div>
      </div>

      <CaseDetails c={c} />

      <Card title="Run multi-agent review">
        <div className="modes" role="radiogroup" aria-label="Autonomy mode">
          {MODES.map((m) => (
            <label key={m.value} className={`mode ${mode === m.value ? 'selected' : ''}`}>
              <input type="radio" name="mode" value={m.value} checked={mode === m.value} onChange={() => setMode(m.value)} />
              <span>
                <strong>{m.title}</strong>
                <span className="small muted">{m.text}</span>
              </span>
            </label>
          ))}
        </div>
        {error && <p className="error">{error}</p>}
        <div className="btn-row">
          <button className="btn btn-primary" onClick={startRun} disabled={running || closed}>
            {running ? 'Agents reviewing…' : 'Run review'}
          </button>
          {closed && <span className="small muted">Case is {label(detail.status).toLowerCase()} – no further reviews.</span>}
          {running && <span className="small muted">Risk gate → document &amp; identity checks → recommendation…</span>}
        </div>
      </Card>

      {detail.runs.length > 0 && (
        <Card title={`Review history (${detail.runs.length})`}>
          <ul className="run-list">
            {detail.runs.map((r) => (
              <li key={r.id}>
                <button
                  className={`run-item ${run?.run.id === r.id ? 'active' : ''}`}
                  onClick={() => api.getRun(r.id).then(setRun)}
                >
                  <span className="small">{fmtTime(r.startedAt)}</span>
                  <Badge tone="muted">{label(r.autonomyMode)}</Badge>
                  <Badge tone={runStateTone[r.state]}>{label(r.state)}</Badge>
                  {r.recommendation && <Badge tone={recTone[r.recommendation]}>AI: {r.recommendation}</Badge>}
                  {r.decisionChannel && (
                    <Badge tone={r.decisionChannel === 'AUTO' ? 'info' : 'neutral'}>
                      {r.decisionChannel === 'AUTO' ? '⚙ Auto-executed' : `👤 ${r.decidedBy?.replace(/^human:/, '')}`}
                    </Badge>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {run && <RunView key={run.run.id} detail={run} meta={meta} caseClosed={closed} onDecided={onDecided} />}
    </div>
  );
}
