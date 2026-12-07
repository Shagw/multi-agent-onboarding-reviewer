# Setup Instructions

Step-by-step guide to install, configure, run and test the **Multi-Agent Onboarding Case Reviewer**.
For what the system does and how it is designed, see [README.md](README.md) and [docs/DESIGN.md](docs/DESIGN.md).

> All data used by this application is synthetic. Do not enter real customer information.

---

## 1. Prerequisites

| Tool | Version | Check |
|---|---|---|
| Node.js | **22.12 or newer** (tested on 24) | `node -v` |
| npm | 10 or newer (comes with Node) | `npm -v` |
| Git | any recent version | `git --version` |
| Postman | optional – for API testing | – |

No database server is needed: the app uses **SQLite**, stored in a local file that is created automatically.

> `better-sqlite3` ships prebuilt binaries for common platforms. If `npm install` tries to compile it and fails, install build tools (macOS: `xcode-select --install`; Windows: "Desktop development with C++" from Visual Studio Build Tools; Linux: `build-essential` and `python3`).

---

## 2. Get the code

```bash
git clone https://github.com/Shagw/multi-agent-onboarding-reviewer.git
cd multi-agent-onboarding-reviewer
```

---

## 3. Install dependencies

Run **once, from the repository root**. npm workspaces install both `server/` and `client/`:

```bash
npm install
```

---

## 4. Configure the environment (optional)

The app works **without any API key** – it falls back to a deterministic mock LLM. To get LLM-written explanations from Groq:

```bash
cp server/.env.example server/.env
```

Edit `server/.env`:

```env
PORT=4000
LLM_PROVIDER=groq
GROQ_API_KEY=your-groq-key-here
GROQ_MODEL=openai/gpt-oss-120b
```

- Get a key at https://console.groq.com/keys.
- `server/.env` is git-ignored – **never commit real keys**.
- To force the mock LLM, set `LLM_PROVIDER=mock`.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4000` | API port |
| `LLM_PROVIDER` | auto | `groq`, `claude` or `mock`. Auto picks Groq if `GROQ_API_KEY` is set, else Claude if `ANTHROPIC_API_KEY` is set, else mock |
| `GROQ_API_KEY` | – | Groq API key |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Any chat model your key can access |
| `ANTHROPIC_API_KEY` / `CLAUDE_MODEL` | – / `claude-opus-5-5` | Optional Claude provider |
| `AGENT_TIMEOUT_MS` | `2000` | Timeout per attempt for specialist agents |
| `LLM_AGENT_TIMEOUT_MS` | `30000` | Timeout per attempt for the LLM-backed Recommendation agent |
| `DB_PATH` | `onboarding.db` | SQLite file (relative to `server/`) |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Allowed CORS origin |

---

## 5. Run the application

From the repository root:

```bash
npm run dev
```

This starts both processes:

| Service | URL |
|---|---|
| React UI | http://localhost:5173 |
| API | http://localhost:4000 |

On first start the server creates `server/onboarding.db` and seeds **8 synthetic cases**. The console shows:

```
Seeded synthetic onboarding cases.
Onboarding reviewer API on http://localhost:4000 (LLM: groq)
```

`LLM: mock-llm` means no key was found – everything still works, only the narrative text is template-based.

Run the two parts separately if you prefer (two terminals):

```bash
npm run dev -w server     # API, auto-restarts on code changes
npm run dev -w client     # UI, proxies /api → http://localhost:4000
```

---

## 6. Verify it works

1. Open http://localhost:5173 – the sidebar lists 8 cases and the header shows the active LLM.
2. Select **CASE-001-CLEAN**, keep *Human review on exception*, click **Run review** → `APPROVED · ⚙ Auto`.
3. Select **CASE-003-ID-MISMATCH**, run a review → `AWAITING_HUMAN`; enter a reviewer name and approve or reject → `· 👤 Human`.
4. Select **CASE-007-BROKEN-AGENT**, run a review → the execution trace shows three `INVALID_OUTPUT` attempts and the case is referred to a human.
5. Select **CASE-004-SANCTIONS**, run a review → stage 2 is skipped; **Approve** stays disabled until you enter a justification of at least 20 characters.

Quick API check:

```bash
curl http://localhost:4000/health          # {"ok":true}
curl http://localhost:4000/api/meta        # agents, active LLM, autonomy policy
```

---

## 7. Test with Postman

1. Postman → **Import** → select `postman/onboarding-reviewer.postman_collection.json`.
2. The collection variable `baseUrl` is `http://localhost:4000`.
3. Run requests top to bottom: metadata → cases → reviews in both autonomy modes → run detail → human decision → sanctions override control. `runId` / `sanctionsRunId` are captured automatically.
4. Requests named *"expect 400"* / *"expect 409"* demonstrate validation and state guards – those errors are intended.

