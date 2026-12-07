/**
 * Repository: the ONLY module that contains SQL.
 * Every query is parameterised; rows are mapped to typed contracts at this boundary.
 */
import { db } from './index.js';
import type {
  AgentName,
  AgentStep,
  AuditEvent,
  AutonomyMode,
  CaseStatus,
  CaseSummary,
  Decision,
  DecisionChannel,
  DecisionRecord,
  OnboardingCase,
  Recommendation,
  RunState,
  StepStatus,
  WorkflowRun,
} from '../../../shared/contracts.js';

// ---------- Row types (what SQLite returns) ----------

interface CaseRow {
  id: string;
  customer_name: string;
  customer_type: 'INDIVIDUAL' | 'BUSINESS';
  payload: string;
  status: CaseStatus;
  created_at: string;
}

interface RunRow {
  id: string;
  case_id: string;
  autonomy_mode: AutonomyMode;
  state: RunState;
  recommendation: Recommendation | null;
  confidence: number | null;
  routing_reasons: string;
  termination_reason: string | null;
  started_at: string;
  finished_at: string | null;
  decided_by: string | null;
  hard_stop: 0 | 1;
}

interface StepRow {
  id: number;
  run_id: string;
  agent_name: AgentName;
  attempt: number;
  status: StepStatus;
  input_json: string | null;
  output_json: string | null;
  error: string | null;
  duration_ms: number;
  created_at: string;
}

interface DecisionRow {
  id: number;
  run_id: string;
  decision: Decision;
  decided_by: string;
  comment: string | null;
  created_at: string;
}

interface AuditRow {
  id: number;
  run_id: string | null;
  case_id: string | null;
  actor: string;
  event: string;
  detail: string | null;
  created_at: string;
}

/** Single source of truth for classifying who executed a decision. */
export const channelOf = (decidedBy: string): DecisionChannel =>
  decidedBy.startsWith('system:') ? 'AUTO' : 'HUMAN';
const channelOrNull = (decidedBy: string | null): DecisionChannel | null =>
  decidedBy == null ? null : channelOf(decidedBy);

const parse = (json: string | null): unknown => (json == null ? null : JSON.parse(json));

const toRun = (r: RunRow): WorkflowRun => ({
  id: r.id,
  caseId: r.case_id,
  autonomyMode: r.autonomy_mode,
  state: r.state,
  recommendation: r.recommendation,
  confidence: r.confidence,
  routingReasons: JSON.parse(r.routing_reasons) as string[],
  terminationReason: r.termination_reason,
  hardStop: r.hard_stop === 1,
  decidedBy: r.decided_by,
  decisionChannel: channelOrNull(r.decided_by),
  startedAt: r.started_at,
  finishedAt: r.finished_at,
});

// ---------- Cases ----------

export function insertCase(c: OnboardingCase): void {
  db.prepare(
    `INSERT INTO cases (id, customer_name, customer_type, payload) VALUES (?, ?, ?, ?)`,
  ).run(c.id, c.customer.fullName, c.customer.customerType, JSON.stringify(c));
}

export interface CaseListFilter {
  /** Inclusive lower bound on created_at (ISO-8601 UTC timestamp). */
  from?: string;
  /** Exclusive upper bound on created_at (ISO-8601 UTC timestamp). */
  to?: string;
}

export function listCases(filter: CaseListFilter = {}): CaseSummary[] {
  // Conditions are fixed SQL fragments; values are always bound parameters.
  const where: string[] = [];
  const params: string[] = [];
  if (filter.from) {
    where.push('c.created_at >= ?');
    params.push(filter.from);
  }
  if (filter.to) {
    where.push('c.created_at < ?');
    params.push(filter.to);
  }
  const rows = db
    .prepare(
      `SELECT c.id, c.customer_name, c.customer_type, c.status, c.created_at,
              (SELECT d.decided_by
                 FROM decisions d JOIN workflow_runs r ON r.id = d.run_id
                WHERE r.case_id = c.id
                ORDER BY d.created_at DESC LIMIT 1) AS decided_by
         FROM cases c
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY strftime('%Y-%m-%d %H:%M:%S', c.created_at) DESC, c.id`,
    )
    .all(...params) as (Omit<CaseRow, 'payload'> & { decided_by: string | null })[];
  return rows.map((r) => ({
    id: r.id,
    customerName: r.customer_name,
    customerType: r.customer_type,
    status: r.status,
    decidedBy: r.decided_by,
    decisionChannel: channelOrNull(r.decided_by),
    createdAt: r.created_at,
  }));
}

export function getCase(id: string): { data: OnboardingCase; status: CaseStatus } | undefined {
  const row = db.prepare(`SELECT payload, status FROM cases WHERE id = ?`).get(id) as
    | Pick<CaseRow, 'payload' | 'status'>
    | undefined;
  return row ? { data: JSON.parse(row.payload) as OnboardingCase, status: row.status } : undefined;
}

export function updateCaseStatus(id: string, status: CaseStatus): void {
  db.prepare(`UPDATE cases SET status = ? WHERE id = ?`).run(status, id);
}

