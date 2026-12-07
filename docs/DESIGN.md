# Multi-Agent Onboarding Case Reviewer – Design Notes

> Detailed companion to the [README](../README.md).

A full-stack TypeScript application in which **specialised AI agents collaborate, under a supervisor, to review a synthetic banking onboarding case** and produce one consolidated, explained recommendation: **Approve**, **Reject** or **Refer for manual review**.

> **All data in this project is synthetic.** Names, document numbers, addresses and screening results are fictitious. No real customer or banking information is used anywhere.

| Layer | Technology |
|---|---|
| Frontend | React 19 + TypeScript (Vite) |
| Backend | Node.js + Express + TypeScript |
| Database | SQLite (`better-sqlite3`) with **raw, parameterised SQL** – no ORM |
| Orchestration | Custom TypeScript supervisor (no framework) |
| LLM | Groq (`openai/gpt-oss-120b`) · Claude · or a deterministic mock – pluggable |
| Contracts | Shared TypeScript types (`shared/contracts.ts`) + Zod runtime validation |

---

## Contents

1. [Quick start](#quick-start)
2. [Architecture](#architecture)
3. [The agents](#the-agents)
4. [Workflow, hand-offs and termination](#workflow-hand-offs-and-termination)
5. [Failure and retry handling](#failure-and-retry-handling)
6. [Autonomy modes](#autonomy-modes)
7. [Recommendation vs. executable action](#recommendation-vs-executable-action)
8. [Auditability and explainability](#auditability-and-explainability)
9. [Roadmap to autonomous operation](#roadmap-to-autonomous-operation)
10. [Data model](#data-model)
11. [API](#api)
12. [Seeded demo scenarios](#seeded-demo-scenarios)
13. [Frontend](#frontend)
14. [Configuration](#configuration)
15. [Project structure](#project-structure)
16. [Design decisions and trade-offs](#design-decisions-and-trade-offs)

---

## Quick start

Requirements: **Node.js 22+** (developed on Node 24).

```bash
git clone https://github.com/Shagw/multi-agent-onboarding-reviewer.git
cd multi-agent-onboarding-reviewer
npm install                       # installs server + client (npm workspaces)

cp server/.env.example server/.env   # optional: add GROQ_API_KEY for LLM narratives
npm run dev                          # API → http://localhost:4000, UI → http://localhost:5173
```

- On first start the server creates `server/onboarding.db` and seeds **8 synthetic cases**.
- Without an API key the app runs fully on the **mock LLM** – every feature works.
- Reset demo data: stop the server and delete `server/onboarding.db*`.
- API testing: import `postman/onboarding-reviewer.postman_collection.json` into Postman.

Other scripts:

| Command | Purpose |
|---|---|
| `npm run dev -w server` | API only (watch mode) |
| `npm run dev -w client` | UI only (proxies `/api` → `:4000`) |
| `npm run typecheck` | Strict TypeScript check of server and client |
| `npm run build` | Production build of both |

---

## Architecture

```mermaid
flowchart LR
  subgraph Client["React client (Vite)"]
    UI[Case list · Case view · Run view · Decision panel]
  end

  subgraph Server["Node.js / Express API"]
    API[REST routes + Zod validation]
    SUP[Supervisor / Orchestrator]
    subgraph Agents
      RISK[Risk Indicator]
      DOC[Document Completeness]
      ID[Identity Consistency]
      REC[Recommendation]
    end
    POL[Autonomy Policy]
    EXE[Action Executor]
    LLM[(LLM provider<br/>Groq · Claude · Mock)]
    REPO[Repository<br/>raw SQL only]
  end

  DB[(SQLite)]

  UI -- typed fetch --> API
  API --> SUP
  SUP --> RISK & DOC & ID & REC
  REC -. narrative only .-> LLM
  SUP --> POL
  POL -- auto-execute allowed --> EXE
  API -- human decision --> EXE
  SUP & EXE & API --> REPO --> DB
```

**Separation of concerns**

| Component | Responsibility | Can change case outcome? |
|---|---|---|
| Agents | Analyse one slice of the case; return a typed, validated output | **No** |
| Supervisor | Sequence agents, pass data between them, retries, timeouts, state, termination | No |
| Autonomy policy | Decide whether a recommendation may execute without a human | No (it only routes) |
| **Action executor** | The **only** code that approves/rejects a case | **Yes** |
| Repository | The **only** module containing SQL | – |

Frontend and backend share one contract file, `shared/contracts.ts`, so a change to an agent's output type is a compile error in both the server and the UI.

---

## The agents

Each agent is a class implementing `Agent<I, O>`: it declares a **definition** (name, goal, role, what it consumes and produces), a **typed input**, a **typed output**, and a **Zod output schema** that the supervisor validates at runtime before anything is handed to the next stage. Agents only see the slice of the case they need, and they never call each other.

```ts
interface Agent<I, O> {
  readonly definition: { name; goal; role; consumes; produces };
  readonly outputSchema: z.ZodType<O>;
  run(input: I, ctx: AgentContext): Promise<O>;
}
```

| Agent | Goal | Role in workflow | Input (typed slice) | Output (typed contract) |
|---|---|---|---|---|
| **Risk Indicator** | Screen for financial-crime risk; decide whether a hard-stop applies | **Gatekeeper** – stage 1; a hard-stop terminates the workflow early | Customer type & nationality, employment (status, income, source of funds), risk indicators | `RiskIndicatorOutput`: `riskScore` 0–100, `riskLevel`, `hardStop`, findings |
| **Document Completeness** | Confirm every required document is present, current and unexpired | Specialist – stage 2, in parallel | Customer type, employment status, ID type & expiry, supporting documents | `DocumentCompletenessOutput`: required / missing / stale documents, `idDocumentExpired`, `complete`, findings |
| **Identity Consistency** | Verify name, DOB and address agree across application, ID and documents | Specialist – stage 2, in parallel | Declared name & DOB, ID details, declared address, supporting documents | `IdentityConsistencyOutput`: `consistent`, field `mismatches[]`, graded findings |
| **Recommendation** | Consolidate all findings into one explainable recommendation | **Synthesiser** – stage 3; produces a recommendation, cannot act | `AgentOutcome` envelope (SUCCESS / FAILED / SKIPPED) from every specialist | `RecommendationOutput`: `recommendation`, `confidence`, `rationale[]`, `narrative`, `incompleteInputs[]` |

Every output shares a common base: `summary`, `confidence` (0–1) and `findings[]` (`code`, `severity` INFO → CRITICAL, `message`, `field`).

### Agent rules (summary)

- **Risk Indicator** – sanctions match: +100 and **hard-stop**; PEP +35; adverse media +25; high-risk country +25; expected annual volume > 3× income +20; vague source of funds (`cash`, `unknown`, `gift` …) +15; business customer +5. Level: ≥ 60 HIGH, ≥ 30 MEDIUM, otherwise LOW.
- **Document Completeness** – proof of ID and address always required; proof of income for employed / self-employed; company registration for business customers. Proof of address older than **90 days** is stale; an expired ID is a HIGH finding.
- **Identity Consistency** – normalised name comparison with graded severity (word order differs → LOW; ≥ 85 % similar → MEDIUM; otherwise HIGH); DOB mismatch HIGH; proof-of-address postcode mismatch HIGH; applicant under 18 **CRITICAL**.
- **Recommendation** – strict priority order:
  1. Risk hard-stop → **REJECT**
  2. Any specialist FAILED after retries → **REFER** (analysis incomplete; confidence halved)
  3. Any CRITICAL finding → **REJECT**
  4. Any HIGH or MEDIUM finding → **REFER**
  5. Otherwise → **APPROVE**

  Confidence = the lowest specialist confidence (× 0.5 if any input is missing).

### Role of the LLM

The LLM **explains; it never decides.** The Recommendation agent decides with typed, deterministic policy, then asks the LLM to write a short narrative for the reviewer from those facts only. This keeps outcomes reproducible and auditable, and prevents a hallucination from changing a banking decision. If the LLM fails (bad key, timeout, refusal), the agent falls back to a template narrative and records a `NARRATIVE_FALLBACK` finding – the review never fails because of the LLM.

---

## Workflow, hand-offs and termination

```mermaid
flowchart TD
  S([Run started]) --> R[Stage 1 · Risk Indicator]
  R -->|hardStop = true| SK[Stage 2 skipped<br/>EARLY_TERMINATION audited]
  R -->|no hard-stop| P{{Stage 2 · in parallel}}
  P --> D[Document Completeness]
  P --> I[Identity Consistency]
  D --> C[Stage 3 · Recommendation]
  I --> C
  SK --> C
  C --> A{Stage 4 · Autonomy policy}
  A -->|AUTO_EXECUTE| X[Action executor<br/>system:autonomy-policy]
  A -->|HUMAN| H[[AWAITING_HUMAN]]
  H -->|reviewer decides| X2[Action executor<br/>human:name]
  X --> E([COMPLETED])
  X2 --> E
```

**Controlled hand-offs.** Only the supervisor moves data between agents. It builds each agent's input from the case explicitly (agents never receive the whole case), validates each output against its schema, and wraps the result in a typed envelope:

```ts
type AgentOutcome<T> =
  | { status: 'SUCCESS'; output: T; attempts: number }
  | { status: 'FAILED'; error: string; attempts: number }
  | { status: 'SKIPPED'; reason: string; attempts: 0 };
```

The Recommendation agent therefore always knows exactly which inputs are trustworthy, missing or skipped.

**Workflow state machine** (illegal transitions throw):

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> RUNNING
  PENDING --> FAILED
  RUNNING --> AWAITING_HUMAN
  RUNNING --> COMPLETED: auto-executed
  RUNNING --> FAILED: supervisor error
  AWAITING_HUMAN --> COMPLETED: human decision
  COMPLETED --> [*]
  FAILED --> [*]
```

**Termination conditions** – a run always ends in a defined state, and `termination_reason` records why:

| Condition | Result |
|---|---|
| All stages complete, no exceptions (EXCEPTION_ONLY mode) | Auto-executed → `COMPLETED` |
| All stages complete, exception or HUMAN_APPROVAL mode | `AWAITING_HUMAN` |
| Sanctions hard-stop at stage 1 | **Early termination** – stage 2 skipped, REJECT recommended → `AWAITING_HUMAN` |
| An agent exhausts its retries | Explicit `FAILED` outcome → REFER → `AWAITING_HUMAN` |
| Global attempt budget (12 per run) exhausted | Remaining agents fail fast → REFER → `AWAITING_HUMAN` |
| Unexpected supervisor error | `FAILED`, case routed to manual handling |
| Human decision recorded | `COMPLETED` (a run can be decided only once) |

---

## Failure and retry handling

Every agent call goes through `Supervisor.invoke()`:

| Mechanism | Value |
|---|---|
| Max attempts per agent | 3 |
| Timeout per attempt | 2 s (specialists) · 30 s (LLM-backed Recommendation agent) |
| Backoff | Exponential: 150 ms, 300 ms |
| Output validation | Zod schema; failure → `INVALID_OUTPUT`, retried |
| Global budget | 12 attempts per run |
| After exhausting retries | Typed `FAILED` outcome – the workflow **continues** and routes to a human |

Each attempt (success or failure) is written to `agent_steps` with status `SUCCESS | ERROR | TIMEOUT | INVALID_OUTPUT | SKIPPED`, duration, input, output and error. Retries and failures are also written to the audit log.

**Fault injection (demo only).** A case may carry `simulateFailure: { agent, mode: THROW | TIMEOUT | INVALID_OUTPUT, failAttempts }` so failure handling can be shown live (see cases 006–008).

---

## Autonomy modes

Chosen per run:

| Mode | Behaviour |
|---|---|
| **HUMAN_APPROVAL** – Human approval required | Agents recommend; **every** case waits for a human decision |
| **EXCEPTION_ONLY** – Human review only on exception | Clean cases execute automatically; anything else goes to a human |

In EXCEPTION_ONLY mode, a run is an **exception** (routed to a human) if any of these hold:

- the recommendation is REFER;
- the recommendation is an **adverse action** (REJECT) – rejections are never auto-executed;
- any specialist agent failed (incomplete analysis);
- consolidated confidence is below **0.85**;
- the Recommendation agent itself failed.

Policy configuration (`server/src/orchestrator/autonomyPolicy.ts`):

```ts
export const DEFAULT_POLICY = {
  minConfidenceForAuto: 0.85,
  autoExecutableDecisions: ['APPROVE'],   // adverse actions always need a human
};
```

The routing decision and its reasons are stored on the run (`routing_reasons`) and shown in the UI, so it is always clear *why* a case did or did not need a human.

---

## Recommendation vs. executable action

| | AI recommendation | Executable action |
|---|---|---|
| Produced by | Recommendation agent | Action executor |
| Stored in | `workflow_runs.recommendation` | `decisions` table |
| Values | APPROVE / REJECT / REFER | APPROVE / REJECT |
| Effect | None – advisory | Changes case status to APPROVED / REJECTED |
| Actor | Agent | `system:autonomy-policy` **or** `human:<name>` |

- `executeDecision()` is the single place where a case outcome changes. It runs in **one SQL transaction**: insert the decision, update the case, complete the run, write the audit events.
- Guards: the run must be in the expected state, and `decisions.run_id` is `UNIQUE`, so a run cannot be decided twice (HTTP 409).
- Humans can override the AI; overrides are flagged (`overrodeAi`) in the audit log and in the UI.
- **Sanctions control:** a sanctions hard-stop can never be approved by the system. A human may approve it only with a written justification of at least `sanctionsOverrideMinJustification` (20) characters – e.g. a confirmed false-positive name match – otherwise the API returns 400. The override is recorded as a `SANCTIONS_OVERRIDE` audit event and shown as a *Sanctions override* badge.
- **One outcome per case:** once a case is APPROVED or REJECTED, any older run still awaiting a human is closed for decisions (409).
- Every case shows **who** executed its outcome: `APPROVED · ⚙ Auto`, `APPROVED · 👤 Human`, `REJECTED · 👤 Human` (exposed in the API as `decisionChannel: AUTO | HUMAN`).

---

## Auditability and explainability

| What | Where |
|---|---|
| Every agent attempt (input, output, status, duration, error) | `agent_steps` – **append-only** (an SQLite trigger blocks UPDATE) |
| Every state change, retry, failure, early termination, routing decision and executed decision | `audit_log` – **append-only** (triggers block UPDATE and DELETE) |
| Why this recommendation | `rationale[]` (deterministic) + `narrative` (LLM) + per-agent findings |
| Why a human was / wasn't needed | `routing_reasons[]` on the run |
| Why the run ended | `termination_reason` on the run |
| Who executed the outcome, and whether they overrode the AI | `decisions` + `DECISION_EXECUTED` audit event |

All of this is returned by `GET /api/runs/:id` and rendered in the run view (execution trace table with expandable input/output JSON, plus an audit timeline).

---

## Roadmap to autonomous operation

The system is built so autonomy can be **widened step by step with evidence**, without rewriting agents: only the policy configuration and its safeguards change.

| Level | Name | Who executes | Status |
|---|---|---|---|
| **L0** | Assist | Human decides everything; agents only advise | ✅ `HUMAN_APPROVAL` mode |
| **L1** | Straight-through on clean approvals | Policy auto-approves clean, high-confidence cases; all exceptions to humans | ✅ `EXCEPTION_ONLY` mode (current default) |
| **L2** | Risk-tiered autonomy | Thresholds per product / risk tier (e.g. auto-approve LOW-risk retail only; lower confidence bar where a downstream control exists) | Next – policy config per segment |
| **L3** | Supervised auto-decline | Auto-reject only for unambiguous, rule-backed outcomes (e.g. confirmed sanctions match), with **mandatory sampled human QA** and customer-appeal path | Future – needs legal/compliance sign-off |
| **L4** | Autonomous with oversight | Humans manage policy, monitor metrics and handle escalations rather than individual cases | Long-term |

**Gates before moving up a level**

1. **Measured agreement** – run new levels in *shadow mode*: the policy records what it *would* have done next to the human decision. Promote only when agreement on a held-out, labelled synthetic set exceeds an agreed threshold, with zero critical misses.
2. **Calibrated confidence** – confidence scores must be calibrated against outcomes before they gate actions.
3. **Monitoring** – auto-execution rate, override rate (already recorded via `overrodeAi`), retry/failure rates and drift alerts.
4. **Kill switch** – one config change returns all runs to `HUMAN_APPROVAL`.
5. **Policy versioning** – store the policy version on each run so every automated decision can be traced to the exact rules that allowed it.
6. **Sampled QA** – a percentage of auto-executed decisions is re-reviewed by humans.
7. **Adverse actions last** – auto-reject is the final step, because a wrong rejection harms a customer and carries regulatory obligations.

Natural extensions already supported by the design: further agents (e.g. company-registry, source-of-wealth) plug in as new stages with their own contracts; the LLM provider can be swapped per environment; the repository can move to PostgreSQL by changing placeholders.

---

## Data model

Raw SQL in `server/src/db/index.ts` (schema) and `server/src/db/repo.ts` (all queries). Every query uses bound parameters; rows are mapped to shared contract types at the repository boundary.

```mermaid
erDiagram
  cases ||--o{ workflow_runs : "reviewed by"
  workflow_runs ||--o{ agent_steps : "trace"
  workflow_runs ||--o| decisions : "executed action"
  workflow_runs ||--o{ audit_log : "events"

  cases { text id PK
          text customer_name
          text customer_type
          text payload "full case JSON"
          text status
          text created_at }
  workflow_runs { text id PK
          text case_id FK
          text autonomy_mode
          text state
          text recommendation "AI suggestion"
          real confidence
          text routing_reasons
          text termination_reason }
  agent_steps { int id PK
          text run_id FK
          text agent_name
          int attempt
          text status
          text input_json
          text output_json
          text error
          int duration_ms }
  decisions { int id PK
          text run_id FK "UNIQUE"
          text decision
          text decided_by }
  audit_log { int id PK
          text run_id
          text case_id
          text actor
          text event
          text detail }
```

`CHECK` constraints enforce valid enums (status, state, recommendation, decision); triggers make `audit_log` and `agent_steps` append-only.

---

## API

Base URL `http://localhost:4000`. All request bodies are validated against the shared contracts with Zod; invalid input returns **400** with field-level `issues`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness |
| GET | `/api/meta` | Agent definitions (goal / role / input / output), active LLM, autonomy policy, supervisor limits |
| GET | `/api/cases?from=&to=` | List cases with outcome, `decidedBy` and `decisionChannel` (AUTO / HUMAN). Optional created-at range: `from` inclusive, `to` exclusive (ISO date or datetime) |
| GET | `/api/cases/:id` | Case data, status, who decided it, run history |
| POST | `/api/cases` | Create a synthetic case → **201** |
| POST | `/api/cases/:id/runs` | Run the multi-agent review. Body `{ "autonomyMode": "HUMAN_APPROVAL" \| "EXCEPTION_ONLY" }` → **201** with full run detail. **409** if the case is already decided or a review is running |
| GET | `/api/runs/:id` | Run state, recommendation, routing and termination reasons, execution trace, agent outputs, audit log, decision |
| POST | `/api/runs/:id/decision` | Human decision. Body `{ "decision": "APPROVE" \| "REJECT", "reviewer": "...", "comment": "..." }`. **409** if not awaiting a human or already decided |

Example – run a review:

```bash
curl -X POST localhost:4000/api/cases/CASE-003-ID-MISMATCH/runs \
  -H 'content-type: application/json' -d '{"autonomyMode":"EXCEPTION_ONLY"}'
```

The Postman collection in `postman/` walks through every endpoint, including the expected 400 / 409 cases, and captures `runId` automatically.

---

## Seeded demo scenarios

| Case | Demonstrates | Expected result (EXCEPTION_ONLY) |
|---|---|---|
| `CASE-001-CLEAN` | Happy path | **APPROVE**, auto-executed (`APPROVED · Auto`) |
| `CASE-002-MISSING-DOCS` | Missing proof of income, stale proof of address, expired ID | **REFER** → human |
| `CASE-003-ID-MISMATCH` | Name and DOB mismatch between application and ID | **REFER** → human |
| `CASE-004-SANCTIONS` | Hard-stop and early termination (stage 2 skipped) | **REJECT** recommended → human sign-off required |
| `CASE-005-PEP-BUSINESS` | Business customer, PEP, high-risk country, volume vs. income | **REFER** → human |
| `CASE-006-FLAKY-AGENT` | Identity agent crashes once, retry succeeds | **APPROVE**, auto-executed |
| `CASE-007-BROKEN-AGENT` | Risk agent returns invalid output 3×, retries exhausted | **REFER** (incomplete analysis, confidence 0.47) → human |
| `CASE-008-SLOW-AGENT` | Document agent times out once, retry succeeds | **APPROVE**, auto-executed |

Running any case in **HUMAN_APPROVAL** mode always ends in `AWAITING_HUMAN`.

**Suggested 3-minute demo:** CASE-001 (auto-approve) → CASE-003 (refer, then approve as a human and see the override flag) → CASE-004 (early termination; rejection still needs a human) → CASE-007 (failure handling in the trace) → filter the sidebar by *Approved · Auto* vs *Approved · Human*.

---

## Frontend

`client/` – React + Vite, all API calls typed with the shared contracts (`client/src/api.ts`).

- **Sidebar** – cases with outcome badges (`APPROVED · ⚙ Auto`, `REJECTED · 👤 Human` …); filter by **created date** (today / 7 days / 30 days / custom range) and by **outcome** (Approved or Rejected × Auto or Human, awaiting human, not reviewed).
- **Create / upload** – edit a synthetic JSON template or upload a `.json` file; server validation errors are shown per field.
- **Case view** – customer profile, identity document, address, employment / company, supporting documents, risk indicators, and any demo fault injection.
- **Run review** – choose an autonomy mode and run the agents.
- **Run view**
  - outcome: AI recommendation, confidence bar, LLM narrative (with its source), basis of the recommendation, routing reasons, termination reason;
  - 4-stage workflow diagram with per-agent status (OK, retried, failed, skipped);
  - per-agent findings colour-coded by severity;
  - execution trace – every attempt with status, duration, error and expandable input / output JSON;
  - audit log timeline.
- **Human decision panel** – reviewer name and comment, approve / reject; overrides of the AI are flagged.
- Light and dark themes; responsive down to phone width.

---

## Configuration

`server/.env` (git-ignored; copy from `server/.env.example`):

| Variable | Default | Description |
|---|---|---|
| `PORT` | `4000` | API port |
| `LLM_PROVIDER` | auto | `groq`, `claude` or `mock`. Auto: Groq if `GROQ_API_KEY` is set, else Claude if `ANTHROPIC_API_KEY` is set, else mock |
| `GROQ_API_KEY` | – | Groq API key |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Any chat model available to your Groq key |
| `ANTHROPIC_API_KEY` | – | Optional, for the Claude provider |
| `CLAUDE_MODEL` | `claude-opus-5-5` | Claude model |
| `AGENT_TIMEOUT_MS` | `2000` | Per-attempt timeout for specialist agents |
| `LLM_AGENT_TIMEOUT_MS` | `30000` | Per-attempt timeout for the LLM-backed Recommendation agent |
| `DB_PATH` | `onboarding.db` | SQLite file location |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Allowed CORS origin |

---

## Project structure

```
├── shared/
│   └── contracts.ts               # Typed contracts shared by agents, API and UI
├── server/src/
│   ├── index.ts                   # Express bootstrap
│   ├── env.ts                     # Loads server/.env first
│   ├── validation.ts              # Zod schemas for untrusted API input
│   ├── agents/
│   │   ├── agent.ts               # Agent interface, output schemas, helpers
│   │   ├── riskIndicatorAgent.ts
│   │   ├── documentCompletenessAgent.ts
│   │   ├── identityConsistencyAgent.ts
│   │   └── recommendationAgent.ts
│   ├── orchestrator/
│   │   ├── supervisor.ts          # Stages, hand-offs, retries, timeouts, state machine, termination
│   │   ├── autonomyPolicy.ts      # HUMAN_APPROVAL / EXCEPTION_ONLY routing
│   │   └── actionExecutor.ts      # The only code that approves/rejects a case
│   ├── llm/provider.ts            # LLMProvider interface: Groq, Claude, Mock
│   ├── db/
│   │   ├── index.ts               # Connection + schema (raw SQL, triggers)
│   │   ├── repo.ts                # All SQL queries (parameterised)
│   │   └── seed.ts                # Synthetic demo cases
│   └── routes/api.ts              # REST endpoints
├── client/src/
│   ├── api.ts                     # Typed API client
│   ├── App.tsx
│   └── components/                # CaseList, DateFilter, CaseView, CaseDetails, RunView, NewCaseForm, ui
└── postman/                       # Postman collection
```

---

## Design decisions and trade-offs

| Decision | Reason |
|---|---|
| **Custom orchestrator** instead of an agent framework | Full control and transparency over hand-offs, retries, state and termination; nothing hidden in framework internals |
| **Deterministic decisions, LLM narratives** | Banking decisions must be reproducible and auditable; the LLM adds readable explanation without decision risk |
| **Risk agent as a gate** | Sanctions are a hard-stop – no value in running further checks, and stopping early is itself an auditable termination |
| **Typed outcome envelopes** (`SUCCESS / FAILED / SKIPPED`) | Downstream agents reason explicitly about missing inputs instead of crashing or silently assuming success |
| **Runtime schema validation of agent output** | TypeScript types disappear at runtime; LLM-backed or third-party agents can return anything |
| **Adverse actions never auto-executed** | A wrong rejection harms a customer; it is the last capability to automate |
| **Raw SQL with a single repository** | Explicit, reviewable queries; append-only audit enforced in the database itself, not just in code |
| **SQLite** | Zero setup for reviewers; the repository is the only place that would change for PostgreSQL |
| **Synchronous review request** | Simple and fast (< 1 s with Groq). For long-running agents the run could move to a job queue, with the UI polling `GET /api/runs/:id` – the state machine already supports this |

**Known limitations:** no authentication (the reviewer name is free text); single-process lock against concurrent runs of the same case; agent rules are intentionally simple and illustrative. Automated tests: `npm test` runs 17 backend and 17 frontend tests (see README).
