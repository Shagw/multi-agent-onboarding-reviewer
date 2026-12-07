import type {
  AgentOutcome,
  Finding,
  Recommendation,
  RecommendationOutput,
  SpecialistAgentName,
  SpecialistOutputs,
} from '../../../shared/contracts.js';
import { type Agent, type AgentContext, recommendationOutputSchema } from './agent.js';

export interface RecommendationInput {
  customerName: string;
  outcomes: { [K in SpecialistAgentName]: AgentOutcome<SpecialistOutputs[K]> };
}

export class RecommendationAgent implements Agent<RecommendationInput, RecommendationOutput> {
  readonly definition = {
    name: 'RECOMMENDATION',
    goal: 'Consolidate specialist findings into one explainable recommendation: APPROVE, REJECT or REFER.',
    role: 'Synthesiser (final stage). Produces a recommendation only – it cannot execute any action.',
    consumes: 'The typed outcome envelope (success / failed / skipped) from every specialist agent.',
    produces: 'Recommendation, confidence, rationale bullets and a narrative explanation.',
  } as const;
  readonly outputSchema = recommendationOutputSchema;

  async run(input: RecommendationInput, ctx: AgentContext): Promise<RecommendationOutput> {
    const { DOCUMENT_COMPLETENESS: doc, IDENTITY_CONSISTENCY: id, RISK_INDICATOR: risk } = input.outcomes;
    const rationale: string[] = [];
    const findings: Finding[] = [];
    const incomplete = (Object.keys(input.outcomes) as SpecialistAgentName[]).filter(
      (k) => input.outcomes[k].status === 'FAILED',
    );

    const allFindings = [doc, id, risk].flatMap((o) => (o.status === 'SUCCESS' ? o.output.findings : []));
    const has = (sev: Finding['severity']) => allFindings.some((f) => f.severity === sev);

    let rec: Recommendation;

    // Policy, in strict priority order.
    if (risk.status === 'SUCCESS' && risk.output.hardStop) {
      rec = 'REJECT';
      rationale.push('Risk screening returned a hard-stop (sanctions match).');
    } else if (incomplete.length > 0) {
      rec = 'REFER';
      rationale.push(`Analysis incomplete – ${incomplete.join(', ')} failed after retries; a human must review.`);
      findings.push({ code: 'INCOMPLETE_ANALYSIS', severity: 'HIGH', message: `Missing agent output: ${incomplete.join(', ')}.` });
    } else if (has('CRITICAL')) {
      rec = 'REJECT';
      rationale.push(
        ...allFindings.filter((f) => f.severity === 'CRITICAL').map((f) => `Critical: ${f.message}`),
      );
    } else if (has('HIGH') || has('MEDIUM')) {
      rec = 'REFER';
      rationale.push(
        ...allFindings
          .filter((f) => f.severity === 'HIGH' || f.severity === 'MEDIUM')
          .map((f) => `${f.severity === 'HIGH' ? 'High' : 'Medium'}: ${f.message}`),
      );
    } else {
      rec = 'APPROVE';
      rationale.push('All required documents present and current.');
      rationale.push('Identity details consistent across sources.');
      if (risk.status === 'SUCCESS') rationale.push(`Risk is ${risk.output.riskLevel} (score ${risk.output.riskScore}/100).`);
      for (const f of allFindings.filter((f) => f.severity === 'LOW')) rationale.push(`Noted (low): ${f.message}`);
    }

    const confidences = [doc, id, risk].flatMap((o) => (o.status === 'SUCCESS' ? [o.output.confidence] : []));
    const confidence = Number(
      ((confidences.length ? Math.min(...confidences) : 0) * (incomplete.length ? 0.5 : 1)).toFixed(2),
    );

    // The LLM explains; it never decides. Fall back to the deterministic template if it fails.
    let narrative: string;
    let narrativeSource: RecommendationOutput['narrativeSource'] = ctx.llm.name;
    try {
      narrative = await ctx.llm.writeNarrative({ customerName: input.customerName, recommendation: rec, rationale });
    } catch (e) {
      narrative = `${rec}: ${rationale.join(' ')}`;
      narrativeSource = 'mock-llm';
      findings.push({ code: 'NARRATIVE_FALLBACK', severity: 'INFO', message: `LLM narrative unavailable (${(e as Error).message}); used template.` });
    }

    return {
      agent: 'RECOMMENDATION',
      summary: `${rec} (confidence ${confidence})`,
      confidence,
      findings,
      recommendation: rec,
      rationale,
      narrative,
      narrativeSource,
      incompleteInputs: incomplete,
    };
  }
}
