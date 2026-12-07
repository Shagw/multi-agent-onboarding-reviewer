import { useState } from 'react';
import type {
  AgentName,
  AgentStep,
  Decision,
  Finding,
  MetaResponse,
  RecommendationOutput,
  RunDetail,
} from '../../../shared/contracts';
import { api, ApiError } from '../api';
import {
  Badge,
  Card,
  ChannelBadge,
  ConfidenceBar,
  JsonToggle,
  fmtTime,
  label,
  recTone,
  runStateTone,
  severityTone,
  stepTone,
} from './ui';

const AGENT_ORDER: AgentName[] = ['RISK_INDICATOR', 'DOCUMENT_COMPLETENESS', 'IDENTITY_CONSISTENCY', 'RECOMMENDATION'];

type AgentStatus =
  | { kind: 'SUCCESS'; attempts: number }
  | { kind: 'FAILED'; attempts: number; error: string | null }
  | { kind: 'SKIPPED'; reason: string | null }
  | { kind: 'NOT_RUN' };

function agentStatus(steps: AgentStep[], agent: AgentName): AgentStatus {
  const mine = steps.filter((s) => s.agentName === agent);
  if (mine.length === 0) return { kind: 'NOT_RUN' };
  const skipped = mine.find((s) => s.status === 'SKIPPED');
  if (skipped) return { kind: 'SKIPPED', reason: skipped.error };
  const success = mine.find((s) => s.status === 'SUCCESS');
  if (success) return { kind: 'SUCCESS', attempts: success.attempt };
  return { kind: 'FAILED', attempts: mine.length, error: mine[mine.length - 1]?.error ?? null };
}

function StatusChip({ status }: { status: AgentStatus }) {
  switch (status.kind) {
    case 'SUCCESS':
      return <Badge tone="good">✓ OK{status.attempts > 1 ? ` (after ${status.attempts} attempts)` : ''}</Badge>;
    case 'FAILED':
      return <Badge tone="bad">✕ FAILED after {status.attempts}</Badge>;
    case 'SKIPPED':
      return <Badge tone="muted">SKIPPED</Badge>;
    default:
      return <Badge tone="muted">not run</Badge>;
  }
}

function Pipeline({ detail }: { detail: RunDetail }) {
  const s = (a: AgentName) => agentStatus(detail.steps, a);
  const routing = detail.decision?.decisionChannel === 'AUTO'
    ? 'Auto-executed'
    : detail.run.state === 'AWAITING_HUMAN'
      ? 'Routed to human'
      : detail.decision
        ? 'Human decided'
        : label(detail.run.state);
  return (
    <ol className="pipeline" aria-label="Workflow stages">
      <li>
        <span className="stage-no">1</span>
        <div>
          <div className="stage-title">Risk gate</div>
          <div className="stage-agent">Risk Indicator <StatusChip status={s('RISK_INDICATOR')} /></div>
        </div>
      </li>
      <li>
        <span className="stage-no">2</span>
        <div>
          <div className="stage-title">Parallel specialists</div>
          <div className="stage-agent">Document Completeness <StatusChip status={s('DOCUMENT_COMPLETENESS')} /></div>
          <div className="stage-agent">Identity Consistency <StatusChip status={s('IDENTITY_CONSISTENCY')} /></div>
        </div>
      </li>
      <li>
        <span className="stage-no">3</span>
        <div>
          <div className="stage-title">Consolidation</div>
          <div className="stage-agent">Recommendation <StatusChip status={s('RECOMMENDATION')} /></div>
        </div>
      </li>
      <li>
        <span className="stage-no">4</span>
        <div>
          <div className="stage-title">Autonomy policy</div>
          <div className="stage-agent">
            <Badge tone={runStateTone[detail.run.state]}>{routing}</Badge>
          </div>
        </div>
      </li>
    </ol>
  );
}

