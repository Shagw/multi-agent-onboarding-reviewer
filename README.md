# Multi-Agent Onboarding Case Reviewer

A full-stack TypeScript app in which specialised AI agents work together to review a **synthetic** banking onboarding case and produce a consolidated recommendation (Approve / Reject / Refer for manual review).

- **Frontend:** React + TypeScript (Vite)
- **Backend:** Node.js + TypeScript (Express)
- **Database:** SQLite with raw, parameterised SQL
- **Orchestration:** custom TypeScript supervisor

> All data in this project is synthetic. No real customer or banking information is used.

## Running

```bash
npm install          # from the repo root (npm workspaces: server + client)
npm run dev          # API on :4000 and UI on http://localhost:5173
```

### Frontend (React + Vite)

`npm run dev -w client` → http://localhost:5173 (proxies `/api` to the server on :4000).

- **Case list**: seeded and user-created synthetic cases; filter by created date (today / 7 / 30 days / custom range) and by outcome (Approved or Rejected × Auto or Human, awaiting human, not reviewed).
- **Case view**: customer profile, identity, address, employment/company, supporting documents, risk indicators.
- **Create / upload**: edit a synthetic JSON template or upload a `.json` file; server-side contract errors are shown per field.
- **Run review**: choose autonomy mode (*Human approval required* or *Human review on exception*).
- **Run view**: AI recommendation + confidence, LLM-written narrative, basis (rationale), routing reasons, termination reason;
  4-stage workflow diagram; per-agent findings; execution trace (every attempt with status, duration, error, input/output JSON); audit log.
- **Human decision**: approve / reject with reviewer name and comment – the only way a referred case changes outcome; overrides of the AI are flagged.

## Running the backend only

```bash
npm install                 # from the repo root (npm workspaces)
npm run dev -w server       # API on http://localhost:4000, seeds synthetic cases on first start
```

- LLM: uses a deterministic **mock LLM** by default. Set `ANTHROPIC_API_KEY` (or `LLM_PROVIDER=claude`) to have Claude write the recommendation narrative. The LLM only *explains*; the decision comes from typed, deterministic policy.
- Reset data: stop the server and delete `server/onboarding.db*`.

## API (import `postman/onboarding-reviewer.postman_collection.json`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/meta` | Agent definitions (goal/role/input/output), LLM provider, autonomy policy |
| GET | `/api/cases?from=&to=` | List cases with outcome + `decisionChannel` (AUTO/HUMAN); optional created-at range (`from` inclusive, `to` exclusive, ISO date/datetime) |
| GET | `/api/cases/:id` | Case data + run history |
| POST | `/api/cases` | Create a synthetic case (validated against the contract) |
| POST | `/api/cases/:id/runs` | Run the multi-agent review `{ "autonomyMode": "HUMAN_APPROVAL" \| "EXCEPTION_ONLY" }` |
| GET | `/api/runs/:id` | Run state, recommendation, execution trace, agent outputs, audit log, decision |
| POST | `/api/runs/:id/decision` | Human decision `{ "decision": "APPROVE" \| "REJECT", "reviewer": "...", "comment": "..." }` |

## Seeded scenarios

| Case | Demonstrates | Expected (EXCEPTION_ONLY) |
|---|---|---|
| CASE-001-CLEAN | Happy path | Auto-approved by autonomy policy |
| CASE-002-MISSING-DOCS | Missing income proof, stale address proof, expired ID | REFER → human |
| CASE-003-ID-MISMATCH | Name + DOB mismatch | REFER → human |
| CASE-004-SANCTIONS | Hard-stop, early termination (stage 2 skipped) | REJECT recommended → human sign-off |
| CASE-005-PEP-BUSINESS | PEP, high-risk country, volume vs income | REFER → human |
| CASE-006-FLAKY-AGENT | Agent throws once, retry succeeds | Auto-approved |
| CASE-007-BROKEN-AGENT | Agent returns invalid output 3×, retries exhausted | REFER (incomplete analysis) → human |
| CASE-008-SLOW-AGENT | Agent times out once, retry succeeds | Auto-approved |

## Workflow

```
Stage 1  RISK_INDICATOR (gatekeeper) ── sanctions hard-stop? ──► skip stage 2 (early termination)
Stage 2  DOCUMENT_COMPLETENESS  ∥  IDENTITY_CONSISTENCY
Stage 3  RECOMMENDATION  (consumes typed AgentOutcome envelopes: SUCCESS | FAILED | SKIPPED)
Stage 4  Autonomy policy ──► AUTO_EXECUTE (action executor)  or  AWAITING_HUMAN
```

Run states: `PENDING → RUNNING → AWAITING_HUMAN → COMPLETED` (or `FAILED`), enforced by a transition table.
Each agent attempt has a timeout, up to 3 attempts with exponential backoff, and runtime output validation (Zod) before hand-off; there is also a global attempt budget per run.
Every attempt is written to the append-only `agent_steps` table, and every state change, retry, routing decision and action to the append-only `audit_log` (both enforced by SQLite triggers).
