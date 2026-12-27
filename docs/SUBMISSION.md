# Submission text

## Project title
NETZERO

## Tagline
Settle more. Transfer less.

## 50-word description
NETZERO finds circular debts between businesses and cancels as much as possible without changing anyone's net position. An AI agent turns plain-language conditions into tool calls, an exact optimiser calculates every amount, and each affected business approves before a verified sandbox settlement. It uses synthetic data; no real money moves.

## 100-word description
Businesses often owe each other in circles, so each one waits for cash before paying the next. NETZERO models unpaid invoices as a network and finds the largest amount that can be offset while keeping every business's net position unchanged. An AI agent understands requests such as "exclude this company" or "limit that one to ₹40,000", selects the right tools and explains the outcome. NetworkX performs all calculations in whole paise. Every affected business must approve, a rejection triggers a new plan, and execution is verified and recorded with a certificate. The sandbox uses synthetic data; no real money moves.

## Problem statement
Supply-chain businesses build up circular debts: A owes B, B owes C, and C owes A. Paying each invoice separately needs far more cash than the real net debts. Small businesses suffer most, because delayed payments lock up their working capital.

## Proposed solution
NETZERO reads invoices, maps them as a network, and calculates the largest safe offset. In the sample network of four companies, ₹2,10,000 of debts falls to ₹20,000, a 90.48% reduction. Businesses can add conditions in plain language, approve or reject a plan, and receive a verified record of the simulated settlement.

## Innovation
Multilateral netting already exists. NETZERO makes it approachable by combining:
- an agent that turns plain-language conditions into validated calculations
- exact optimisation, so the AI never produces a financial figure itself
- automatic replanning when a business refuses
- constraints that stay attached to a proposal until it is settled

## AI agent functionality
The agent uses `openai/gpt-oss-120b` through Groq with multi-step tool calling. It inspects invoices, finds payment cycles, tests constraints, prepares proposals, verifies balances and asks when a request is unclear. Every tool call is recorded and visible. The agent cannot approve or execute a settlement.

## Practical feasibility
The full workflow works today in a sandbox: invoice reading, optimisation, approvals, settlement, certificates and audit log. It runs as one container, and 126 automated tests cover it. Real use would also need verified identities, accounting connections and legal review.

## Social and economic impact
Netting could help small businesses clear debts with less cash, reduce chains of late payment, and lower the number of transfers. These are expected benefits. No real-world savings are claimed, because the project uses synthetic data.

## Technology stack
React, TypeScript, Vite, Tailwind CSS, Framer Motion, React Flow, Three.js, Python, FastAPI, SQLAlchemy, SQLite, NetworkX, Groq, Google Gemini, Docker and Railway.

## Future scope
- Verified accounts and digital signatures
- GST e-invoice and accounting software connections
- Multi-currency netting
- PostgreSQL for larger networks
- A supervised pilot with a business cluster

## Links
- GitHub: https://github.com/janisha210/netzero
- Live demo: <https://netzero-production-17321971.up.railway.app>
- Demo video: to be added after recording
