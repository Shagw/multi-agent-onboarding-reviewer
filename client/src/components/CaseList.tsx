import type { CaseSummary } from '../../../shared/contracts';
import { Badge, caseStatusTone, label } from './ui';

interface Props {
  cases: CaseSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  creating: boolean;
}

export function CaseList({ cases, selectedId, onSelect, onNew, creating }: Props) {
  return (
    <nav className="case-list" aria-label="Onboarding cases">
      <div className="case-list-head">
        <h2>Cases</h2>
        <button className={`btn btn-small ${creating ? 'btn-primary' : ''}`} onClick={onNew}>
          + New case
        </button>
      </div>
      <ul>
        {cases.map((c) => (
          <li key={c.id}>
            <button
              className={`case-item ${c.id === selectedId && !creating ? 'active' : ''}`}
              onClick={() => onSelect(c.id)}
            >
              <span className="case-item-name">{c.customerName}</span>
              <span className="case-item-meta">
                <code>{c.id}</code>
                <Badge tone={caseStatusTone[c.status]}>{label(c.status)}</Badge>
              </span>
            </button>
          </li>
        ))}
        {cases.length === 0 && <li className="muted pad">No cases yet.</li>}
      </ul>
    </nav>
  );
}
