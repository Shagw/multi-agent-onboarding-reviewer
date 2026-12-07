import './setup.js';
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import type { OnboardingCase } from '../../shared/contracts.js';
import { db } from '../src/db/index.js';
import * as repo from '../src/db/repo.js';
import { buildSeedCases } from '../src/db/seed.js';
import { MockLLMProvider } from '../src/llm/provider.js';
import { ActionError, executeDecision } from '../src/orchestrator/actionExecutor.js';
import { DEFAULT_CONFIG, Supervisor } from '../src/orchestrator/supervisor.js';

/**
 * End-to-end workflow tests: real agents, real supervisor, real SQL (in-memory SQLite),
 * mock LLM and short timeouts so failure scenarios run quickly.
 */
const supervisor = new Supervisor(
  { ...DEFAULT_CONFIG, agentTimeoutMs: 150, llmAgentTimeoutMs: 1_000, backoffMs: 1 },
  new MockLLMProvider(),
);
const cases = new Map<string, OnboardingCase>();

before(() => {
  for (const c of buildSeedCases()) {
    repo.insertCase(c);
    cases.set(c.id, c);
  }
});

const review = async (caseId: string, mode: 'HUMAN_APPROVAL' | 'EXCEPTION_ONLY' = 'EXCEPTION_ONLY') => {
  const runId = await supervisor.run(cases.get(caseId)!, mode);
  return { run: repo.getRun(runId)!, steps: repo.listSteps(runId), audit: repo.listAudit(runId), runId };
};

describe('multi-agent workflow', () => {
  it('auto-approves a clean case in EXCEPTION_ONLY mode and records the system as actor', async () => {
    const { run, steps, runId } = await review('CASE-001-CLEAN');
    assert.equal(run.state, 'COMPLETED');
    assert.equal(run.recommendation, 'APPROVE');
    assert.ok(steps.every((s) => s.status === 'SUCCESS' && s.attempt === 1));
    // Stage order: risk gate first, recommendation last; stage 2 runs in parallel in between.
    assert.equal(steps[0]!.agentName, 'RISK_INDICATOR');
    assert.equal(steps.at(-1)!.agentName, 'RECOMMENDATION');
    assert.deepEqual(
      steps.slice(1, -1).map((s) => s.agentName).sort(),
      ['DOCUMENT_COMPLETENESS', 'IDENTITY_CONSISTENCY'],
    );
    const decision = repo.getDecision(runId)!;
    assert.equal(decision.decision, 'APPROVE');
    assert.equal(decision.decisionChannel, 'AUTO');
    assert.equal(repo.getCase('CASE-001-CLEAN')!.status, 'APPROVED');
  });

  it('terminates early on a sanctions hard-stop: stage 2 skipped, REJECT still needs a human', async () => {
    const { run, steps, audit } = await review('CASE-004-SANCTIONS');
    assert.equal(run.recommendation, 'REJECT');
    assert.equal(run.state, 'AWAITING_HUMAN');
    assert.deepEqual(
      steps.filter((s) => s.status === 'SKIPPED').map((s) => s.agentName).sort(),
      ['DOCUMENT_COMPLETENESS', 'IDENTITY_CONSISTENCY'],
    );
    assert.ok(audit.some((e) => e.event === 'EARLY_TERMINATION'));
  });

  it('retries a crashing agent and recovers', async () => {
    const { run, steps } = await review('CASE-006-FLAKY-AGENT');
    const identity = steps.filter((s) => s.agentName === 'IDENTITY_CONSISTENCY').map((s) => s.status);
    assert.deepEqual(identity, ['ERROR', 'SUCCESS']);
    assert.equal(run.recommendation, 'APPROVE');
  });

  it('retries a timed-out agent and recovers', async () => {
    const { steps } = await review('CASE-008-SLOW-AGENT');
    const docs = steps.filter((s) => s.agentName === 'DOCUMENT_COMPLETENESS').map((s) => s.status);
    assert.deepEqual(docs, ['TIMEOUT', 'SUCCESS']);
  });

  it('degrades gracefully when an agent keeps returning invalid output: REFER to a human', async () => {
    const { run, steps, audit } = await review('CASE-007-BROKEN-AGENT');
    const risk = steps.filter((s) => s.agentName === 'RISK_INDICATOR').map((s) => s.status);
    assert.deepEqual(risk, ['INVALID_OUTPUT', 'INVALID_OUTPUT', 'INVALID_OUTPUT']);
    assert.equal(run.recommendation, 'REFER');
    assert.equal(run.state, 'AWAITING_HUMAN');
    assert.ok(run.confidence! < 0.85);
    assert.ok(audit.some((e) => e.event === 'AGENT_FAILED'));
  });

  it('HUMAN_APPROVAL mode waits for a human, who can decide exactly once', async () => {
    const { run, runId } = await review('CASE-003-ID-MISMATCH', 'HUMAN_APPROVAL');
    assert.equal(run.state, 'AWAITING_HUMAN');
    assert.equal(repo.getDecision(runId), null, 'AI recommendation must not execute by itself');

    executeDecision({ runId, decision: 'REJECT', actor: 'human:Test Reviewer', allowFromState: 'AWAITING_HUMAN' });
    assert.equal(repo.getRun(runId)!.state, 'COMPLETED');
    assert.equal(repo.getDecision(runId)!.decisionChannel, 'HUMAN');

    assert.throws(
      () => executeDecision({ runId, decision: 'APPROVE', actor: 'human:Someone', allowFromState: 'AWAITING_HUMAN' }),
      (e: unknown) => e instanceof ActionError && e.httpStatus === 409,
    );
  });

  it('keeps the audit trail append-only at the database level', () => {
    assert.throws(() => db.prepare(`UPDATE audit_log SET event = 'TAMPERED'`).run(), /append-only/);
    assert.throws(() => db.prepare(`DELETE FROM audit_log`).run(), /append-only/);
    assert.throws(() => db.prepare(`UPDATE agent_steps SET status = 'SUCCESS'`).run(), /append-only/);
  });
});
