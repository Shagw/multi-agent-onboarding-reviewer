import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { AgentName, CaseDetailResponse, MetaResponse, OnboardingCase, RunDetail } from '../../../shared/contracts.js';
import * as repo from '../db/repo.js';
import { ActionError, executeDecision } from '../orchestrator/actionExecutor.js';
import { DEFAULT_POLICY } from '../orchestrator/autonomyPolicy.js';
import { DEFAULT_CONFIG, Supervisor } from '../orchestrator/supervisor.js';
import { caseListQuerySchema, decisionSchema, newCaseSchema, startRunSchema } from '../validation.js';

export function createApiRouter(supervisor: Supervisor): Router {
  const r = Router();
  const runningCases = new Set<string>();

  const runDetail = (runId: string): RunDetail | undefined => {
    const run = repo.getRun(runId);
    if (!run) return undefined;
    const steps = repo.listSteps(runId);
    const outputs: Partial<Record<AgentName, unknown>> = {};
    for (const s of steps) if (s.status === 'SUCCESS') outputs[s.agentName] = s.output;
    return { run, steps, outputs, audit: repo.listAudit(runId), decision: repo.getDecision(runId) };
  };

  r.get('/meta', (_req, res) => {
    const meta: MetaResponse = { agents: supervisor.agentDefinitions, llm: supervisor.llmName, policy: DEFAULT_POLICY, supervisor: DEFAULT_CONFIG };
    res.json(meta);
  });

  /** GET /api/cases?from=<ISO>&to=<ISO> – optional created_at range (from inclusive, to exclusive). */
  r.get('/cases', (req, res) => {
    const q = caseListQuerySchema.safeParse(req.query);
    if (!q.success) {
      return res.status(400).json({ error: 'Invalid date filter', issues: q.error.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`) });
    }
    res.json(repo.listCases(q.data));
  });

  r.get('/cases/:id', (req: Request<{ id: string }>, res) => {
    const c = repo.getCase(req.params.id);
    if (!c) return res.status(404).json({ error: 'Case not found' });
    const runs = repo.listRunsForCase(req.params.id);
    const decided = runs.find((r) => r.decidedBy !== null);
    const body: CaseDetailResponse = {
      ...c,
      decidedBy: decided?.decidedBy ?? null,
      decisionChannel: decided?.decisionChannel ?? null,
      runs,
    };
    res.json(body);
  });

  r.post('/cases', (req, res) => {
    const parsed = newCaseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid case', issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
    }
    const c: OnboardingCase = { id: `CASE-${randomUUID().slice(0, 8).toUpperCase()}`, ...parsed.data };
    repo.insertCase(c);
    repo.audit({ caseId: c.id, actor: 'api', event: 'CASE_CREATED' });
    res.status(201).json(c);
  });

  r.post('/cases/:id/runs', async (req: Request<{ id: string }>, res: Response) => {
    const parsed = startRunSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'autonomyMode must be HUMAN_APPROVAL or EXCEPTION_ONLY' });
    const c = repo.getCase(req.params.id);
    if (!c) return res.status(404).json({ error: 'Case not found' });
    if (c.status === 'APPROVED' || c.status === 'REJECTED') {
      return res.status(409).json({ error: `Case is already ${c.status}.` });
    }
    if (runningCases.has(c.data.id)) return res.status(409).json({ error: 'A review is already running for this case.' });

    runningCases.add(c.data.id);
    try {
      const runId = await supervisor.run(c.data, parsed.data.autonomyMode);
      res.status(201).json(runDetail(runId));
    } finally {
      runningCases.delete(c.data.id);
    }
  });

  r.get('/runs/:id', (req: Request<{ id: string }>, res) => {
    const d = runDetail(req.params.id);
    if (!d) return res.status(404).json({ error: 'Run not found' });
    res.json(d);
  });

  r.post('/runs/:id/decision', (req: Request<{ id: string }>, res) => {
    const parsed = decisionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'decision (APPROVE|REJECT) and reviewer are required' });
    try {
      executeDecision({
        runId: req.params.id,
        decision: parsed.data.decision,
        actor: `human:${parsed.data.reviewer}`,
        comment: parsed.data.comment,
        allowFromState: 'AWAITING_HUMAN',
      });
      res.json(runDetail(req.params.id));
    } catch (e) {
      if (e instanceof ActionError) return res.status(e.httpStatus).json({ error: e.message });
      throw e;
    }
  });

  return r;
}