function Findings({ findings }: { findings: Finding[] }) {
  if (findings.length === 0) return <p className="muted small">No findings.</p>;
  return (
    <ul className="findings">
      {findings.map((f, i) => (
        <li key={i}>
          <Badge tone={severityTone[f.severity]}>{f.severity}</Badge>
          <div>
            <code className="small">{f.code}</code>
            <div>{f.message}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function DecisionPanel({
  detail,
  minJustification,
  onDecided,
}: {
  detail: RunDetail;
  minJustification: number;
  onDecided: (d: RunDetail) => void;
}) {
  const [reviewer, setReviewer] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hardStop = detail.run.hardStop;
  const justificationLength = comment.trim().length;
  const approveBlocked = hardStop && justificationLength < minJustification;

  const submit = async (decision: Decision) => {
    if (!reviewer.trim()) {
      setError('Enter your name as the reviewer – decisions are audited.');
      return;
    }
    setBusy(decision);
    setError(null);
    try {
      onDecided(await api.decide(detail.run.id, { decision, reviewer: reviewer.trim(), comment: comment.trim() || undefined }));
    } catch (e) {
      // The server enforces the sanctions rule too; show its message if the UI check is bypassed.
      setError(e instanceof ApiError ? e.message : 'Failed to record decision');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title="Human decision required" className={hardStop ? 'card-danger' : 'card-accent'}>
      {hardStop && (
        <div className="note danger" role="alert">
          <strong>Sanctions hard-stop.</strong> The applicant matched a (synthetic) sanctions list entry. Reject unless you have
          confirmed the match is a <em>false positive</em>. Approving requires a written justification of at least{' '}
          {minJustification} characters, recorded in the audit log as a sanctions override.
        </div>
      )}
      <p className="small muted">
        The AI recommendation is advisory. Only this action changes the case outcome, and it is recorded
        against your name in the audit log.
      </p>
      <div className="form-row">
        <label>
          Reviewer
          <input value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder="e.g. Compliance Analyst" maxLength={80} />
        </label>
        <label className="grow">
          {hardStop ? `Justification (required to approve, min ${minJustification} characters)` : 'Comment'}
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={hardStop ? 'e.g. False positive: DOB and nationality differ from the list entry' : 'Reason for decision (optional)'}
            maxLength={1000}
            aria-invalid={hardStop && justificationLength > 0 && approveBlocked}
          />
          {hardStop && (
            <span className={`small ${approveBlocked ? 'muted' : 'ok'}`}>
              {justificationLength}/{minJustification} characters
            </span>
          )}
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="btn-row">
        <button
          className="btn btn-good"
          disabled={busy !== null || approveBlocked}
          title={approveBlocked ? 'Enter a justification to approve a sanctions hard-stop' : undefined}
          onClick={() => submit('APPROVE')}
        >
          {busy === 'APPROVE' ? 'Approving…' : hardStop ? 'Approve (sanctions override)' : 'Approve onboarding'}
        </button>
        <button className="btn btn-bad" disabled={busy !== null} onClick={() => submit('REJECT')}>
          {busy === 'REJECT' ? 'Rejecting…' : 'Reject onboarding'}
        </button>
      </div>
    </Card>
  );
}

export function RunView({
  detail,
  meta,
  caseClosed,
  onDecided,
}: {
  detail: RunDetail;
  meta: MetaResponse | null;
  /** The case already has a final outcome from another run. */
  caseClosed: boolean;
  onDecided: (d: RunDetail) => void;
}) {
  const { run, decision } = detail;
  const rec = detail.outputs.RECOMMENDATION as RecommendationOutput | undefined;
  const describe = (a: AgentName) => meta?.agents.find((d) => d.name === a);

  return (
    <div className="stack">
      <Card
        title="Outcome"
        actions={
          <span className="row gap-s">
            <Badge tone="muted">{label(run.autonomyMode)}</Badge>
            <Badge tone={runStateTone[run.state]}>{label(run.state)}</Badge>
          </span>
        }
      >
        <div className="outcome">
          <div className="outcome-main">
            <div className="small muted">AI recommendation</div>
            {run.recommendation ? (
              <div className={`rec rec-${recTone[run.recommendation]}`}>{run.recommendation === 'REFER' ? 'REFER FOR MANUAL REVIEW' : run.recommendation}</div>
            ) : (
              <div className="rec rec-muted">NONE</div>
            )}
            <div className="small muted">Confidence</div>
            <ConfidenceBar value={run.confidence} />
          </div>
          <div className="outcome-body">
            {rec && (
              <>
                <p className="narrative">{rec.narrative}</p>
                <p className="small muted">
                  Narrative written by <strong>{rec.narrativeSource}</strong>. The recommendation itself comes from deterministic, typed policy.
                </p>
                <h4>Basis of recommendation</h4>
                <ul className="bullets">
                  {rec.rationale.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </>
            )}
            <h4>Routing</h4>
            <ul className="bullets">
              {run.routingReasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
            {run.terminationReason && (
              <p className="small">
                <strong>Termination:</strong> {run.terminationReason}
              </p>
            )}
          </div>
        </div>
      </Card>

      {run.state === 'AWAITING_HUMAN' && !decision && caseClosed && (
        <Card title="No decision needed">
          <p className="small muted">This case was already decided in another review run, so this older run is closed for decisions.</p>
        </Card>
      )}

      {run.state === 'AWAITING_HUMAN' && !decision && !caseClosed && (
        <DecisionPanel
          detail={detail}
          minJustification={meta?.policy.sanctionsOverrideMinJustification ?? 20}
          onDecided={onDecided}
        />
      )}

      {decision && (
        <Card title="Executed action" actions={<ChannelBadge channel={decision.decisionChannel} />}>
          <p>
            <Badge tone={decision.decision === 'APPROVE' ? 'good' : 'bad'}>{decision.decision}</Badge> by{' '}
            <strong>{decision.decidedBy}</strong> at {fmtTime(decision.createdAt)}
            {run.recommendation && run.recommendation !== 'REFER' && run.recommendation !== decision.decision && (
              <> · <Badge tone="warn">Overrode AI recommendation</Badge></>
            )}
            {run.hardStop && decision.decision === 'APPROVE' && (
              <> · <Badge tone="bad">Sanctions override</Badge></>
            )}
          </p>
          {decision.comment && (
            <p className="small">
              {run.hardStop && decision.decision === 'APPROVE' ? <strong>Justification: </strong> : null}“{decision.comment}”
            </p>
          )}
        </Card>
      )}

      <Card title="Workflow">
        <Pipeline detail={detail} />
      </Card>

      <h3 className="section-title">Agent findings</h3>
      <div className="grid-2">
        {AGENT_ORDER.filter((a) => a !== 'RECOMMENDATION').map((agent) => {
          const out = detail.outputs[agent] as { summary: string; confidence: number; findings: Finding[] } | undefined;
          const st = agentStatus(detail.steps, agent);
          const d = describe(agent);
          return (
            <Card key={agent} title={label(agent)} actions={<StatusChip status={st} />}>
              {d && <p className="small muted">Goal: {d.goal}</p>}
              {out ? (
                <>
                  <p>
                    <strong>{out.summary}</strong> <span className="small muted">· confidence {Math.round(out.confidence * 100)}%</span>
                  </p>
                  <Findings findings={out.findings} />
                </>
              ) : st.kind === 'FAILED' ? (
                <p className="error small">No valid output. Last error: {st.error}</p>
              ) : st.kind === 'SKIPPED' ? (
                <p className="muted small">{st.reason}</p>
              ) : (
                <p className="muted small">Not executed.</p>
              )}
            </Card>
          );
        })}
        {rec && (
          <Card title="RECOMMENDATION" actions={<StatusChip status={agentStatus(detail.steps, 'RECOMMENDATION')} />}>
            {describe('RECOMMENDATION') && <p className="small muted">Goal: {describe('RECOMMENDATION')!.goal}</p>}
            <p>
              <strong>{rec.summary}</strong>
            </p>
            {rec.incompleteInputs.length > 0 && <p className="error small">Incomplete inputs: {rec.incompleteInputs.join(', ')}</p>}
            <Findings findings={rec.findings} />
          </Card>
        )}
      </div>

      <Card title={`Execution trace (${detail.steps.length} steps)`}>
        <div className="table-wrap">
          <table className="trace">
            <thead>
              <tr>
                <th>#</th>
                <th>Agent</th>
                <th>Attempt</th>
                <th>Status</th>
                <th>Duration</th>
                <th>Time</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {detail.steps.map((s, i) => (
                <tr key={s.id}>
                  <td>{i + 1}</td>
                  <td>{label(s.agentName)}</td>
                  <td>{s.attempt}</td>
                  <td>
                    <Badge tone={stepTone[s.status]}>{label(s.status)}</Badge>
                  </td>
                  <td>{s.durationMs} ms</td>
                  <td className="nowrap">{fmtTime(s.createdAt)}</td>
                  <td>
                    {s.error && <div className="error small">{s.error}</div>}
                    <JsonToggle label="input" value={s.input} />
                    <JsonToggle label="output" value={s.output} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title={`Audit log (${detail.audit.length} events)`}>
        <ol className="audit">
          {detail.audit.map((e) => (
            <li key={e.id}>
              <span className="nowrap small muted">{fmtTime(e.createdAt)}</span>
              <Badge tone="muted">{e.actor}</Badge>
              <strong>{label(e.event)}</strong>
              <JsonToggle label="detail" value={e.detail} />
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
