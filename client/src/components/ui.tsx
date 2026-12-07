import { useState, type ReactNode } from 'react';
import type { CaseStatus, DecisionChannel, Recommendation, RunState, Severity, StepStatus } from '../../../shared/contracts';

type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info' | 'muted';

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export const caseStatusTone: Record<CaseStatus, Tone> = {
  NEW: 'neutral',
  IN_REVIEW: 'info',
  AWAITING_HUMAN: 'warn',
  APPROVED: 'good',
  REJECTED: 'bad',
};

export const runStateTone: Record<RunState, Tone> = {
  PENDING: 'muted',
  RUNNING: 'info',
  AWAITING_HUMAN: 'warn',
  COMPLETED: 'good',
  FAILED: 'bad',
};

export const recTone: Record<Recommendation, Tone> = { APPROVE: 'good', REFER: 'warn', REJECT: 'bad' };

export const severityTone: Record<Severity, Tone> = {
  INFO: 'muted',
  LOW: 'info',
  MEDIUM: 'warn',
  HIGH: 'bad',
  CRITICAL: 'bad',
};

export const stepTone: Record<StepStatus, Tone> = {
  SUCCESS: 'good',
  ERROR: 'bad',
  INVALID_OUTPUT: 'bad',
  TIMEOUT: 'bad',
  SKIPPED: 'muted',
};

export const label = (s: string) => s.replace(/_/g, ' ');

export function Card({
  title,
  actions,
  children,
  className = '',
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-head">
          {title && <h3>{title}</h3>}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function KV({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="kv">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v === undefined || v === '' ? <span className="muted">—</span> : v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function JsonToggle({ label: text, value }: { label: string; value: unknown }) {
  const [open, setOpen] = useState(false);
  if (value === null || value === undefined) return null;
  return (
    <div className="json-toggle">
      <button className="link" onClick={() => setOpen((o) => !o)}>
        {open ? '▾' : '▸'} {text}
      </button>
      {open && <pre className="json">{JSON.stringify(value, null, 2)}</pre>}
    </div>
  );
}

export function ConfidenceBar({ value }: { value: number | null }) {
  if (value === null) return <span className="muted">n/a</span>;
  const pct = Math.round(value * 100);
  return (
    <span className="confidence" title={`Confidence ${pct}%`}>
      <span className="confidence-track">
        <span className="confidence-fill" style={{ width: `${pct}%` }} />
      </span>
      {pct}%
    </span>
  );
}

export const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'medium' });

export const channelText: Record<DecisionChannel, string> = { AUTO: 'Auto', HUMAN: 'Human' };

/** Case outcome with who executed it, e.g. "APPROVED · Auto" or "REJECTED · Human". */
export function OutcomeBadge({ status, channel }: { status: CaseStatus; channel: DecisionChannel | null }) {
  if ((status === 'APPROVED' || status === 'REJECTED') && channel) {
    return (
      <Badge tone={caseStatusTone[status]}>
        {status} · {channel === 'AUTO' ? '⚙ Auto' : '👤 Human'}
      </Badge>
    );
  }
  return <Badge tone={caseStatusTone[status]}>{label(status)}</Badge>;
}

export function ChannelBadge({ channel }: { channel: DecisionChannel }) {
  return (
    <Badge tone={channel === 'AUTO' ? 'info' : 'neutral'}>
      {channel === 'AUTO' ? '⚙ Auto-executed by autonomy policy' : '👤 Decided by human'}
    </Badge>
  );
}
