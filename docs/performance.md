# Performance Ledger

Measured latency, payload, and runtime improvements across Atlas PRs. Entries are
added when changes are benchmarked against live infrastructure so regressions are
caught immediately and wins stay verifiable over time.

## Summary

| Workflow / Metric | Baseline | Current | Improvement |
| --- | --- | --- | --- |
| Focus & Life save latency | `~5–15s` | **`~20–50ms`** | Direct pooled Postgres tx (no cold job or polling) |
| `/finance` SSR HTML load (opening Finance from Home) | `1,228–2,070 ms` (`627,425 B`) | **`498–505 ms` (`297,338 B`)** | **2.5–4.1× faster**, **53% smaller** (matches `/focus` `475 ms` & `/life` `502 ms`) |
| `/finance/data` warm read & initial payload | `1,588 ms` (`1,804,083 B`) | **`221,332 B`** (`339 ms` warm read) | **88% smaller**, **4.7× faster** warm read |
| `Sync now` runtime (7 Plaid banks, 2,943 txns) | `33.0s` (`52.0s` in Neon v1) | **`4.5s`** (`4.49s` measured) | **7.3× faster** than baseline |
| Finance mutations (`classify`, activity, Cash Plan, balances) | `~20–30s` cold job (`~1–2s` + 1–8s polling on warm worker) | **`~300–500ms`** | Single HTTP round-trip, zero polling |
| Bank transaction freshness | Manual `Sync now` / hourly cron | **Event-driven push** (`/finance/webhook`) | ES256-verified Plaid webhooks across all connected banks |

---

## Per-Milestone Breakdown

### Milestone 1: Focus & Life on Neon Postgres

- **Focus & Life save latency:** `~5–15s` → **`~20–50ms`**
- **How it was measured:** End-to-end save round-trip timing from the web UI before and after migrating Focus & Life off the Azure Container Apps Job path.
- **Why it improved:** Replaced cold Azure Container Apps Job spin-up, leased Azure Blob full-file rewrites, and client polling with direct Next.js transactions against pooled Neon Postgres across 12 normalized tables.

### Milestone 2: Finance canonical DB & publications on Neon Postgres

- **`/finance/data` warm read (1.80 MB):** `1,588 ms` (Azure Blob) → **`966 ms`** (Neon Postgres, **39% faster**)
- **`Sync now` (7 Plaid banks, 2,943 transactions):** `33.0s` (leased `finance.sqlite` blob + cold job) → `52.0s` *(initial regression)*
- **How it was measured:** Live warm HTTP timings against `/finance/data` and full end-to-end `Sync now` execution across 7 connected Plaid banks (2,943 transactions).
- **Why it changed:** Serving published snapshots directly from Neon Postgres cut warm read latency by 39% vs. Azure Blob. However, migrating the canonical write path introduced an initial sync regression (`33.0s` → `52.0s`) caused by full-table `DELETE` plus per-row `executemany` round-trips over the network — caught immediately by live benchmarking and fixed in Milestone 3.

### Milestone 3: Postgres `COPY` bulk upsert + parallel Plaid sync + warm internal worker (`atlas-finance-worker`)

- **`Sync now` worker runtime:** `52.0s` → **`6.4s`** (**5.2× faster** than the `33.0s` Azure Blob baseline, **8.1× faster** than Neon v1)
- **How it was measured:** Live `Sync now` worker run timing across 7 Plaid banks after deploying the internal-only worker and bulk write path.
- **Why it improved:**
  - Eliminated `~15–20s` of Azure Container Apps Job cold-start overhead by running an internal-only `minReplicas: 1` `atlas-finance-worker` (`portal.server`).
  - Parallelized Plaid bank sync calls via `ThreadPoolExecutor`.
  - Replaced row-by-row `DELETE` + `executemany` network round-trips with single-shot Postgres `COPY` bulk streaming + upsert.

### Milestone 4: Warm Key Vault TTL cache + incremental Neon delta sync + Plaid webhooks + split `/finance/data`

