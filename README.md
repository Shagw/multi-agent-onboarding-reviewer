# Multi-Agent Onboarding Case Reviewer

Specialised AI agents, coordinated by a supervisor, review a **synthetic** banking onboarding case and produce one explained recommendation – **Approve**, **Reject** or **Refer for manual review** – under two autonomy modes.

**Stack:** React + TypeScript (Vite) · Node.js + Express + TypeScript · SQLite with raw parameterised SQL · custom TypeScript orchestrator · Groq LLM (or Claude / deterministic mock).

```bash
npm install
cp server/.env.example server/.env   # optional: add GROQ_API_KEY; without it a mock LLM is used
npm run dev                          # API http://localhost:4000 · UI http://localhost:5173
npm test                             # backend + frontend automated tests
```

**Full setup guide (prerequisites, configuration, Postman, tests, troubleshooting): [`SETUP.md`](SETUP.md).** Postman collection: `postman/onboarding-reviewer.postman_collection.json`. Full design notes: [`docs/DESIGN.md`](docs/DESIGN.md).

> All data is synthetic. No real customer or banking information is used.

---

## Architecture

```mermaid
flowchart LR
  UI[React client] -- typed REST --> API[Express API + Zod validation]
  API --> SUP[Supervisor]
  SUP --> A1[Risk Indicator] & A2[Document Completeness] & A3[Identity Consistency] & A4[Recommendation]
  A4 -. narrative only .-> LLM[(Groq / Claude / Mock)]
  SUP --> POL[Autonomy policy]
  POL -- clean approval --> EXE[Action executor]
  API -- human decision --> EXE
  SUP & EXE --> REPO[Repository – raw SQL] --> DB[(SQLite)]
```

- **`shared/contracts.ts`** – one set of TypeScript types used by agents, API and UI.
- **Agents** analyse; **supervisor** coordinates; **autonomy policy** routes; **action executor** is the *only* code that can approve or reject a case; **repository** is the *only* module containing SQL.

## Agent responsibilities

Each agent implements `Agent<I, O>` with a declared goal, role, typed input slice, typed output and a Zod schema the supervisor validates before hand-off. Agents never call each other.

| Agent | Goal | Input | Output |
|---|---|---|---|
| **Risk Indicator** (gate) | Screen financial-crime risk; decide hard-stop | Screening flags, income, source of funds, expected volume | Risk score 0–100, level, `hardStop`, findings |
| **Document Completeness** | Required documents present, current, unexpired | Customer type, employment status, ID expiry, documents | Missing / stale documents, ID expired, findings |
| **Identity Consistency** | Name, DOB and address agree across sources | Declared identity, ID document, address, documents | Field mismatches, `consistent`, graded findings |
| **Recommendation** | Consolidate into one explainable recommendation | Typed outcome envelope from each specialist | APPROVE/REJECT/REFER, confidence, rationale, narrative |

The decision is made by deterministic, typed rules. **The LLM only writes the reviewer-facing narrative**; if it fails, a template is used and a `NARRATIVE_FALLBACK` finding is recorded.

## Workflow and orchestration approach

1. **Stage 1 – Risk gate.** A sanctions match is a hard-stop: stage 2 is skipped (early termination).
2. **Stage 2 – Document and Identity agents run in parallel.**
3. **Stage 3 – Recommendation** consumes `AgentOutcome<T>` envelopes (`SUCCESS | FAILED | SKIPPED`), so missing inputs are explicit.
4. **Stage 4 – Autonomy policy** auto-executes or routes to `AWAITING_HUMAN`.

