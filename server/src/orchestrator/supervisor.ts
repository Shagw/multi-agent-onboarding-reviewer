import { randomUUID } from 'node:crypto';
import type {
  AgentName,
  AgentOutcome,
  AutonomyMode,
  OnboardingCase,
  RecommendationOutput,
  RunState,
  SpecialistAgentName,
  SpecialistOutputs,
  StepStatus,
} from '../../../shared/contracts.js';
import type { Agent, AgentContext } from '../agents/agent.js';
import { DocumentCompletenessAgent } from '../agents/documentCompletenessAgent.js';
import { IdentityConsistencyAgent } from '../agents/identityConsistencyAgent.js';
import { RecommendationAgent } from '../agents/recommendationAgent.js';
import { RiskIndicatorAgent } from '../agents/riskIndicatorAgent.js';
import * as repo from '../db/repo.js';
import { createLLMProvider, type LLMProvider } from '../llm/provider.js';
import { evaluateAutonomy } from './autonomyPolicy.js';
import { executeDecision } from './actionExecutor.js';

export interface SupervisorConfig {
  maxAttemptsPerAgent: number;
  agentTimeoutMs: number;
  /** LLM-backed agents get a longer budget. */
  llmAgentTimeoutMs: number;
  backoffMs: number;
  /** Global budget of agent attempts per run – a hard termination guard. */
  maxTotalAttempts: number;
}

export const DEFAULT_CONFIG: SupervisorConfig = {
  maxAttemptsPerAgent: 3,
  agentTimeoutMs: Number(process.env.AGENT_TIMEOUT_MS ?? 2_000),
  llmAgentTimeoutMs: Number(process.env.LLM_AGENT_TIMEOUT_MS ?? 30_000),
  backoffMs: 150,
  maxTotalAttempts: 12,
};

/** Legal workflow state transitions. Anything else is a programming error. */
const TRANSITIONS: Record<RunState, readonly RunState[]> = {
  PENDING: ['RUNNING', 'FAILED'],
  RUNNING: ['AWAITING_HUMAN', 'COMPLETED', 'FAILED'],
  AWAITING_HUMAN: ['COMPLETED'],
  COMPLETED: [],
  FAILED: [],
};

class TimeoutError extends Error {}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Supervisor / orchestrator.
 *
 * Workflow (controlled hand-offs – agents never talk to each other directly):
 *   Stage 1  RISK_INDICATOR (gatekeeper)          ── hardStop? ──► terminate early, skip stage 2
 *   Stage 2  DOCUMENT_COMPLETENESS ∥ IDENTITY_CONSISTENCY
 *   Stage 3  RECOMMENDATION (consumes typed outcome envelopes of stages 1–2)
 *   Stage 4  Autonomy policy routes to AUTO_EXECUTE or AWAITING_HUMAN
 *
 * Termination conditions:
 *   - hard-stop from risk screening (early termination)
 *   - all stages finished
 *   - an agent exhausts its retries (run continues with an explicit FAILED outcome → REFER)
 *   - global attempt budget exhausted
 *   - unexpected supervisor error → FAILED
 */
export class Supervisor {
  private readonly risk = new RiskIndicatorAgent();
  private readonly documents = new DocumentCompletenessAgent();
  private readonly identity = new IdentityConsistencyAgent();
  private readonly recommender = new RecommendationAgent();

  constructor(
    private readonly config: SupervisorConfig = DEFAULT_CONFIG,
    private readonly llm: LLMProvider = createLLMProvider(),
  ) {}

  get agentDefinitions() {
    return [this.risk, this.documents, this.identity, this.recommender].map((a) => a.definition);
  }

  get llmName() {
    return this.llm.name;
  }

