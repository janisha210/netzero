# NETZERO architecture

## Overview

NETZERO runs as one service. A single FastAPI process serves the compiled React site, the REST API and the agent. Data is kept in one SQLite file on a persistent volume.

```mermaid
flowchart TB
    subgraph Browser
      UI[React site]
    end
    subgraph Service[One container, one process]
      WEB[web.py: site, caching, security headers]
      API[api/routes.py]
      ACC[access.py: visitor isolation, AI limits]
      ORC[agents/orchestrator.py]
      TOOLS[agents/tools.py]
      SVC[services: ledger, approvals, simulations, certificates]
      OPT[optimization/engine.py]
      INV[verification/invariants.py]
    end
    UI --> WEB
    UI --> API --> ACC
    API --> SVC
    API --> ORC --> TOOLS --> SVC
    ORC <-->|HTTPS| LLM[Groq or Gemini]
    SVC --> OPT --> INV
    SVC --> DB[(SQLite)]
```

## Financial algorithm

1. **Eligibility.** An invoice takes part only if it is verified, undisputed, outstanding, in the settlement currency, and between active businesses.
2. **Graph.** Each business becomes two nodes joined by an edge whose capacity is that business's settlement limit. Each invoice passes through its own relay node, so parallel invoices between the same pair stay separate.
3. **Optimisation.** `networkx.network_simplex` maximises the total offset. Capacities and costs are integers in paise, so the optimum is exact.
4. **Explanation.** The result is split into simple payment cycles for display. This does not affect the calculation.
5. **Verification.** Eight checks run on every result: integer offsets, capacity, ineligible invoices untouched, flow conservation, net positions, business limits, gross accounting, and an exact cycle split.

The full model is in [MATHEMATICAL_FORMULATION.md](MATHEMATICAL_FORMULATION.md).

## AI provider orchestration

`agents/llm_provider.py` defines one interface with three implementations: Groq, Gemini and offline rules. `LLM_PROVIDER` selects one. A failed provider is reported as failed and never replaced by another.

A run is a bounded loop. The model receives the objective and tool definitions, requests a tool, receives its result, and continues until it can answer. The number of model requests and tool calls per run is capped. The connection status shows what was last observed. The health check never contacts a model.

## Tool calling

Tools are Python functions with declared arguments. Business names and amounts are matched against the ledger, and anything missing or ambiguous becomes a question to the user. Tool results are the only source of amounts.

| Purpose | Tools |
|---|---|
| Inspect | `read_invoice`, `validate_invoice`, `build_network`, `find_cycles`, `process_rejection` |
| Calculate | `simulate_settlement`, `optimize_settlement`, `replan_settlement`, `verify_balances`, `explain_settlement_change` |
| Hand over to people | `request_approval`, `ask_clarification` |

`execute_settlement` and `generate_certificate` exist for the offline workflow but are withheld from live models. In every mode, execution fails unless each affected business has already approved that exact version. There is no approval tool.

## Simulations and proposals

A constrained simulation is stored with its validated constraints and a fingerprint of the ledger. Creating a proposal sends only the simulation's ID. The server loads the stored constraints, refuses if the ledger has changed, solves again, and saves a proposal version. The constraints belong to that proposal and never alter business settings. They stay in force through replanning and execution.

## Approval handling

- Every affected business must approve the same proposal version.
- A rejection, withdrawal, limit or excluded invoice becomes a recorded constraint. The current version is invalidated and a new one calculated.
- Approvals do not carry over to a new version.
- Each proposal stores a SHA-256 fingerprint of balances and constraints. A changed ledger makes it stale.

## Database transactions

Execution runs in one transaction: check approvals, freshness and constraints, reduce balances, write journal entries, compare net positions, and commit. Any failure rolls everything back. An idempotency key and database uniqueness rules mean simultaneous requests still produce one settlement.

SQLite uses foreign keys and a five-second busy timeout. In public demo mode it also uses write-ahead logging, so reads continue during a write. Start-up creates missing tables and never deletes data.

## Public demo isolation

With `PUBLIC_DEMO=true`:

- The browser creates a random 256-bit token and sends it with each request. The server stores only its SHA-256 hash.
- Each visitor gets a separate synthetic workspace and simulator copy.
- Every data route and certificate checks ownership. Missing and foreign workspaces give the same 404, so identifiers cannot be probed.
- A visitor can hold at most 25 workspaces.

This separates demo visitors. It is not user authentication.

## Website serving

`web.py` reads only `index.html` and the compiled `assets` folder. The eight pages open directly and survive a refresh. Unknown pages return the site with status 404, and unknown API routes return JSON errors. Hashed assets are cached for a year, `index.html` is always rechecked, and API responses are never stored. The 3D engine is a separate file loaded only by the landing page, and it stops drawing when off screen.

## Security safeguards

| Risk | Safeguard |
|---|---|
| Leaked keys | Server-side environment only. Excluded from Git and the image. Redacted from error text |
| Instructions hidden in documents | Files are treated as data, suspicious text is flagged, and a person confirms every field |
| AI exceeding its role | No approval tool, and execution is withheld from live models |
| Quota abuse | Limits per minute and day for each visitor, plus a shared daily limit |
| Oversized uploads | 5 MB limit. Files are read in memory in a worker thread |
| File exposure | Only compiled site files are served |
| Container compromise | The server runs as an unprivileged user |

## Known limits

One process and one SQLite file are deliberate choices for a small demo. A production system would need verified identities, a client-server database and regulatory review.
