import type { CaseSummary, MetaResponse, RunDetail, WorkflowRun } from '../../../shared/contracts';

/** Synthetic fixtures typed against the shared contracts – a contract change breaks these at compile time. */
export const meta: MetaResponse = {
  agents: [],
  llm: 'mock-llm',
  policy: { minConfidenceForAuto: 0.85, autoExecutableDecisions: ['APPROVE'], sanctionsOverrideMinJustification: 20 },
  supervisor: { maxAttemptsPerAgent: 3, agentTimeoutMs: 2000, llmAgentTimeoutMs: 30000, backoffMs: 150, maxTotalAttempts: 12 },
};

const baseRun: WorkflowRun = {
  id: 'run-1',
  caseId: 'CASE-TEST',
  autonomyMode: 'EXCEPTION_ONLY',
  state: 'AWAITING_HUMAN',
  recommendation: 'REFER',
  confidence: 0.9,
  routingReasons: ['Exception: agents recommend referral for manual review.'],
  terminationReason: 'All stages completed; awaiting human decision.',
  hardStop: false,
  decidedBy: null,
  decisionChannel: null,
  startedAt: '2026-12-07T10:00:00.000Z',
  finishedAt: null,
};

export function runDetail(overrides: Partial<WorkflowRun> = {}): RunDetail {
  return { run: { ...baseRun, ...overrides }, steps: [], outputs: {}, audit: [], decision: null };
}

export const sanctionsRun = () =>
  runDetail({
    hardStop: true,
    recommendation: 'REJECT',
    terminationReason: 'Early termination: sanctions hard-stop.',
    routingReasons: ['Exception: REJECT is an adverse action and always requires human sign-off.'],
  });

const summary = (id: string, over: Partial<CaseSummary>): CaseSummary => ({
  id,
  customerName: `Customer ${id}`,
  customerType: 'INDIVIDUAL',
  status: 'NEW',
  decidedBy: null,
  decisionChannel: null,
  createdAt: '2026-12-07T09:00:00.000Z',
  ...over,
});

export const cases: CaseSummary[] = [
  summary('AUTO-APPROVED', { status: 'APPROVED', decidedBy: 'system:autonomy-policy', decisionChannel: 'AUTO' }),
  summary('HUMAN-APPROVED', { status: 'APPROVED', decidedBy: 'human:Ana', decisionChannel: 'HUMAN' }),
  summary('HUMAN-REJECTED', { status: 'REJECTED', decidedBy: 'human:Ben', decisionChannel: 'HUMAN' }),
  summary('WAITING', { status: 'AWAITING_HUMAN' }),
  summary('FRESH', { status: 'NEW' }),
];