export function countCases(): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM cases`).get() as { n: number }).n;
}

// ---------- Workflow runs ----------

export function insertRun(id: string, caseId: string, mode: AutonomyMode): void {
  db.prepare(
    `INSERT INTO workflow_runs (id, case_id, autonomy_mode, state) VALUES (?, ?, ?, 'PENDING')`,
  ).run(id, caseId, mode);
}

export function setRunState(id: string, state: RunState): void {
  db.prepare(`UPDATE workflow_runs SET state = ? WHERE id = ?`).run(state, id);
}

export function finaliseRun(
  id: string,
  fields: {
    state: RunState;
    recommendation: Recommendation | null;
    confidence: number | null;
    routingReasons: string[];
    terminationReason: string;
  },
): void {
  db.prepare(
    `UPDATE workflow_runs
        SET state = ?, recommendation = ?, confidence = ?, routing_reasons = ?,
            termination_reason = ?,
            finished_at = CASE WHEN ? IN ('COMPLETED','FAILED')
                               THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE finished_at END
      WHERE id = ?`,
  ).run(
    fields.state,
    fields.recommendation,
    fields.confidence,
    JSON.stringify(fields.routingReasons),
    fields.terminationReason,
    fields.state,
    id,
  );
}

export function completeRun(id: string): void {
  db.prepare(
    `UPDATE workflow_runs
        SET state = 'COMPLETED', finished_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id = ?`,
  ).run(id);
}

export function getRun(id: string): WorkflowRun | undefined {
  const row = db
    .prepare(
      `SELECT r.*, d.decided_by,
              EXISTS (SELECT 1 FROM agent_steps s
                       WHERE s.run_id = r.id AND s.agent_name = 'RISK_INDICATOR' AND s.status = 'SUCCESS'
                         AND json_extract(s.output_json, '$.hardStop') = 1) AS hard_stop
         FROM workflow_runs r LEFT JOIN decisions d ON d.run_id = r.id
        WHERE r.id = ?`,
    )
    .get(id) as RunRow | undefined;
  return row ? toRun(row) : undefined;
}

export function listRunsForCase(caseId: string): WorkflowRun[] {
  const rows = db
    .prepare(
      `SELECT r.*, d.decided_by,
              EXISTS (SELECT 1 FROM agent_steps s
                       WHERE s.run_id = r.id AND s.agent_name = 'RISK_INDICATOR' AND s.status = 'SUCCESS'
                         AND json_extract(s.output_json, '$.hardStop') = 1) AS hard_stop
         FROM workflow_runs r LEFT JOIN decisions d ON d.run_id = r.id
        WHERE r.case_id = ?
        ORDER BY r.started_at DESC`,
    )
    .all(caseId) as RunRow[];
  return rows.map(toRun);
}

// ---------- Agent steps (append-only) ----------

export function insertStep(s: {
  runId: string;
  agentName: AgentName;
  attempt: number;
  status: StepStatus;
  input: unknown;
  output: unknown;
  error: string | null;
  durationMs: number;
}): void {
  db.prepare(
    `INSERT INTO agent_steps (run_id, agent_name, attempt, status, input_json, output_json, error, duration_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    s.runId,
    s.agentName,
    s.attempt,
    s.status,
    s.input === undefined ? null : JSON.stringify(s.input),
    s.output === undefined ? null : JSON.stringify(s.output),
    s.error,
    Math.round(s.durationMs),
  );
}

export function listSteps(runId: string): AgentStep[] {
  const rows = db
    .prepare(`SELECT * FROM agent_steps WHERE run_id = ? ORDER BY id`)
    .all(runId) as StepRow[];
  return rows.map((r) => ({
    id: r.id,
    runId: r.run_id,
    agentName: r.agent_name,
    attempt: r.attempt,
    status: r.status,
    input: parse(r.input_json),
    output: parse(r.output_json),
    error: r.error,
    durationMs: r.duration_ms,
    createdAt: r.created_at,
  }));
}

// ---------- Decisions (executable actions) ----------

export function insertDecision(
  runId: string,
  decision: Decision,
  decidedBy: string,
  comment: string | null,
): void {
  db.prepare(
    `INSERT INTO decisions (run_id, decision, decided_by, comment) VALUES (?, ?, ?, ?)`,
  ).run(runId, decision, decidedBy, comment);
}

export function getDecision(runId: string): DecisionRecord | null {
  const r = db.prepare(`SELECT * FROM decisions WHERE run_id = ?`).get(runId) as
    | DecisionRow
    | undefined;
  return r
    ? {
        id: r.id,
        runId: r.run_id,
        decision: r.decision,
        decidedBy: r.decided_by,
        decisionChannel: channelOf(r.decided_by),
        comment: r.comment,
        createdAt: r.created_at,
      }
    : null;
}

// ---------- Audit log (append-only) ----------

export function audit(e: {
  runId?: string | null;
  caseId?: string | null;
  actor: string;
  event: string;
  detail?: unknown;
}): void {
  db.prepare(
    `INSERT INTO audit_log (run_id, case_id, actor, event, detail) VALUES (?, ?, ?, ?, ?)`,
  ).run(
    e.runId ?? null,
    e.caseId ?? null,
    e.actor,
    e.event,
    e.detail === undefined ? null : JSON.stringify(e.detail),
  );
}

export function listAudit(runId: string): AuditEvent[] {
  const rows = db
    .prepare(`SELECT * FROM audit_log WHERE run_id = ? ORDER BY id`)
    .all(runId) as AuditRow[];
  return rows.map((r) => ({
    id: r.id,
    runId: r.run_id,
    caseId: r.case_id,
    actor: r.actor,
    event: r.event,
    detail: parse(r.detail),
    createdAt: r.created_at,
  }));
}

/** Run several writes atomically. */
export const transaction = <T>(fn: () => T): T => db.transaction(fn)();