- **State machine:** `PENDING → RUNNING → AWAITING_HUMAN → COMPLETED` (or `FAILED`); illegal transitions throw.
- **Failure handling:** per attempt timeout (2 s specialists, 30 s LLM agent), 3 attempts with exponential backoff, runtime output validation, a global budget of 12 attempts per run. An agent that still fails yields a `FAILED` outcome → REFER → human. The workflow never crashes on agent failure.
- **Termination:** all stages done · hard-stop · retries exhausted · budget exhausted · supervisor error · human decision. The reason is stored on each run.
- **Sanctions control:** a sanctions hard-stop is never auto-executed. A human may reject it, or approve it only with a written justification of at least 20 characters (e.g. a confirmed false-positive name match). The server enforces this, and the override is audited as `SANCTIONS_OVERRIDE`.
- **One outcome per case:** once a case is approved or rejected, older review runs still waiting for a human can no longer change it (409).
- **Autonomy modes:** `HUMAN_APPROVAL` (a human decides every case) and `EXCEPTION_ONLY` (only clean APPROVE with confidence ≥ 0.85 and complete analysis executes automatically; REFER, REJECT, failures and low confidence go to a human).
- **Auditability:** every agent attempt is stored in `agent_steps`; every state change, retry, routing decision and executed decision is stored in `audit_log`. Both are append-only, enforced by SQLite triggers. The UI shows the trace, findings, rationale, routing reasons and who executed the outcome (`APPROVED · Auto` / `· Human`).

## Assumptions

- Screening results (PEP, sanctions, adverse media) arrive as flags on the case; no external screening service is called.
- Uploaded "documents" are metadata (type, dates, name, address), not files to OCR.
- Policy rules are illustrative (e.g. proof of address ≤ 90 days old, minimum age 18), not a real bank's policy.
- A rejection is an adverse action and must always be signed off by a human.
- One reviewer at a time; the reviewer identifies themselves by name (no login).
- A review completes in well under a second (Groq ≈ 0.5 s), so it runs synchronously within the API request.

## Completed functionality

- Create (JSON editor), upload (`.json`) or select synthetic cases; 8 seeded scenarios covering clean, missing documents, identity mismatch, sanctions, PEP/business, and flaky, broken and slow agents.
- Four specialised agents with typed contracts and runtime validation; supervisor with staged, parallel, controlled hand-offs.
- Final recommendation with rationale and an LLM narrative (Groq, Claude or mock).
- Both autonomy modes; human approve/reject with comment; AI overrides flagged; sanctions approvals require a justification.
- Execution trace, per-agent findings, workflow diagram and audit log in the UI.
- Sidebar filters by created date (presets and custom range) and by outcome × Auto/Human.
- REST API with validation (400) and state guards (409); Postman collection.
- 34 automated tests: 17 backend and 17 frontend.

## Known limitations

- No authentication or roles; the reviewer name is free text.
- Reviews run synchronously in the request; concurrency guard is in-process only.
- SQLite, single node; no migrations framework.
- Agent rules are simple heuristics; no real document verification, OCR or screening.
- Policy thresholds are static and not versioned per run yet.
- No browser end-to-end tests (e.g. Playwright); frontend tests render components in jsdom with the API mocked.

## Security considerations

- **Synthetic data only.** The LLM receives only the customer name, the decided outcome and the rationale bullets (which can quote a mismatched name); it never receives the full case, document numbers, contact details or addresses.
- **Secrets** are kept in git-ignored `server/.env`; `.env.example` contains no values.
- **SQL injection:** every query uses bound parameters; SQL lives only in the repository.
- **Input validation:** every request body and query parameter is validated with Zod; agent outputs are validated before use.
- **Prompt-injection containment:** LLM output never influences the decision or any action; it is display text only.
- **Integrity:** the audit log and agent trace are append-only at the database level; decisions are transactional, one per run and one final outcome per case.
- **Sanctions control:** approving a sanctions hard-stop requires a human and a written justification, enforced server-side (400 otherwise) and audited as `SANCTIONS_OVERRIDE`.
- **CORS** is restricted to the client origin; JSON body size is limited to 1 MB.
- **Missing for production:** authentication, authorisation (maker-checker), rate limiting, TLS, encryption at rest, PII redaction in logs.

## How the solution would be productionised

- **Identity and access:** SSO (OIDC), role-based access (analyst, approver, admin), maker-checker for overrides; the authenticated user becomes the decision actor.
- **Data:** PostgreSQL with migrations; the repository already isolates SQL, so only the placeholder syntax changes. Encryption at rest, retention policies, PII tokenisation.
- **Execution:** move runs to a durable job queue with idempotency keys; the UI polls `GET /api/runs/:id` (the state machine already supports asynchronous runs). Horizontal scaling and a distributed lock per case.
- **Integrations:** real screening, document-verification and company-registry services behind the same typed agent contracts.
- **Observability:** structured logs, OpenTelemetry traces per run and agent, metrics (auto-execution rate, override rate, retries, latency, LLM fallbacks) and alerting.
- **Delivery:** CI running typecheck, tests and dependency scans; containerised deploys; environment-specific config and secrets in a vault.
- **Governance:** version the policy and agent rules and store the version on each run; model-risk documentation for the LLM.

