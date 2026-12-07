import { z } from 'zod';
import type {
  AgentName,
  DocumentCompletenessOutput,
  Finding,
  IdentityConsistencyOutput,
  RecommendationOutput,
  RiskIndicatorOutput,
} from '../../../shared/contracts.js';
import type { LLMProvider } from '../llm/provider.js';

/**
 * An agent is more than a function: it declares its goal, its role in the
 * workflow, the typed input it accepts and an output schema the supervisor
 * validates at runtime before anything is handed to the next stage.
 */
export interface AgentDefinition {
  name: AgentName;
  goal: string;
  role: string;
  consumes: string;
  produces: string;
}

export interface AgentContext {
  runId: string;
  attempt: number;
  llm: LLMProvider;
  /** Reference "today" so runs are reproducible / testable. */
  now: Date;
}

export interface Agent<I, O> {
  readonly definition: AgentDefinition;
  readonly outputSchema: z.ZodType<O>;
  run(input: I, ctx: AgentContext): Promise<O>;
}

// ---------- Runtime output contracts (validated by the supervisor) ----------

const severity = z.enum(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
export const findingSchema: z.ZodType<Finding> = z.object({
  code: z.string().min(1),
  severity,
  message: z.string().min(1),
  field: z.string().optional(),
});

const base = {
  summary: z.string().min(1),
  confidence: z.number().min(0).max(1),
  findings: z.array(findingSchema),
};

const docType = z.enum(['PROOF_OF_ID', 'PROOF_OF_ADDRESS', 'PROOF_OF_INCOME', 'COMPANY_REGISTRATION']);

export const documentOutputSchema: z.ZodType<DocumentCompletenessOutput> = z.object({
  ...base,
  agent: z.literal('DOCUMENT_COMPLETENESS'),
  complete: z.boolean(),
  requiredDocuments: z.array(docType),
  missingDocuments: z.array(docType),
  staleDocuments: z.array(docType),
  idDocumentExpired: z.boolean(),
});

export const identityOutputSchema: z.ZodType<IdentityConsistencyOutput> = z.object({
  ...base,
  agent: z.literal('IDENTITY_CONSISTENCY'),
  consistent: z.boolean(),
  mismatches: z.array(
    z.object({ field: z.string(), expected: z.string(), actual: z.string(), source: z.string() }),
  ),
});

export const riskOutputSchema: z.ZodType<RiskIndicatorOutput> = z.object({
  ...base,
  agent: z.literal('RISK_INDICATOR'),
  riskScore: z.number().min(0).max(100),
  riskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  hardStop: z.boolean(),
});

export const recommendationOutputSchema: z.ZodType<RecommendationOutput> = z.object({
  ...base,
  agent: z.literal('RECOMMENDATION'),
  recommendation: z.enum(['APPROVE', 'REJECT', 'REFER']),
  rationale: z.array(z.string()).min(1),
  narrative: z.string(),
  narrativeSource: z.enum(['mock-llm', 'claude', 'groq']),
  incompleteInputs: z.array(z.enum(['DOCUMENT_COMPLETENESS', 'IDENTITY_CONSISTENCY', 'RISK_INDICATOR'])),
});

// ---------- Helpers shared by agents ----------

export const daysBetween = (a: Date, b: Date): number =>
  Math.floor((b.getTime() - a.getTime()) / 86_400_000);

export const normalise = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
