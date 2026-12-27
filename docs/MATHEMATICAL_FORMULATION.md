# NETZERO — Mathematical Formulation

## Exact Integer Minor-Unit Representation

All ledger balances, invoice amounts, settlement limits, and offset flows are represented as exact signed Python integers in **minor units (paise)**:

```
1 INR = 100 paise
```

Floating-point numbers are strictly forbidden across the optimization engine, SQLite ledger columns, and invariant verifier.

## Optimization Problem: Maximum-Cost Circulation

Given a target currency $C$:
- Let $B$ be the set of active, non-withdrawn businesses with currency $C$.
- Let $E$ be the set of eligible invoices $e = (u \to v)$ where:
  - `outstanding_amount > 0`
  - `currency == C`
  - `verification_status == "verified"`
  - `eligibility_status == "eligible"`
  - `dispute_status in ("none", "resolved")`
  - Neither $u$ nor $v$ is withdrawn/inactive
  - $e$ is not explicitly excluded by a participant rejection constraint
- Effective capacity: $c_e = \min(\text{outstanding\_amount}_e, \text{invoice\_cap}_e) \in \mathbb{Z}_{>0}$.
- Participant settlement limit (if specified): $L_b \in \mathbb{Z}_{\ge 0}$.

### Decision Variables
Integer offset flow $f_e \in \mathbb{Z}$ for each eligible invoice $e \in E$.

### Objective
$$\max \sum_{e \in E} f_e \iff \min \sum_{e \in E} (-1) \cdot f_e$$

### Constraints
1. **Capacity bounds**: $0 \le f_e \le c_e$ for all $e \in E$.
2. **Flow conservation (net position preservation)**:
   $$\sum_{e \in \delta^+(b)} f_e = \sum_{e \in \delta^-(b)} f_e \quad \forall b \in B$$
   Because outgoing offsets equal incoming offsets for every business $b$, its net position $(\text{receivable} - \text{payable})$ is strictly invariant before and after settlement.
3. **Participant-level gross offset caps**:
   $$\sum_{e \in \delta^+(b)} f_e \le L_b \quad \forall b \in B \text{ with limit } L_b$$

## Exact Graph Construction (Node Splitting + Invoice Relays)

NetworkX's `network_simplex` operates on simple directed graphs (`nx.DiGraph`). To handle both **participant-level caps** and **parallel invoices** between the same ordered pair $(u, v)$ exactly:

1. **Node Splitting (per business $b$)**:
   Create zero-demand nodes `in::b` and `out::b` connected by a single edge:
   - `in::b → out::b` with `capacity = L_b` (or natural incident bound) and `weight = 0`.
2. **Invoice Relay Subdivision (per eligible invoice $e = u \to v$)**:
   Create zero-demand relay node `inv::e` with two edges:
   - `out::u → inv::e` with `capacity = c_e` and `weight = -1`.
   - `inv::e → in::v` with `capacity = c_e` and `weight = 0`.

This formulation is mathematically equivalent to the constrained circulation problem over the `MultiDiGraph`, always feasible (zero flow is feasible), bounded (all capacities finite), and yields exact optimal integer flows.

## Cycle Decomposition (Visual Explanation Only)

After `network_simplex` returns the globally optimal circulation $f^*$, we decompose the positive flow into simple directed cycles so the UI can explain which loops produce the offset. Every unit of flow across all decomposed cycles sums identically to $f^*_e$ for each invoice $e$.

## Verified Mandatory Benchmark (Scenario A)

Invoices (INR):
- `A → B`: 80,000
- `B → C`: 60,000
- `C → A`: 50,000
- `C → D`: 10,000
- `D → A`: 10,000

| State | Original Gross | Optimal Offset | Remaining Gross | Reduction |
|---|---:|---:|---:|---:|
| All active | ₹2,10,000 | ₹1,90,000 | ₹20,000 | `90.47619%` |
| D withdrawn | ₹2,10,000 | ₹1,50,000 | ₹60,000 | `71.42857%` |

Remaining invoice when all active: `A → B: ₹20,000`.
Remaining invoices when D withdraws: `A → B: ₹30,000`, `B → C: ₹10,000`, `C → D: ₹10,000` (withdrawn), `D → A: ₹10,000` (withdrawn).
