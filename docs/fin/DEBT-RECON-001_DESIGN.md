# DEBT-REPORT-RECON-001 — Imported subscription payments

**Design under review.** This document compares two ways of reading imported overpayments. It authorizes no change to a member record, stored payment, status override, accounting code or schema. The current report already handles live-only collections. The tests in #273 cover that behavior.

## 1. Sources and priority

| Source | Treatment |
|---|---|
| Ordinary live subscription receipts | Allocate by annual due, oldest year first, followed by any outstanding historical debt. |
| Explicit settlement lines | Honor their recorded destinations. Exclude the corresponding receipt from automatic allocation. Respect cancellation, void and refund state. |
| Directed historical collections (ق4) | Reduce the member's historical debt first. Only a surplus after that debt is cleared can enter the ordinary allocation pool. |
| Opening historical payments | Deduct from the historical balance. Preserve any overpayment as credit available to the allocation engine. |
| Imported annual payments | Apply the amount up to the source year's due. The treatment of the excess is the decision under review. |

## 2. Accounting constraints

Compute in integer agorot or with the existing two-decimal rounding at every financial boundary. For the credit-only proposal, use the following contract.

1. For each year, subtract its own imported payment up to the amount due. Keep excess imported payment in a separate credit total.
2. For the member, compute `historyNet = historical_balance_ils − historical_payments_ils − activeQ4`. Count each eligible collection once. Ignore cancelled receipts.
3. Use `max(historyNet, 0)` as historical debt before explicit attribution. Add `max(−historyNet, 0)` exactly once to the ordinary pool. Reserve amounts covered by active explicit lines before distributing any automatic payments.
4. Add eligible unassigned live subscription money, directed donation settlements and debt write-offs. Subtract credit write-offs and eligible refunds. Preserve the existing handling of refunds tied to explicit lines.
5. Apply ordinary money to remaining annual dues in ascending order and then to the remaining historical debt. Carry the unused amount forward together with any separate imported credit.
6. Check `sum(annualRemaining) + historicalRemaining − creditRemaining = FIN.memberStatement().finalBalance` for each member. Check the same totals in the statement, dashboard, annual debt report and dues workspace. A status override only changes the displayed status.

## 3. Migration compatibility and the partial record

Keep every original `paid_amount_ils` value. The statement already subtracts the full stored payment and does not independently subtract `members.credit_balance_ils`. Reducing a payment from 730 to 200 and moving 530 to that field would increase the statement balance by 530. This design excludes that operation.

The provenance audit records eleven unpaid statuses and one partial status for 2026. A rule that carries all imported excess as credit cannot explain all twelve. For the partial example, the 2025 payment is 435, each year's due is 200, and historical debt is 200. The credit-only proposal leaves a credit of 235 and derives zero paid in 2026. The authoritative status remains partial. Report the difference for review. Do not convert a status into an invented monetary amount.

The distinct proposal in #313 applies the 235 excess first to historical debt of 200, then to 2026 for 35. It leaves 165 due in 2026 and no residual credit. Both approaches preserve the net balance of 165. Their annual and historical breakdowns differ. The synthetic partial case in `tests/migration-seed-boundary.test.cjs` on #313 checks this distinction.

## 4. Regression Matrix (expected `byYear` under the design)

Dues assumed 200/year; “live” = certified food `subscription_payment` receipt; “seed” = `paid_amount_ils`.

| # | Case | Data | 2025 | 2026 | Historical | Notes |
|---|---|---|---|---|---|---|
| 1 | New member, no payment | due 200/200 | unpaid | unpaid | — | baseline |
| 2 | New member, live 400 | live 400 | **paid** | **paid** | — | owner rule: 400 → both years |
| 3 | New member, live 200 | live 200 | **paid** | unpaid | — | oldest-first |
| 4 | Old member + historical, live 400 | hist 300, live 400 | **paid** | **paid** | **300 (unchanged)** | historical never consumes annual |
| 5 | Old member + historical, live 200 | hist 300, live 200 | paid | unpaid | 300 | oldest annual first |
| 6 | Old member + historical, live 500 | hist 300, live 500 | paid | paid | 200 | live overflow *may* pay historical (①, last) |
| 7 | **Migration seed = due** | seed 200 (2025) | paid | unpaid | — | exact seed, no excess |
| 8 | **Migration overpayment** (credit-only example) | seed 730 (2025), 2026 seed 0 | **paid** | **unpaid** | unchanged | excess 530 → **credit** under this proposal |
| 9 | Migration partial | seed 120 (2025) | partial (rem 80) | unpaid | — | seed caps own year |
| 10 | Migration seed both years | seed 200/200 | paid | paid | — | each year seeded |
| 11 | Seed 2025 + live 2026 | seed 200 (2025), live 200 | paid | **paid** | — | live settles 2026 |
| 12 | Migration overpay + later live | seed 730 (2025), live 200 | paid | **paid** (via live) | unchanged | live pays 2026; seed excess still credit |
| 13 | Multi-year live (spanning) | live 300, dues 2025+2026 | paid | partial (100) | — | 200→2025, 100→2026 |
| 14 | Live overpay beyond all dues | live 900, dues 400, hist 300 | paid | paid | paid; 200 credit | remaining surplus stays in credit |
| 15 | Directed collection below historical debt | history 300, ق4 100 | unpaid | unpaid | 200 remaining | no annual allocation |
| 16 | Directed collection above historical debt | history 300, ق4 350 | partial (50) | unpaid | cleared | only 50 enters the ordinary pool |
| 17 | Opening historical credit | history 300, prior payments 550 | paid | partial (50) | cleared | carry 250 exactly once |
| 18 | Partial migration example under credit-only rule | seed 435, history 200 | paid | derived unpaid, authoritative partial | 200 remaining | credit 235, net 165, review required |

## 5. Decision before implementation

Compare the credit-only design with the historical-first proposal in #313 using the same annual dues, explicit settlements, over-collections and partial cases. Preserve the status authority and reconcile every amount before adopting a rule. A matching aggregate alone cannot establish correct per-year attribution. No data normalization or production action is part of this review.