## How autonomy could be increased safely over time

| Level | Behaviour | Status |
|---|---|---|
| L0 Assist | Humans decide everything | ✅ `HUMAN_APPROVAL` |
| L1 Clean approvals | Auto-approve clean, high-confidence cases | ✅ `EXCEPTION_ONLY` |
| L2 Risk-tiered | Thresholds per product / risk tier | Next |
| L3 Supervised auto-decline | Auto-reject only unambiguous, rule-backed cases, with sampled QA and an appeal path | Future |
| L4 Oversight | Humans manage policy and exceptions, not individual cases | Long-term |

Gates before each step: **shadow mode** (record what the policy *would* do next to human decisions); promote only on measured agreement with zero critical misses; **calibrated confidence**; monitoring of override and auto-execution rates (overrides are already recorded); **policy versioning** on each run; **sampled human QA**; and a **kill switch** that returns everything to `HUMAN_APPROVAL`. Adverse actions are automated last. Widening autonomy only changes `autonomyPolicy.ts` configuration; agents and the workflow stay the same.

## Automated tests

`npm test` runs both suites (34 tests).

**Backend** (Node test runner via `tsx`): real agents, real supervisor and real SQL against in-memory SQLite, with the mock LLM.

| Suite | Verifies |
|---|---|
| `server/test/autonomyPolicy.test.ts` | HUMAN_APPROVAL always routes to a human; clean approvals auto-execute; **REJECT is never auto-executed**; REFER, low confidence, incomplete analysis and recommendation-agent failure go to a human |
| `server/test/workflow.test.ts` | Auto-approve end to end with stage order; sanctions early termination; retry after crash; retry after timeout; invalid output ×3 → REFER to a human; human decides exactly once (409 on repeat); an older pending run cannot flip a decided case; **sanctions override**: approval without justification refused (400), the system can never approve, justified approval audited, rejection needs no justification; audit tables reject UPDATE/DELETE |

**Frontend** (Vitest + React Testing Library in jsdom; fixtures are typed against the shared contracts, and the API client is mocked).

| Suite | Verifies |
|---|---|
| `client/src/components/RunView.test.tsx` | Sanctions decision panel: warning shown, **Approve disabled until a ≥ 20-character justification**, trimmed reviewer and justification sent, rejection allowed without one, server refusal message shown; normal case needs no comment but needs a reviewer name; older runs of a decided case show no decision panel; executed sanctions approval labelled as an override with its justification |
| `client/src/components/CaseList.test.tsx` | Outcome badges show Auto vs Human; filtering by outcome × channel; empty outcome chips hidden; date presets reported and custom range inputs shown |
| `client/src/components/DateFilter.test.ts` | UI date presets → exact API ranges (today, last 7 / 30 days, custom range with an inclusive "To" day, open-ended ranges), with a fixed clock |

The tests were confirmed to catch real regressions: allowing auto-reject in the policy fails 2 backend tests, and removing the UI justification check fails a frontend test.

## Commit history

Small, descriptive commits on `main`, one per feature:

```
Add frontend tests (Vitest + React Testing Library)
Require written justification to approve a sanctions hard-stop; one outcome per case
Add setup instructions (SETUP.md)
Add automated tests, brief README and detailed design doc
Add created-date filter (presets + custom range) and widen sidebar
Show whether approvals/rejections were auto-executed or decided by a human
Add React frontend: case list, case creation/upload, review runs, trace, findings, audit and human decisions
Default Groq model to openai/gpt-oss-120b with low reasoning effort
Add Groq LLM provider with env-file config and graceful fallback
Add Postman collection and backend run/API docs
Add server: typed agent contracts, supervisor, autonomy policy and raw-SQL persistence
Initial commit: project README and gitignore
```
