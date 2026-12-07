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

  it('does not let an older pending run flip a case that is already decided', async () => {
    const first = await review('CASE-005-PEP-BUSINESS', 'HUMAN_APPROVAL');
    const second = await review('CASE-005-PEP-BUSINESS', 'HUMAN_APPROVAL');
    executeDecision({ runId: second.runId, decision: 'REJECT', actor: 'human:A', allowFromState: 'AWAITING_HUMAN' });
    assert.throws(
      () => executeDecision({ runId: first.runId, decision: 'APPROVE', actor: 'human:B', allowFromState: 'AWAITING_HUMAN' }),
      (e: unknown) => e instanceof ActionError && e.httpStatus === 409,
    );
    assert.equal(repo.getCase('CASE-005-PEP-BUSINESS')!.status, 'REJECTED');
  });

  describe('sanctions override control', () => {
    const sanctionsRun = async (suffix: string) => {
      const c: OnboardingCase = { ...cases.get('CASE-004-SANCTIONS')!, id: `CASE-SANCTIONS-${suffix}` };
      repo.insertCase(c);
      cases.set(c.id, c);
      const { run, runId } = await review(c.id, 'EXCEPTION_ONLY');
      assert.equal(run.hardStop, true);
      assert.equal(run.state, 'AWAITING_HUMAN');
      return { runId, caseId: c.id };
    };
    const isActionError = (status: number) => (e: unknown) => e instanceof ActionError && e.httpStatus === status;

    it('refuses to approve a sanctions hard-stop without a written justification', async () => {
      const { runId } = await sanctionsRun('NOJUST');
      for (const comment of [undefined, '', '   ', 'looks fine']) {
        assert.throws(
          () => executeDecision({ runId, decision: 'APPROVE', actor: 'human:Analyst', comment, allowFromState: 'AWAITING_HUMAN' }),
          isActionError(400),
        );
      }
      assert.equal(repo.getRun(runId)!.state, 'AWAITING_HUMAN', 'a refused approval must not change state');
      assert.equal(repo.getDecision(runId), null);
    });

    it('never lets the system approve a sanctions hard-stop', async () => {
      const { runId } = await sanctionsRun('SYSTEM');
      assert.throws(
        () => executeDecision({ runId, decision: 'APPROVE', actor: 'system:autonomy-policy', comment: 'x'.repeat(50), allowFromState: 'AWAITING_HUMAN' }),
        isActionError(409),
      );
    });

    it('allows a justified human approval and records a SANCTIONS_OVERRIDE audit event', async () => {
      const { runId, caseId } = await sanctionsRun('JUSTIFIED');
      const justification = 'False positive: DOB and nationality differ from the list entry.';
      executeDecision({ runId, decision: 'APPROVE', actor: 'human:Analyst', comment: justification, allowFromState: 'AWAITING_HUMAN' });
      assert.equal(repo.getCase(caseId)!.status, 'APPROVED');
      const override = repo.listAudit(runId).find((e) => e.event === 'SANCTIONS_OVERRIDE');
      assert.deepEqual(override?.detail, { justification });
      assert.equal(override?.actor, 'human:Analyst');
    });

    it('still allows rejection of a sanctions hard-stop without a comment', async () => {
      const { runId, caseId } = await sanctionsRun('REJECT');
      executeDecision({ runId, decision: 'REJECT', actor: 'human:Analyst', allowFromState: 'AWAITING_HUMAN' });
      assert.equal(repo.getCase(caseId)!.status, 'REJECTED');
      assert.ok(!repo.listAudit(runId).some((e) => e.event === 'SANCTIONS_OVERRIDE'));
    });
  });

  it('keeps the audit trail append-only at the database level', () => {
    assert.throws(() => db.prepare(`UPDATE audit_log SET event = 'TAMPERED'`).run(), /append-only/);
    assert.throws(() => db.prepare(`DELETE FROM audit_log`).run(), /append-only/);
    assert.throws(() => db.prepare(`UPDATE agent_steps SET status = 'SUCCESS'`).run(), /append-only/);
  });
});
