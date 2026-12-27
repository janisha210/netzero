# NETZERO

**Settle more. Transfer less.**

An autonomous AI-powered multilateral invoice netting and liquidity optimisation platform.

![NETZERO landing page with the 3D payment network](docs/screenshots/01-landing.jpg)

**Live demo:** <https://netzero-production-17321971.up.railway.app> (sandbox with synthetic data; the first visit after a pause can take longer)

> **Sandbox only.** NETZERO uses synthetic data and settles entries in a simulated ledger. It moves no real money, connects to no bank, and is not a licensed clearing or payment system.

## Contents

[Overview](#project-overview) · [Problem](#problem-statement) · [Solution](#proposed-solution) · [AI agent](#ai-agent-functionality) · [Architecture](#architecture) · [Mathematics](#mathematical-optimisation) · [Demo scenario](#demonstration-scenario) · [Run it locally](#local-installation) · [Security](#security-and-privacy) · [Limitations](#limitations)

## Project overview

NETZERO looks at the unpaid invoices between a group of businesses, finds the payments that travel in circles, and works out the largest amount that can be cancelled without changing what any business is owed overall. An AI agent plans the work from plain-language instructions, exact mathematics calculates every amount, and people approve the result before anything is settled.

## Problem statement

Businesses in a supply chain often owe each other in circles: A owes B, B owes C, and C owes A. Each one waits for incoming money before paying the next. If every invoice is paid separately, the group needs far more cash than its real net debts require. Small businesses feel this most, because delayed payments tie up the working capital they need for wages, stock and suppliers.

## Proposed solution

1. Read invoices from CSV, PDF, image or text files, and have a person confirm them.
2. Build a graph in which businesses are points and invoices are arrows.
3. Calculate the largest set of offsets that keeps every business's net position the same.
4. Apply real-world limits such as disputed invoices, withdrawals and spending caps.
5. Collect approval from every affected business, and replan if one refuses.
6. Settle the approved offsets in the sandbox ledger, verify them, and issue a certificate.

## Why NETZERO

Multilateral netting is an established financial technique, and NETZERO does not claim to have invented it. What this project adds is an agent that makes the technique usable by people who are not treasury specialists:

- **Plain-language constraints.** "Exclude Deccan Precision and limit Aarav Textiles to ₹40,000" becomes a precise, validated calculation.
- **Replanning.** A refusal produces a new optimal proposal instead of ending the process.
- **Provable results.** Every plan passes eight financial checks before it is shown.
- **Human control.** The agent can prepare a settlement but cannot approve or execute one.

**This is not a chatbot.** A chatbot replies with text. The NETZERO agent selects and runs backend tools over several steps, reads their results, and leaves behind a recorded trace and a proposal people can act on. It does no arithmetic of its own.

## Target users

- Micro, small and medium enterprises (MSMEs) that trade with each other
- Industry clusters, cooperatives and business associations
- Supply-chain finance and treasury teams
- Accountants and platforms serving many related businesses

## Social and economic impact

If applied to real ledgers, netting could reduce the cash a group needs to clear its debts, shorten chains of delayed payment, and lower the number of transfers. These are intended benefits. NETZERO has been tested only on synthetic data, so no real savings or recovered money are claimed.

## Key features

| Feature | What it does |
|---|---|
| Interactive network | Shows who owes whom, before and after settlement, for 4, 15 or 50 businesses |
| AI settlement agent | Runs tools step by step and shows the input, output and time of each |
| Constrained simulation | Compares the best result with and without your constraints |
| Simulation to proposal | Turns a reviewed simulation into a proposal, recalculated on the server |
| Invoice reading | Extracts details from CSV, PDF, image and text files for a person to confirm |
| Approvals and replanning | Each business approves, limits, rejects or withdraws. New versions need new approvals |
| Verified settlement | Executes once, in one database transaction, or not at all |
| Certificates | PDF and JSON records of every completed settlement |
| Simulator | Tests withdrawals, disputes and limits on a separate copy of the data |
| Audit log | Searchable history, exportable as CSV or JSON |

## AI agent functionality

The primary model is `openai/gpt-oss-120b` through **Groq**. **Google Gemini** is also supported, and an **offline mode** runs fixed rules with no AI. If the chosen provider fails, the run is reported as failed. NETZERO never switches provider silently.

```mermaid
flowchart TD
    U[Person writes an objective] --> M[Language model picks a tool]
    M --> V{Arguments valid?}
    V -- No --> E[Error returned to the model] --> M
    V -- Yes --> T[Python tool runs]
    T --> S[NetworkX solver and checks]
    S --> R[Result returned to the model]
    R --> D{More tools needed?}
    D -- Yes --> M
    D -- No --> O[Summary and recorded trace]
    O --> P[Person creates or reviews a proposal]
    P --> A{Every affected business approves?}
    A -- Rejected --> N[Replan with the new constraint] --> P
    A -- Approved --> X[Person confirms execution]
    X --> C[Verified settlement and certificate]
```

The model interprets language and selects tools. Python calculates every amount. The approve and execute actions are never offered to the model.

![Agent run with its tool trace](docs/screenshots/04-agent-run.jpg)

## Architecture

```mermaid
flowchart LR
    B[Browser<br/>React, React Flow, Three.js] -->|HTTPS, same address| F[FastAPI]
    F -->|serves| W[Compiled website]
    F --> G[Agent orchestrator]
    G -->|tool calls| L[Groq or Gemini]
    G --> K[Validated tools]
    F --> K
    K --> N[NetworkX solver<br/>integer paise]
    N --> I[Eight financial checks]
    K --> Q[(SQLite<br/>persistent volume)]
```

One FastAPI process serves the website and the API. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full design.

## Technology stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite 6, Tailwind CSS 4, Framer Motion, React Flow, Three.js |
| Backend | Python, FastAPI, SQLAlchemy, SQLite |
| Optimisation | NetworkX network simplex |
| Documents | PyMuPDF, Tesseract OCR, Pandas, ReportLab |
| AI | Groq, Google Gemini, offline rules |
| Delivery | Docker, Railway, GitHub Actions |

## Mathematical optimisation

**Goal:** maximise the total of all invoice offsets.

$$\max \sum_{e} f_e$$

**Subject to:**

- $0 \le f_e \le$ the outstanding amount of invoice $e$.
- For every business, total incoming offsets equal total outgoing offsets.
- Disputed, unverified and excluded invoices are not used, and business limits are respected.

**In simple terms:** think of each invoice as a pipe that can carry up to its outstanding amount. NETZERO pushes as much flow as possible around closed loops. Whatever flows into a business also flows out of it, so nobody ends up richer or poorer. This is called a *maximum-cost circulation*, and the network simplex method finds the best possible answer rather than an estimate.

Amounts are whole numbers of paise, so there are no rounding errors. Details are in [docs/MATHEMATICAL_FORMULATION.md](docs/MATHEMATICAL_FORMULATION.md).

## Demonstration scenario

Four fictional companies owe each other ₹2,10,000: A→B ₹80,000, B→C ₹60,000, C→A ₹50,000, C→D ₹10,000 and D→A ₹10,000.

| Scenario | Gross obligations | Offset | Remaining | Reduction |
|---|---:|---:|---:|---:|
| No constraints | ₹2,10,000 | ₹1,90,000 | ₹20,000 | 90.48% |
| Exclude Deccan Precision | ₹2,10,000 | ₹1,50,000 | ₹60,000 | 71.43% |
| Exclude Deccan Precision and limit Aarav Textiles to ₹40,000 | ₹2,10,000 | ₹1,20,000 | ₹90,000 | 57.14% |

The automated tests check these figures.

| Before settlement | After settlement |
|---|---|
| ![Network before settlement](docs/screenshots/02-network-before.jpg) | ![Network after settlement](docs/screenshots/03-network-after.jpg) |

![Effect of the constraints compared with the unconstrained result](docs/screenshots/05-constrained-comparison.jpg)

## Settlement workflow

1. **Propose.** The agent or a person creates a numbered proposal.
2. **Approve.** Every affected business must approve that exact version. If one rejects it, a new version is calculated and earlier approvals stop counting.
3. **Execute.** A person confirms. The server checks again that balances, constraints and approvals are current.
4. **Verify.** Net positions are compared before and after. Any mismatch cancels the whole transaction.
5. **Record.** A certificate and audit entries are created. A proposal cannot be settled twice.

| Approvals | Replanned after a rejection |
|---|---|
| ![Participant approvals](docs/screenshots/07-approvals.jpg) | ![New proposal after a rejection](docs/screenshots/11-replanned.jpg) |

| Completed settlement | Audit log |
|---|---|
| ![Completed settlement](docs/screenshots/08-settlement.jpg) | ![Audit log](docs/screenshots/09-audit.jpg) |

| Invoice review | Simulator |
|---|---|
| ![Invoice review](docs/screenshots/06-invoice-review.jpg) | ![Simulator](docs/screenshots/10-simulator.jpg) |

## Project structure

```text
backend/
  app/
    agents/         AI providers, tools and orchestration
    api/            REST endpoints
    optimization/   NetworkX solver
    verification/   Financial checks
    services/       Ledger, approvals, invoices, certificates, visitor access
    web.py          Serves the compiled website
  sample_data/      Synthetic invoices
  tests/            Automated tests
frontend/src/       React pages, components and the 3D landing scene
docs/               Architecture, mathematics, demo script, submission text
.railway/           Railway project definition
Dockerfile          Builds the website and API into one image
```

## Local installation

You need Python 3.11 or later (tested on 3.14) and Node.js 20 or later. Tesseract OCR is optional and only used for image invoices.

```powershell
# Terminal 1: API on port 8000
cd backend
python -m pip install -r requirements.txt -c constraints.txt
Copy-Item .env.example .env
python -m uvicorn app.main:app --reload --port 8000
```

```powershell
# Terminal 2: website on port 5173
cd frontend
npm ci
npm run dev
```

Open <http://localhost:5173>. Without an API key the app uses offline mode. To use AI, set `LLM_PROVIDER=groq` and `GROQ_API_KEY` in `backend/.env`.

To run it as one service, as in production, use `npm run build` in `frontend`, then `python -m app` in `backend`, and open <http://localhost:8000>.

## Environment configuration

Copy [`backend/.env.example`](backend/.env.example) and fill in what you need. Never commit `.env`.

| Variable | Default | Purpose |
|---|---|---|
| `LLM_PROVIDER` | `auto` | `groq`, `gemini`, `offline` or `auto` |
| `GROQ_API_KEY`, `GEMINI_API_KEY` | empty | Provider keys, read only by the server |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Groq model |
| `DATABASE_URL` | `backend/data/netzero.db` | SQLite location |
| `PUBLIC_DEMO` | `false` | `true` gives each visitor private workspaces |
| `HOST`, `PORT` | `127.0.0.1`, `8000` | Address used by `python -m app` |
| `CORS_ORIGINS` | local addresses | Other websites allowed to call the API |
| `AI_RUNS_PER_MINUTE`, `AI_RUNS_PER_DAY` | `5`, `30` | Live AI runs per visitor |
| `AI_REQUESTS_PER_DAY` | `95` | Live model requests shared by all visitors |

Deployment steps are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Testing

```powershell
cd backend
python -m pytest -v
```

```powershell
cd frontend
npm run build
```

The suite has 126 tests covering the solver, ledger, approvals, agent tools, document reading, visitor isolation and website serving. AI responses are simulated, so tests use no API quota. GitHub Actions also builds the Docker image and tests it with a persistent volume.

## Security and privacy

- API keys stay on the server and never reach the browser or this repository.
- In public demo mode each browser holds a random token, and the server stores only its hash. Visitors cannot open each other's data.
- Uploaded files are read in memory and not kept. Text in a document cannot give the agent instructions, and extracted details need human confirmation.
- Live AI use is limited per visitor and per day.
- Only the compiled website can be downloaded. No other server file is reachable.
- Please upload synthetic documents only.

## Limitations

- Settlements are simulated and have no legal effect.
- In the sandbox one visitor can act for every business. A real system would need verified identities.
- A visitor token separates demo users but is not a login. Clearing browser data loses the workspace.
- SQLite suits a small demo on one server, not large-scale use.
- Free AI quota is limited. Offline mode remains available when it runs out.
- Netting works within one currency at a time.

## Future scope

- Verified business accounts and digital signatures
- GST e-invoice and accounting software connections
- PostgreSQL and multi-server operation
- Multi-currency netting
- Legal and regulatory review with a pilot business cluster

## Hackathon demonstration

Built for the AI Agent Hackathon 2026. Follow the three-minute walkthrough in [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md). Submission text is in [docs/SUBMISSION.md](docs/SUBMISSION.md).

## Author

**Janisha Sonigara**
B.Tech Computer Science — Artificial Intelligence and Machine Learning
ATLAS SkillTech University, Mumbai
GitHub: <https://github.com/janisha210>
