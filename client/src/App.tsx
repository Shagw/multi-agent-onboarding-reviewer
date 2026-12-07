import { useCallback, useEffect, useState } from 'react';
import type { CaseSummary, MetaResponse } from '../../shared/contracts';
import { api } from './api';
import { CaseList } from './components/CaseList';
import { CaseView } from './components/CaseView';
import { NewCaseForm } from './components/NewCaseForm';
import { Badge } from './components/ui';

export default function App() {
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshCases = useCallback(async () => {
    try {
      const list = await api.listCases();
      setCases(list);
      setError(null);
      setSelected((cur) => cur ?? list[0]?.id ?? null);
    } catch {
      setError('Cannot reach the API. Start the server with `npm run dev -w server` (port 4000).');
    }
  }, []);

  useEffect(() => {
    refreshCases();
    api.meta().then(setMeta).catch(() => undefined);
  }, [refreshCases]);

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <h1>Onboarding Case Reviewer</h1>
          <span className="small muted">Multi-agent review · supervisor-orchestrated</span>
        </div>
        <div className="row gap-s">
          {meta && <Badge tone="info">LLM: {meta.llm}</Badge>}
          <Badge tone="warn">Synthetic data only</Badge>
        </div>
      </header>

      {error && <div className="banner error">{error}</div>}

      <div className="layout">
        <CaseList
          cases={cases}
          selectedId={selected}
          creating={creating}
          onSelect={(id) => {
            setCreating(false);
            setSelected(id);
          }}
          onNew={() => setCreating(true)}
        />
        <main className="main">
          {creating ? (
            <NewCaseForm
              onCancel={() => setCreating(false)}
              onCreated={async (c) => {
                await refreshCases();
                setCreating(false);
                setSelected(c.id);
              }}
            />
          ) : selected ? (
            <CaseView caseId={selected} meta={meta} onChanged={refreshCases} />
          ) : (
            <p className="muted">Select or create a case.</p>
          )}
        </main>
      </div>
    </div>
  );
}
