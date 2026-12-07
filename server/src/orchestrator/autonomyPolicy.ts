import type {
  AgentOutcome,
  AutonomyMode,
  Decision,
  RecommendationOutput,
} from '../../../shared/contracts.js';

/**
 * The autonomy policy is the ONLY component allowed to turn an AI recommendation
 * into an executable action without a human. It is deliberately conservative and
 * configuration-driven so autonomy can be widened progressively (see README roadmap).
 */
export interface AutonomyPolicyConfig {
  /** Minimum consolidated confidence required for straight-through processing. */
  minConfidenceForAuto: number;
  /** Which decisions may ever be executed without a human. Adverse actions stay human. */
  autoExecutableDecisions: readonly Decision[];
  /** A human may approve a sanctions hard-stop only with a written justification of at least this length. */
  sanctionsOverrideMinJustification: number;
}

export const DEFAULT_POLICY: AutonomyPolicyConfig = {
  minConfidenceForAuto: 0.85,
  autoExecutableDecisions: ['APPROVE'],
  sanctionsOverrideMinJustification: 20,
};

export type RoutingDecision =
  | { route: 'AUTO_EXECUTE'; decision: Decision; reasons: string[] }
  | { route: 'HUMAN'; reasons: string[] };

export function evaluateAutonomy(
  mode: AutonomyMode,
  rec: AgentOutcome<RecommendationOutput>,
  policy: AutonomyPolicyConfig = DEFAULT_POLICY,
): RoutingDecision {
  if (mode === 'HUMAN_APPROVAL') {
    return { route: 'HUMAN', reasons: ['Autonomy mode HUMAN_APPROVAL: every case needs a human decision.'] };
  }
  if (rec.status !== 'SUCCESS') {
    return { route: 'HUMAN', reasons: ['Exception: recommendation agent did not produce a valid output.'] };
  }

  const out = rec.output;
  const reasons: string[] = [];
  if (out.recommendation === 'REFER') reasons.push('Exception: agents recommend referral for manual review.');
  if (out.recommendation !== 'REFER' && !policy.autoExecutableDecisions.includes(out.recommendation)) {
    reasons.push(`Exception: ${out.recommendation} is an adverse action and always requires human sign-off.`);
  }
  if (out.incompleteInputs.length) reasons.push(`Exception: incomplete analysis (${out.incompleteInputs.join(', ')}).`);
  if (out.confidence < policy.minConfidenceForAuto) {
    reasons.push(`Exception: confidence ${out.confidence} below threshold ${policy.minConfidenceForAuto}.`);
  }

  if (reasons.length) return { route: 'HUMAN', reasons };
  return {
    route: 'AUTO_EXECUTE',
    decision: out.recommendation as Decision,
    reasons: [
      `No exceptions: ${out.recommendation} with confidence ${out.confidence} ≥ ${policy.minConfidenceForAuto}; executed by autonomy policy.`,
    ],
  };
}