---

## 8. Run the automated tests

```bash
npm test
```

Runs both suites – your local data and API keys are not touched:

| Suite | Tool | Tests | Run only this suite |
|---|---|---|---|
| Backend | Node test runner via `tsx`, **in-memory** SQLite, mock LLM | 17 | `npm test -w server` |
| Frontend | Vitest + React Testing Library (jsdom), API mocked | 17 | `npm test -w client` (watch mode: `npm run test:watch -w client`) |

Expected output ends with `ℹ pass 17 / ℹ fail 0` (backend) and `Tests 17 passed (17)` (frontend).

Type checking for both projects:

```bash
npm run typecheck
```

---

## 9. Production build (optional)

```bash
npm run build                    # compiles server to server/dist, bundles client to client/dist
npm start -w server              # runs the compiled API (reads server/.env)
npm run preview -w client        # serves the built UI on http://localhost:4173 (proxies /api)
```

---

## 10. Reset the demo data

Cases that have been approved or rejected cannot be reviewed again. To start fresh:

```bash
# stop the server first (Ctrl+C), then:
rm -f server/onboarding.db server/onboarding.db-wal server/onboarding.db-shm
npm run dev                      # re-seeds the 8 synthetic cases
```

---

## 11. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| UI shows *"Cannot reach the API"* | The server is not running on port 4000. Start it with `npm run dev` or `npm run dev -w server`. |
| `EADDRINUSE: address already in use :::4000` (or `:5173`) | Another process uses the port. Stop it (`lsof -i :4000` on macOS/Linux) or set `PORT` in `server/.env` – if you change the API port, also update the proxy in `client/vite.config.ts`. |
| Header shows `LLM: mock-llm` although a key is set | The key must be in `server/.env` (not the repo root). Restart the server after editing `.env`. |
| Narrative shows *"LLM narrative unavailable (401 … Invalid API Key)"* | The Groq key is wrong or revoked. Create a new key and update `server/.env`. |
| Narrative shows *"… model_not_found"* | The model is not available to your key. List models with `curl -H "Authorization: Bearer $GROQ_API_KEY" https://api.groq.com/openai/v1/models` and set `GROQ_MODEL`. |
| `409 Case is already APPROVED/REJECTED` | Expected: decided cases are closed. Use another case or reset the data (section 10). |
| `400 Approving a sanctions hard-stop requires a written justification…` | Expected: enter a justification of at least 20 characters, or reject. |
| `npm install` fails building `better-sqlite3` | Install native build tools (see section 1) and run `npm install` again. |
| Unsupported engine / syntax errors on start | Upgrade Node.js to 22.12+ (`node -v`). |

---

## Repository layout

```
├── client/      React + Vite frontend
├── server/      Express API, agents, supervisor, SQLite (raw SQL), tests
├── shared/      Typed contracts shared by client and server
├── postman/     Postman collection
├── docs/        Detailed design notes
├── README.md    Overview (architecture, agents, limitations, roadmap)
└── SETUP.md     This file
```