  async run(caseData: OnboardingCase, mode: AutonomyMode): Promise<string> {
    const runId = randomUUID();
    repo.insertRun(runId, caseData.id, mode);
    repo.updateCaseStatus(caseData.id, 'IN_REVIEW');
    repo.audit({ runId, caseId: caseData.id, actor: 'supervisor', event: 'RUN_CREATED', detail: { mode, llm: this.llm.name } });

    const state = { current: 'PENDING' as RunState, attemptsUsed: 0 };
    const transition = (to: RunState) => {
      if (!TRANSITIONS[state.current].includes(to)) {
        throw new Error(`Illegal state transition ${state.current} → ${to}`);
      }
      repo.audit({ runId, caseId: caseData.id, actor: 'supervisor', event: 'STATE_CHANGED', detail: { from: state.current, to } });
      state.current = to;
    };

    try {
      transition('RUNNING');
      repo.setRunState(runId, 'RUNNING');
      const now = new Date();

      // ---- Stage 1: risk gate ----
      const riskOutcome = await this.invoke(this.risk, {
        customer: { customerType: caseData.customer.customerType, nationality: caseData.customer.nationality },
        employment: {
          status: caseData.employment.status,
          annualIncome: caseData.employment.annualIncome,
          sourceOfFunds: caseData.employment.sourceOfFunds,
        },
        riskIndicators: caseData.riskIndicators,
      }, { runId, caseData, now, state });

      // ---- Stage 2: parallel specialists (unless hard-stopped) ----
      let docOutcome: AgentOutcome<SpecialistOutputs['DOCUMENT_COMPLETENESS']>;
      let idOutcome: AgentOutcome<SpecialistOutputs['IDENTITY_CONSISTENCY']>;
      if (riskOutcome.status === 'SUCCESS' && riskOutcome.output.hardStop) {
        const reason = 'Skipped: risk gate returned a hard-stop (early termination).';
        docOutcome = this.skip('DOCUMENT_COMPLETENESS', runId, reason);
        idOutcome = this.skip('IDENTITY_CONSISTENCY', runId, reason);
        repo.audit({ runId, caseId: caseData.id, actor: 'supervisor', event: 'EARLY_TERMINATION', detail: { reason: 'SANCTIONS_HARD_STOP' } });
      } else {
        [docOutcome, idOutcome] = await Promise.all([
          this.invoke(this.documents, {
            customerType: caseData.customer.customerType,
            employmentStatus: caseData.employment.status,
            identity: { documentType: caseData.identity.documentType, expiryDate: caseData.identity.expiryDate },
            documents: caseData.documents,
          }, { runId, caseData, now, state }),
          this.invoke(this.identity, {
            customer: { fullName: caseData.customer.fullName, dateOfBirth: caseData.customer.dateOfBirth },
            identity: caseData.identity,
            address: { line1: caseData.address.line1, postcode: caseData.address.postcode },
            documents: caseData.documents,
          }, { runId, caseData, now, state }),
        ]);
      }

      // ---- Stage 3: consolidation ----
      const recOutcome: AgentOutcome<RecommendationOutput> = await this.invoke(this.recommender, {
        customerName: caseData.customer.fullName,
        outcomes: { RISK_INDICATOR: riskOutcome, DOCUMENT_COMPLETENESS: docOutcome, IDENTITY_CONSISTENCY: idOutcome },
      }, { runId, caseData, now, state });

      // ---- Stage 4: autonomy routing (recommendation ≠ action) ----
      const routing = evaluateAutonomy(mode, recOutcome);
      const rec = recOutcome.status === 'SUCCESS' ? recOutcome.output : null;
      repo.audit({ runId, caseId: caseData.id, actor: 'autonomy-policy', event: 'ROUTING_DECIDED', detail: routing });

      if (routing.route === 'AUTO_EXECUTE') {
        repo.finaliseRun(runId, {
          state: 'RUNNING',
          recommendation: rec?.recommendation ?? null,
          confidence: rec?.confidence ?? null,
          routingReasons: routing.reasons,
          terminationReason: 'All stages completed; no exceptions – executed automatically.',
        });
        executeDecision({ runId, decision: routing.decision, actor: 'system:autonomy-policy', allowFromState: 'RUNNING' });
        state.current = 'COMPLETED';
      } else {
        transition('AWAITING_HUMAN');
        repo.finaliseRun(runId, {
          state: 'AWAITING_HUMAN',
          recommendation: rec?.recommendation ?? null,
          confidence: rec?.confidence ?? null,
          routingReasons: routing.reasons,
          terminationReason:
            riskOutcome.status === 'SUCCESS' && riskOutcome.output.hardStop
              ? 'Early termination: sanctions hard-stop.'
              : 'All stages completed; awaiting human decision.',
        });
        repo.updateCaseStatus(caseData.id, 'AWAITING_HUMAN');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      repo.audit({ runId, caseId: caseData.id, actor: 'supervisor', event: 'RUN_FAILED', detail: { error: message } });
      repo.finaliseRun(runId, {
        state: 'FAILED',
        recommendation: null,
        confidence: null,
        routingReasons: ['Workflow failed unexpectedly; case requires manual handling.'],
        terminationReason: `Supervisor error: ${message}`,
      });
      repo.updateCaseStatus(caseData.id, 'AWAITING_HUMAN');
    }
    return runId;
  }

  private skip<T>(agent: SpecialistAgentName, runId: string, reason: string): AgentOutcome<T> {
    repo.insertStep({ runId, agentName: agent, attempt: 0, status: 'SKIPPED', input: undefined, output: undefined, error: reason, durationMs: 0 });
    return { status: 'SKIPPED', reason, attempts: 0 };
  }

  /**
   * Invoke one agent with retry, timeout, runtime output validation, fault injection
   * (demo only) and a full audit trail of every attempt.
   */
  private async invoke<I, O>(
    agent: Agent<I, O>,
    input: I,
    env: { runId: string; caseData: OnboardingCase; now: Date; state: { attemptsUsed: number } },
  ): Promise<AgentOutcome<O>> {
    const name: AgentName = agent.definition.name;
    const fault = env.caseData.simulateFailure?.agent === name ? env.caseData.simulateFailure : undefined;
    let lastError = 'unknown error';
    const timeoutMs = name === 'RECOMMENDATION' ? this.config.llmAgentTimeoutMs : this.config.agentTimeoutMs;

    for (let attempt = 1; attempt <= this.config.maxAttemptsPerAgent; attempt++) {
      if (env.state.attemptsUsed >= this.config.maxTotalAttempts) {
        lastError = 'Global attempt budget exhausted';
        repo.audit({ runId: env.runId, actor: 'supervisor', event: 'BUDGET_EXHAUSTED', detail: { agent: name } });
        break;
      }
      env.state.attemptsUsed++;
      const ctx: AgentContext = { runId: env.runId, attempt, llm: this.llm, now: env.now };
      const started = performance.now();
      let status: StepStatus;
      let raw: unknown;

      try {
        raw = await this.withTimeout(this.execute(agent, input, ctx, fault, timeoutMs), timeoutMs);
        const parsed = agent.outputSchema.safeParse(raw);
        if (parsed.success) {
          repo.insertStep({ runId: env.runId, agentName: name, attempt, status: 'SUCCESS', input, output: parsed.data, error: null, durationMs: performance.now() - started });
          return { status: 'SUCCESS', output: parsed.data, attempts: attempt };
        }
        status = 'INVALID_OUTPUT';
        lastError = `Output failed contract validation: ${parsed.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join('.') || '(root)'} ${i.message}`)
          .join('; ')}`;
      } catch (err) {
        status = err instanceof TimeoutError ? 'TIMEOUT' : 'ERROR';
        lastError = err instanceof Error ? err.message : String(err);
      }

      repo.insertStep({ runId: env.runId, agentName: name, attempt, status, input, output: raw, error: lastError, durationMs: performance.now() - started });
      if (attempt < this.config.maxAttemptsPerAgent) {
        repo.audit({ runId: env.runId, actor: 'supervisor', event: 'AGENT_RETRY', detail: { agent: name, attempt, reason: lastError } });
        await sleep(this.config.backoffMs * 2 ** (attempt - 1));
      }
    }

    repo.audit({ runId: env.runId, actor: 'supervisor', event: 'AGENT_FAILED', detail: { agent: name, error: lastError } });
    return { status: 'FAILED', error: lastError, attempts: this.config.maxAttemptsPerAgent };
  }

  private async execute<I, O>(
    agent: Agent<I, O>,
    input: I,
    ctx: AgentContext,
    fault: OnboardingCase['simulateFailure'],
    timeoutMs: number,
  ): Promise<unknown> {
    if (fault && ctx.attempt <= fault.failAttempts) {
      if (fault.mode === 'THROW') throw new Error(`Simulated crash in ${agent.definition.name}`);
      if (fault.mode === 'TIMEOUT') await sleep(timeoutMs + 500);
      if (fault.mode === 'INVALID_OUTPUT') return { agent: agent.definition.name, summary: '', confidence: 7 };
    }
    return agent.run(input, ctx);
  }

  private withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(`Agent timed out after ${ms}ms`)), ms);
    });
    return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
  }
}
