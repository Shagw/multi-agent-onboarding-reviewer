import { useState } from 'react';
import type { CaseSummary } from '../../../shared/contracts';
import { OutcomeBadge } from './ui';

interface Props {
  cases: CaseSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  creating: boolean;
}

type FilterKey = 'ALL' | 'AUTO_APPROVED' | 'HUMAN_APPROVED' | 'AUTO_REJECTED' | 'HUMAN_REJECTED' | 'AWAITING_HUMAN' | 'OPEN';

const FILTERS: { key: FilterKey; text: string; match: (c: CaseSummary) => boolean }[] = [
  { key: 'ALL', text: 'All', match: () => true },
  { key: 'AUTO_APPROVED', text: 'Approved · Auto', match: (c) => c.status === 'APPROVED' && c.decisionChannel === 'AUTO' },
  { key: 'HUMAN_APPROVED', text: 'Approved · Human', match: (c) => c.status === 'APPROVED' && c.decisionChannel === 'HUMAN' },
  { key: 'AUTO_REJECTED', text: 'Rejected · Auto', match: (c) => c.status === 'REJECTED' && c.decisionChannel === 'AUTO' },
  { key: 'HUMAN_REJECTED', text: 'Rejected · Human', match: (c) => c.status === 'REJECTED' && c.decisionChannel === 'HUMAN' },
  { key: 'AWAITING_HUMAN', text: 'Awaiting human', match: (c) => c.status === 'AWAITING_HUMAN' },
  { key: 'OPEN', text: 'Not reviewed', match: (c) => c.status === 'NEW' || c.status === 'IN_REVIEW' },
];

export function CaseList({ cases, selectedId, onSelect, onNew, creating }: Props) {
  const [filter, setFilter] = useState<FilterKey>('ALL');
  const active = FILTERS.find((f) => f.key === filter) ?? FILTERS[0]!;
  const visible = cases.filter(active.match);

  return (
    <nav className="case-list" aria-label="Onboarding cases">
      <div className="case-list-head">
        <h2>Cases</h2>
        <button className={`btn btn-small ${creating ? 'btn-primary' : ''}`} onClick={onNew}>
          + New case
        </button>
      </div>
      <div className="filters" role="group" aria-label="Filter by outcome">
        {FILTERS.map((f) => {
          const n = cases.filter(f.match).length;
          if (n === 0 && f.key !== 'ALL' && f.key !== filter) return null;
          return (
            <button
              key={f.key}
              className={`chip ${filter === f.key ? 'active' : ''}`}
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
            >
              {f.text} <span className="chip-count">{n}</span>
            </button>
          );
        })}
      </div>
      <ul>
        {visible.map((c) => (
          <li key={c.id}>
            <button
              className={`case-item ${c.id === selectedId && !creating ? 'active' : ''}`}
              onClick={() => onSelect(c.id)}
            >
              <span className="case-item-name">{c.customerName}</span>
              <span className="case-item-meta">
                <code>{c.id}</code>
                <OutcomeBadge status={c.status} channel={c.decisionChannel} />
              </span>
            </button>
          </li>
        ))}
        {visible.length === 0 && <li className="muted pad">No cases match this filter.</li>}
      </ul>
    </nav>
  );
}
