import type { Decision } from '../../../shared/contracts.js';
import * as repo from '../db/repo.js';
import { DEFAULT_POLICY } from './autonomyPolicy.js';

export class ActionError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
  ) {
    super(message);
  }
}

/**
 * Executable actions live here and ONLY here. Agents produce recommendations;
 * this executor performs the state-changing business action (approve / reject
 * the onboarding) on behalf of either a human reviewer or the autonomy policy.
 */
export function executeDecision(params: {
  runId: string;
  decision: Decision;
  actor: string; // 'human:<name>' | 'system:autonomy-policy'
  comment?: string;
  allowFromState: 'AWAITING_HUMAN' | 'RUNNING';
}): void {
  repo.transaction(() => {
    const run = repo.getRun(params.runId);
    if (!run) throw new ActionError('Run not found', 404);
    if (run.state !== params.allowFromState) {
      throw new ActionError(`Run is ${run.state}; a decision can only be recorded from ${params.allowFromState}.`, 409);
    }
    if (repo.getDecision(params.runId)) throw new ActionError('A decision has already been recorded for this run.', 409);
    // A case has exactly one final outcome: older runs still awaiting a human cannot flip it.
    const caseStatus = repo.getCase(run.caseId)?.status;
    if (caseStatus === 'APPROVED' || caseStatus === 'REJECTED') {
      throw new ActionError(`Case is already ${caseStatus} by another review run.`, 409);
    }

    // Sanctions control: a hard-stop can only be approved by a human with a written justification
    // (e.g. a confirmed false-positive name match). It can never be approved automatically.
    const sanctionsOverride = run.hardStop && params.decision === 'APPROVE';
    if (sanctionsOverride) {
      if (!params.actor.startsWith('human:')) {
        throw new ActionError('A sanctions hard-stop can never be approved automatically.', 409);
      }
      const min = DEFAULT_POLICY.sanctionsOverrideMinJustification;
      if ((params.comment ?? '').trim().length < min) {
        throw new ActionError(
          `Approving a sanctions hard-stop requires a written justification of at least ${min} characters (e.g. why the match is a false positive).`,
          400,
        );
      }
    }

    repo.insertDecision(params.runId, params.decision, params.actor, params.comment ?? null);
    repo.updateCaseStatus(run.caseId, params.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED');
    repo.completeRun(params.runId);
    repo.audit({
      runId: params.runId,
      caseId: run.caseId,
      actor: params.actor,
      event: 'DECISION_EXECUTED',
      detail: {
        decision: params.decision,
        aiRecommendation: run.recommendation,
        overrodeAi: run.recommendation !== null && run.recommendation !== 'REFER' && run.recommendation !== params.decision,
        comment: params.comment ?? null,
      },
    });
    if (sanctionsOverride) {
      repo.audit({
        runId: params.runId,
        caseId: run.caseId,
        actor: params.actor,
        event: 'SANCTIONS_OVERRIDE',
        detail: { justification: params.comment?.trim() },
      });
    }
    repo.audit({ runId: params.runId, caseId: run.caseId, actor: 'supervisor', event: 'STATE_CHANGED', detail: { from: run.state, to: 'COMPLETED' } });
  });
}