- **`Sync now` warm worker runtime:** `6.4s` → **`4.5s`** (**7.3× faster** than the `33.0s` baseline; exact measured run **`4.49s`**)
- **`/finance/data` initial payload & warm read:** `1,804,083 B` / `1,588 ms` baseline (`966 ms` Neon v1) → **`513,055 B` / `339 ms`** (**72% smaller**, **4.7× faster**)
- **Lazy-loaded tab sections (cached per publication version):**
  - Review: **`208 ms`** (`368 KB`)
  - Transactions: **`295 ms`** (`439 KB`)
  - Flows: **`497 ms`** (`707 KB`)
- **Background push freshness:** Registered ES256-verified Plaid webhooks (`/finance/webhook`) so new transactions push automatically in the background.
- **How it was measured:** Live warm worker `Sync now` timing (`4.49s`), plus warm HTTP response time and byte-size measurements on `/finance/data` and each lazy-loaded tab endpoint.
- **Why it improved:** Caching Azure Key Vault secrets in memory with a TTL removed repeated vault lookups during syncs; incremental Neon delta sync avoided rewriting unchanged records; splitting `/finance/data` kept only the core initial payload on first load while deferring heavy tab payloads to version-cached section endpoints.

### Milestone 5: Synchronous fast-save path for Finance mutations

- **Finance mutations (`classify` category edits, activity actions, Cash Plan, and manual balance edits):** `~20–30s` original cold job (`~1–2s` + `1–8s` client polling on warm worker) → **`~300–500ms`**
- **How it was measured:** End-to-end mutation request timing from UI save submission to confirmed response on the warm worker fast-path.
- **Why it improved:** Executed lightweight Finance mutations synchronously on the warm worker and returned the confirmed result in a single HTTP round-trip with zero client polling, while preserving the automatic async `queued` fallback on lock timeout or cold-job mode.

### Milestone 6: Fast `/finance` SSR + trimmed core payload (`0.5 vCPU` + Neon `link` seed)

- **`/finance` SSR HTML load (opening Finance from Home):** `1,228–2,070 ms` (`627,425 B`) → **`498–505 ms`** (**`297,338 B`**, **53% smaller**, **2.5–4.1× faster**, now matching `/focus` `475 ms` and `/life` `502 ms`)
- **`/finance/data` core JSON payload:** `1,804,083 B` original / `513,055 B` → **`221,332 B`** (**88% smaller** than original; lazy `?section=plaid` loads in **`154 ms`** / `121 KB`)
- **How it was measured:** Live post-deploy warm HTTP timings and response byte sizes against `/finance`, `/finance/data`, and `/finance/data?section=plaid` compared alongside `/focus` and `/life`.
- **Why it improved:**
  - Stripped per-connection Plaid `holdings`, `transactions`, and `investments` blobs from `toCoreFinanceData()` and lazy-loaded them via `?section=plaid` on Connections.
  - Precomputed Plan's recurring/paycheck (`cash_runway_summary`) and `travel.captured_spent_cents` inputs from full transactions, narrowing core `transactions` and `review.transactions` to active-month personal spending (+ uncleared rows) and omitting unused `history`.
  - Removed blocking `financeJobs()` wait from `/finance` SSR (`includeJobStatus: false`), eliminated the hidden Azure Blob `link.json` fallback by seeding `'link'` in Neon `finance_publications`, and upgraded `atlas-home` from `0.25 vCPU / 0.5 GiB` → `0.5 vCPU / 1 GiB`.

---

## How to log future wins

When a change measurably improves latency, payload size, or worker runtime:

1. Update the **Summary** table at the top with the new current value.
2. Append a dated entry to **Per-Milestone Breakdown** (keep earlier entries intact — regressions and stepping stones are part of the record).
3. Include all four details:
   - **Metric:** exact endpoint, workflow, or payload being measured.
   - **Before / After:** concrete numbers (plus relative speedup or size delta).
   - **Reference:** PR or commit link in your repository.
   - **Measurement method:** how the numbers were captured (e.g., live warm HTTP read, worker run, end-to-end UI save round-trip) and why it changed.

```markdown
### YYYY-MM-DD — Short title

- **Metric:** `<before>` → **`<after>`** (`<speedup or size delta>`)
- **How it was measured:** `<command, live endpoint, or dataset scope>`
- **Why it improved:** `<root architectural or algorithmic change>`
```
