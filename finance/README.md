# Financial analysis

Local-only records live in `private/`, which is gitignored. Never commit raw
exports, balances, statements, names, classification policies, or generated
financial reports. This folder's tracked files contain only tooling and
instructions.

## Architecture: the hosted finance app

**React owns the interface. Python owns ingestion and verified financial data.**
The hosted UI is one Next.js application at `/finance`; there is no iframe,
generated-HTML execution, or separate transaction page. Views use bookmarkable
fragments such as `/finance#accounts` and
`/finance#transactions?filter=review`. Next.js supplies the production server,
owner-protected reads and mutation routes; Vite is not needed.

### Services and trust boundaries

```mermaid
flowchart LR
    Owner["Owner browser<br/>React views, charts and editors"]
    Auth["Easy Auth + owner check<br/>Face ID lock on configured phones"]
    Web["Next.js server<br/>portal/web"]
    Published[("Private published container<br/>finance.json v2 + review.json")]
    Jobs["Azure job operator"]
    Worker["Python finance worker<br/>portal/worker.py"]
    Checkpoint[("Private checkpoint<br/>finance-state/finance.sqlite")]
    Vault[("Finance Key Vault<br/>Plaid access tokens")]
    Plaid["Plaid<br/>authorized bank / investment feeds"]
    Inputs["Approved private inputs<br/>Markdown, snapshots and historical exports"]

    Owner --> Auth --> Web
    Web -->|"read-only"| Published
    Web -->|"queue sync, link or owner edit"| Jobs
    Jobs --> Worker
    Worker -->|"single-writer lease + checkpoint"| Checkpoint
    Worker -->|"managed identity, secret read"| Vault
    Worker -->|"read-only imports"| Plaid
    Inputs -->|"controlled preparation / migration"| Checkpoint
    Worker -->|"validated publication"| Published
    Published -->|"typed data, not HTML"| Web
```

The browser and web identity cannot read the checkpoint or access tokens.
The web identity can read the publication and operate the configured worker job;
only the worker can update finance state or read finance secrets. Import and
classification actions do not trade, send payments, change bank balances or
change payroll elections.

Owner edits, reimbursement links and saved cash-plan estimates use the same
single-writer checkpoint but **do not call Plaid**. Only scheduled/explicit syncs
and new-connection jobs import bank data. Category edits can batch up to 50 records
in one worker request; confirmation still requires a published receipt.

Appearance is a device preference, not a finance record: Settings offers Dark
(the default), Light and System. A non-sensitive cookie selects server-rendered
theme tokens before paint; System follows the browser's color-scheme media query.
Charts and portal-mounted dialogs use those same tokens.

### Import, reconcile and publish

```mermaid
flowchart TD
    Trigger["Hourly schedule or explicit owner request"]
    Lease["Acquire checkpoint lease<br/>one finance writer"]
    Sync["Sync Plaid additions, modifications and removals<br/>retain previous data on item failure"]
    Normalize["Map approved accounts<br/>normalize dates, signed integer cents and categories"]
    Edits["Apply saved record / merchant classifications"]
    Activity["Reconcile entered purchases<br/>pending-to-posted aliases and conservative matches"]
    Projection["Project personal spending<br/>split reimbursement shares without changing cash totals"]
    History["Record net-worth observation<br/>retain historical reconstruction"]
    Commit["Commit private SQLite checkpoint"]
    Publish["Publish structured finance.json v2<br/>and compatibility review.json"]
    Read["Next.js validates and allowlists data"]
    React["React refreshes data in place<br/>view state and drafts stay mounted"]

    Trigger --> Lease --> Sync --> Normalize --> Edits --> Activity
    Activity --> Projection --> History --> Commit --> Publish --> Read --> React
```

The checkpoint commits before successful publication. A publication failure does
not imply that a requested change was not saved; its receipt/failure must be
checked before retrying. Missing balances, missing payroll and incomplete
coverage remain explicitly unknown. Imports do not overwrite human-authored
planning notes or historical source exports.

### How a transaction edit becomes “Saved”

```mermaid
sequenceDiagram
    actor Owner
    participant React as React transaction workspace
    participant API as Protected Next.js API
    participant Worker as Python worker
    participant DB as Private SQLite checkpoint
    participant Pub as Published data

    Owner->>React: Change category or link reimbursement
    React->>API: POST validated action + request ID
    API->>API: Check owner, same origin and hosted mode
    API->>Worker: Start job
    API-->>React: Queued (not Saved)
    React->>React: Show Applying; retain drafts
    Worker->>DB: Acquire lease; validate and apply
    Worker->>DB: Persist receipt or explicit rejection
    Worker->>Pub: Publish refreshed projection and review
    loop Until request is confirmed
        React->>API: Read request receipt / failure
        API->>Pub: Read published review
        API-->>React: Current result
    end
    React->>API: Refresh structured finance data
    API-->>React: Matching published receipt and totals
    React-->>Owner: Saved, or explicit error with draft kept
```

Reimbursements are links between purchases and actual incoming receipts, not an
income category. The reimbursable purchase portion is excluded from personal
spending immediately. Linked receipts reduce what is owed and do not count as
income. Partial receipts can span claims, but cannot exceed either the receipt
or the claim. Unallocated overpayments remain separate; a fully paid claim
belongs in collapsed History. Cash movements and bank net worth are conserved.

The ledger keeps the original bank amount and separately shows reimbursable
shares, personal cost and unallocated incoming remainders. Those remainders appear
as available credit in reimbursement management, with their linked person/claim
labels; applying credit is an explicit link to a new tracked purchase, never an
automatic classification as income.

Cash Plan setup saves owner-confirmed, dated inputs under `cash_plan` in private
checkpoint inputs, without changing the source Markdown or observed bank
balances. Blank remains null; explicit zero means the owner confirmed none.
Known observed cash is only a suggested estimate and may exclude unknown accounts.
The cash-plan view always warns about coverage; its estimate is not a bank balance.

Category aliases are consolidated in the publication/display projection while
original source exports and saved category-edit metadata stay unchanged. The
review row retains `original_category` for traceability. Coverage flags distinguish
source gaps from calendar progress; a multi-month month-to-date source extension
marks only its final month partial, not every preceding complete month.
Once the observation date is after month-end and every declared account range
covers that entire month, an old month-to-date marker no longer pauses it.
Actual range gaps and the still-open calendar month remain partial. Manual
purchases and reimbursement splits inherit the imported month's coverage;
their calculation ranges never establish new bank-source coverage.

### Where to change things

| Responsibility | Module |
|---|---|
| Account observations, balance-sheet totals, liquidity | `finance/balance_sheet.py` |
| Strict human-authored Markdown readers | `finance/markdown_inputs.py` |
| Profile, travel allowance and current-paystub verification | `finance/profile_inputs.py` |
| Cash readiness, dated events and scenario coefficients | `finance/planning.py` |
| Observed payroll / stock investment channels | `finance/investment_flows.py` |
| Assemble baseline data without a UI dependency | `finance/dashboard_data.py` |
| Plaid normalization and mapped live observations | `finance/plaid_sync.py`, `finance/live_data.py` |
| Manual matching and reimbursement metadata / projection | `finance/activity.py` |
| Portable inputs, publication and review projection | `portal/finance.py` |
| Single-writer job orchestration and failures | `portal/worker.py` |
| Private DB and local / Azure publication backends | `portal/database.py`, `portal/storage.py` |
| Versioned runtime-validated frontend data contract | `portal/web/lib/finance/data.ts`, `decoder.ts`, `state.ts` |
| Server publication adapter and job status | `portal/web/lib/finance/read-state.ts` |
| Pure display models: spending, trends, plans, cash flows | `portal/web/lib/finance/` |
| App navigation, persistent views, in-place publication refresh | `portal/web/components/finance/finance-app.tsx`, `use-finance-state.ts` |
| React view modules | `portal/web/components/finance/{spending,accounts,plan,flows,review,settings}/` |
| Ledger, drafts, category picker, management and mutation dialogs | `portal/web/components/finance/transactions/` |
| Shared cards, SVG charts, tables, details dialogs, privacy and render errors | `portal/web/components/finance/shared/` |
| Finance view styling (separate from portal / unlock styles) | `portal/web/components/finance/finance.css` |
| Optional legacy offline renderer; never served by Next.js | `finance/offline_dashboard.py` |

```mermaid
flowchart TD
    Page["app/finance/page.tsx<br/>owner check + initial data"]
    Reader["lib/finance/read-state.ts<br/>private publication / job adapters"]
    Contract["lib/finance/data.ts<br/>runtime validation + typed allowlist"]
    Shell["components/finance/finance-app.tsx<br/>navigation + persistent view state"]
    Views["Feature view modules"]
    Models["lib/finance display models<br/>pure, synthetic-fixture tests"]
    Shared["Shared React / SVG primitives<br/>privacy-aware formatting"]
    Workspace["Transaction workspace<br/>page-memory drafts + queued actions"]
    API["Protected finance/data and transaction APIs"]

    Page --> Reader --> Contract --> Shell
    Shell --> Views
    Views --> Models
    Views --> Shared
    Shell --> Workspace
    Workspace --> API
    API --> Reader
```

Keep data acquisition out of view components, financial mutation out of display
models, and chart rendering out of Python calculation modules. Financial values
use integer cents; null is not zero. Temporary scenarios do not update approved
inputs. Hide-values is presentation masking, not an authentication boundary.
Charts and tables use the same typed data, including partial-month and estimated
history labels.
The main Spending/Plan views are deliberately casual-first: calculations,
verification tables, source coverage and temporary tools live in their feature
detail panels. Move information to those panels rather than deleting it or adding
more permanent cards to the home view. Panels are read-only until an explicit
existing edit/setup action is submitted.

The native app accepts the preceding v1 publication during deployment by
extracting its embedded JSON on the server; it never renders or executes that
HTML. Workers now publish v2 structured data with the review snapshot included
atomically. The separate `review.json` remains for mutation receipt polling.
Older `/finance/transactions`, `/finance/connections` and `/finance/view` links
redirect into the native app. API URLs remain separate endpoints, not separate
user-facing pages.

### Development and validation

See [`portal/README.md`](../portal/README.md) for environment and deployment
details. From the repository root:

```sh
PYTHONPATH=finance finance/private/plaid-venv/bin/python -m portal.prepare
cd portal/web
npm run dev
```

Preparation uses local private inputs, does not upload data or read Keychain
credentials, and does not modify the hosted checkpoint. For validation:

```sh
PYTHONPATH=finance finance/private/plaid-venv/bin/python -m unittest discover -s finance -p 'test_*.py'
PYTHONPATH=finance finance/private/plaid-venv/bin/python -m unittest portal.test_portal portal.test_finance_plan
cd portal/web
npm run typecheck
npm test
NEXT_TELEMETRY_DISABLED=1 npm run build
```

Fixtures must be synthetic. Never commit a production publication, checkpoint,
real statement, screenshot containing financial data, or copied owner metadata.
Publishing a new hosted projection requires the deployed worker to run; a web
deployment alone does not refresh the baseline or bank imports.

## Spending report

```sh
python3 finance/analyze.py
python3 -m unittest discover -s finance -p 'test_*.py'
```

The spending analyzer and dashboard use only Python's standard library.
The optional payroll PDF importer needs `pypdf`. The optional Plaid importer
below uses the network and macOS Keychain; the existing analysis and dashboard
generator remain offline. There is no trading or payment automation.

Personal planning context is in `private/profile.md`, alongside dated snapshots
and reports. Read those before interpreting paycheck cash as total compensation
or using historical spending as a future budget. Profile/decision notes are
human-authored; generated reports do not override them. Automatic advisor-context
loading is not implemented yet.
The latest dated `Retirement election verification` section in the private
profile supplies verified contribution/conversion context; absent verification
remains explicitly unconfirmed. Reading these settings does not change them.

## Payroll history extraction

```sh
python3 -m pip install -r finance/requirements-payroll.txt
python3 finance/payroll.py --year 2025
```

Reads one year's earnings-statement PDFs from
`private/exports/history-2025-2026/statements/payroll/<year>/` (uses `pypdf`
locally for PDF streams; no network at runtime) and writes owner-only
`private/exports/history-2025-2026/payroll-<year>-reconciliation.json`.
Amount columns come from each statement's own header positions; unassignable
positions, unknown sections, or a missing deposit stub fail closed. Blank cells
stay null. Per period it records salary, 401(k), ESPP, HSA, employer match/HSA,
RSU income/offsets, taxes and net pay, plus every raw line, deposit split, and
source SHA-256 (checked against `documents.json` and source archives). Annual
totals use the last statement's YTD column and are cross-checked against
section totals, net pay, deposits, consecutive YTD arithmetic, period
contiguity, and the RSU export. YTD-only changes and missing labels are listed
as uncertainty, never filled in. Exit status 2 means a check failed.

## Optional offline snapshot

```sh
python3 finance/dashboard.py
open finance/private/dashboard.html
```

This is the legacy offline CLI view, not the hosted React app. One self-contained,
dark HTML file is generated from the dated Markdown snapshot,
profile and holding classifications, verified payroll extraction, and rebuilt
spending analysis. No external fonts, scripts, bank connections or network
requests are needed. The file is gitignored and owner-only.

### Optional live imports with Plaid

`plaid_sync.py` is a read-only, local importer based on Plaid's
[Transactions guide](https://github.com/plaid/ai-coding-toolkit/blob/main/rules/transactions_guide.md)
and [Hosted Link](https://plaid.com/docs/link/hosted-link/). Hosted Link handles
browser authorization, including institution redirects, without a local web
server, public webhook endpoint, or bank passwords in this application.
Polling `/link/token/get` retrieves the completed authorization. The optional
Sandbox MCP server is not required.

Use a dedicated environment on macOS:

```sh
python3 -m venv finance/private/plaid-venv
finance/private/plaid-venv/bin/python -m pip install -r finance/requirements-plaid.txt
finance/private/plaid-venv/bin/python finance/plaid_sync.py configure
```

`configure` prompts privately in the terminal for the Plaid client ID and
**Sandbox** secret. Do not paste credentials into chat, shell arguments, the
HTML, or committed files. Credentials, access tokens and temporary Link tokens
are stored using the explicit macOS Keychain backend, not a plaintext fallback.
Keep your login Keychain unlocked while syncing; macOS may request permission.

```sh
# One bank/card institution per connection; repeat for additional institutions.
finance/private/plaid-venv/bin/python finance/plaid_sync.py connect
# Investment institutions, including Fidelity, use the separate Investments product.
finance/private/plaid-venv/bin/python finance/plaid_sync.py connect --products investments
# For an institution supporting both, choose both during its initial connection.
# ... connect --products transactions investments
finance/private/plaid-venv/bin/python finance/plaid_sync.py sync
open finance/private/dashboard.html
```

Sandbox uses synthetic accounts (typically `user_good` / `pass_good`), **not
real bank credentials**. After authorizing in the browser, the connection is
saved; `sync` fetches data and rebuilds the existing dashboard. It still needs
the existing private Markdown/collection inputs. Open **Connected accounts**:
Sandbox and Production are clearly labeled.
Without an explicit private account map, data stays in that tab. With the
mapping described below, Production data feeds the main dashboard. Historical
snapshots, plans, source exports, and handwritten Markdown are never overwritten.

To keep it updating while your Mac is awake and this process runs:

```sh
finance/private/plaid-venv/bin/python finance/plaid_sync.py watch --interval 3600
```

This syncs immediately, then hourly. Ctrl-C stops it; it does not install a
background service. Without a main-dashboard account map, the Connected accounts
tab reloads the saved HTML every minute while selected. With a map, all tabs
reload every five minutes; use the top-level checkbox to pause, especially when
trying temporary scenarios. Reload waits while an input/select has focus and
preserves the selected tab, but not unsaved scratchpad values. Browser reloads
never call Plaid. Sync is not streaming:
`/accounts/get` returns cached balances and source refresh times may be missing;
investment prices and institution updates can lag. Paid on-demand balance or
refresh endpoints are not called.

For **real accounts**, first obtain Production access and enable the required
Transactions and Investments products in your Plaid dashboard. Complete any
institution/OAuth approvals required by Plaid. Account creation or successful
Sandbox testing does not establish Production eligibility or pricing. Check
your plan before linking: product initialization and recurring usage can be
billable. Add `--environment production` **before** each subcommand:

```sh
finance/private/plaid-venv/bin/python finance/plaid_sync.py --environment production configure
finance/private/plaid-venv/bin/python finance/plaid_sync.py --environment production connect
finance/private/plaid-venv/bin/python finance/plaid_sync.py --environment production connect --products investments
finance/private/plaid-venv/bin/python finance/plaid_sync.py --environment production watch
```

Environment-specific credentials, connection state and cursors never mix.
Private caches live in `private/plaid/{sandbox,production}/state.json`, written
atomically with owner-only permissions. The dashboard receives an allowlisted
projection, not raw account IDs, masks, API credentials or access tokens.
Plaid and the institutions necessarily handle the authorized financial data;
the dashboard is local, but the import is **not** a zero-third-party-data design.

Operational commands (use the same environment and Python environment):

```sh
python3 finance/plaid_sync.py status
python3 finance/plaid_sync.py connect --resume
python3 finance/plaid_sync.py cancel-link
python3 finance/plaid_sync.py disconnect CONNECTION_ID
```

`status` shows connection IDs, success timestamps and errors. Interrupted Link
sessions are resumable; Plaid retains completed session results for six hours.
`cancel-link` forgets the local pending session; it does not revoke an already
authorized connection at the institution. `disconnect` calls `/item/remove`,
deletes the local connection/cache and Keychain access token, and rebuilds the
dashboard. For `ITEM_LOGIN_REQUIRED`, use **Reconnect** on the hosted Atlas
Connections page. This local tool has no update mode, so a local-only connection
must be disconnected and reconnected. Do not simply add duplicates:
repeated links can create separate billable Items. You can also manage access
through Plaid/the institution's authorization controls.

Data handling:

- Bank/card history requests up to 730 days, subject to institution coverage.
  Incremental sync applies additions, modifications, removals and pending-to-posted
  replacements. All pages and their cursor commit together; a pagination mutation
  restarts from the original cursor, up to three attempts.
- Investments imports account balances, holdings and a rolling 90-day transaction
  window, not a complete trade/tax history or an RSU/ESPP award schedule. Fidelity
  plan-specific coverage must be confirmed from the accounts actually returned.
- The HTML shows the newest 200 bank/card and 200 investment transactions per
  connection, with full fetched counts. Full fetched data remains in the private
  cache. Null amounts, currencies and valuation times are not guessed.
- Plaid transaction amounts use positive outflows and negative inflows. Mapped
  activity is converted to the analyzer's opposite sign convention by a separate
  provider-category adapter. Card payments/transfers are not purchases; unclear
  movements remain unclassified. Pending entries remain labeled and excluded.
- An Item's failed sync retains its previous cache and cursor, marks the failure
  visibly, and makes `sync` exit nonzero. Other Items can still update. Watch
  retries on its next interval; `PRODUCT_NOT_READY` often needs a later sync.
  API errors show safe codes/request IDs, not response bodies or secrets.
- Connections without a successful fetch in 24 hours are labeled stale. Last
  successful fetch is separate from source valuation time. No missing account,
  failed connection, or unsupported product is interpreted as zero.

Synthetic local checks: `python3 -m unittest discover -s finance -p 'test_plaid_sync.py'`.
These do not contact Plaid or prove real-account eligibility; a credentialed
Sandbox Link/sync run and then authorized Production linking are separate steps.

### Automatic Production sync (macOS)

Install the per-user LaunchAgent using the same virtual environment as Keychain:

```sh
finance/private/plaid-venv/bin/python finance/plaid_service.py install
finance/private/plaid-venv/bin/python finance/plaid_service.py status
# Remove the schedule without removing linked accounts:
finance/private/plaid-venv/bin/python finance/plaid_service.py uninstall
```

`install` loads `~/Library/LaunchAgents/com.atlas.finance.plaid-production.plist`.
It runs one **Production** sync immediately, at login, and hourly; no terminal
or `watch` process is needed. Reinstall with `--interval SECONDS install` to
change the interval (900-86400 seconds). Do not also run `watch`; the shared lock
prevents concurrent writers but a collision skips that attempt rather than
queueing it. Status `not running` between jobs is normal; check `last exit code`
and connection `last_success` timestamps. Private output/errors append to
`private/plaid/service.log` (owner-only).

This is a login-session job, not a system daemon: the Mac must be awake, online,
and logged in, with Keychain available. Sleep/logout do not produce hourly data
and this job does not wake the Mac. A locked Keychain, denied macOS Documents
permission, or expired institution authorization can block a run; the log and
connection statuses expose errors. If access is denied, authorize the indicated
Python executable in macOS settings or unlock Keychain; credentials are never
copied into the plist. LaunchAgent configuration fixes the interpreter/repository
paths; reinstall after moving either. Institution/Plaid refresh delays remain.

### Main dashboard Production integration

`private/plaid/account-map.json` is a private, explicit mapping, not a heuristic
based on balances or fuzzy names. Each entry selects one `(item, account_id)`
and an existing `(side, provider, account)` from the Markdown inventory.
`side` is `assets` or `liabilities`; `type` and `subtype` are checked against
Plaid. Bank/card entries also specify the exact historical `ledger_account`.
The `ignored` list requires a reason for every duplicate/excluded source.
Configuration shape (synthetic placeholders only):

```json
{
  "version": 1,
  "accounts": [{
    "item": "LOCAL_CONNECTION_ID", "account_id": "PLAID_ACCOUNT_ID",
    "side": "assets", "provider": "Example bank", "account": "Checking",
    "type": "depository", "subtype": "checking", "ledger_account": "checking"
  }],
  "ignored": []
}
```

Match identities against original account labels/export evidence before editing
this file; never commit it. Multiple sources cannot map to the same target,
nor can a source map twice. Unexpected new accounts are excluded with a coverage
warning until reviewed. Reconnecting may change IDs: update the explicit map
after reviewing the new connection, or its balance stays unknown.

Mapped Production balances **replace**, rather than add to, the matching manual
rows for overview/net worth, asset/debt allocation and goal progress. Unconnected
rows retain their explicitly dated manual observations. These are mixed-date,
provisional totals, not a complete live balance sheet. A mapped account missing
from a response or lacking a USD valuation becomes unknown, never zero or a
quiet fallback. Negative balances retain their sign. Unknown balances are
excluded from known subtotals and disable goal progress. Stale/failed observations
stay labeled. Coverage and source timestamps are visible in Connected accounts.

Current taxable positions replace historical positions only where available and
reconciled to the balance. Missing/inconsistent holdings are shown as an
unreported/unreconciled value, not fabricated securities or cash. Cash-headroom
and concentration calculations stay unknown when required information is missing;
unreconciled holdings disable the investment-growth sandbox. Manual reserves,
bill status, payroll, RSU schedules and travel plans remain human-maintained.

Spending retains the reviewed historical ledger and appends mapped Plaid
bank/card records **strictly after each account's export coverage cutoff**.
This avoids summing overlapping export and API history or overwriting reviewed
classifications. Records posted after the cutoff but authorized before it are
held in an explicit exception queue, as are unsupported valuations; they are
not silently treated as new purchases. Resolving those exceptions currently
requires reviewed source collection updates, not a browser action. Provider
categories remain reviewable; transfers, card payments, loan payments and
unidentified credits are not retail purchases. Pending records do not enter
posted totals. Each rebuild uses the current synced ledger, so later
modifications/removals are reflected without accumulating duplicates.

Months up through the reviewed historical export cutoff require complete coverage
across every declared manifest account. After that cutoff, completed calendar
months are evaluated against the mapped Plaid live transaction accounts (so a
stale or disconnected Plaid bank/card still marks the month partial, while
unlinked legacy CSV accounts do not permanently hold later months unrated);
still-open calendar months remain marked partial. Unconnected payment apps and
other missing sources remain explicitly noted as warnings, never assumed zero.
The Spending tab defaults to the newest month when live integration is enabled.
Historical reports, annual flow comparisons, and dated snapshot history stay
unchanged.
The main dashboard uses the full fetched transaction cache, not the 200-row
Connected accounts preview. No live raw account IDs or access tokens enter HTML.

### Dashboard views and interpretation

Views cover provisional wealth/liquidity, period-filtered spending, paycheck
allocations and cash funding, asset/debt accounts, goal progress, a temporary
cash-buffer calculator, and the review queue. Month-to-date data is excluded
from full-month averages. One snapshot does not manufacture a history chart.
Direct-stock concentration requires private instrument classifications, not
guesses from ticker names.

Visuals include asset/holding allocation donuts, a non-overlapping liquidity
ladder, proportional paycheck routing, spending mix, bank-receipt sources, and
monthly bank inflow/outflow/net-change charts. Spending-credit categories are
shown separately instead of putting negative slices in a pie.
The Overview also compares historical monthly spending with investment inflows
outside checking: employee 401(k)/HSA, employer 401(k), ESPP, and actual RSU
deliveries after recorded withholding. Payroll channels are current-check monthly
equivalents, not fabricated historical contributions. ESPP and RSUs are shown
before subsequent sales/withdrawals; net retained investing and a true savings
rate remain unknown. Employer HSA is included in observed YTD channels, not
invented as a recurring monthly amount.
Hover a donut section, bar, or flow to see a floating tooltip with the exact
amount and relevant share/period. The scenario plot reports the nearest year's
values across its return series. Pie sections have their own hit-testable paths;
keyboard focus and touch also expose values.
Tooltips are attached to chart marks, not plain liquidity rows, legends, cards,
or simple progress summaries that already show their values.

The goal sandbox compares explicitly entered net-new monthly invested additions
at illustrative 0%, 4%, and 7% effective annual returns. It is not a calibrated
career/tax forecast. It uses approximate investment-account balances (excluding
taxable cash), month-end contributions, and fixed other net assets/liabilities;
it does not model debt payoff, taxes, fees or future employment. No contribution
amount is silently assumed, and none of the browser inputs change the plan.

Unknown budgets/reserve targets stay unknown. Browser filters and scratchpad
inputs are not saved to canonical records. Career/tax projections remain visibly
uncalibrated until their assumptions are reviewed. Rebuilding refreshes the
generated view, not the financial accounts or original observations.
An approved annual travel allowance is read from the latest private planning
table, including its twelve-month period, seasonal allocations and planned
funding source. Allowance approval never manufactures an earmarked cash balance,
bank transfer, available reserve, or retained-investment contribution. Monthly
equivalents are funding context, not fixed monthly spending limits.

## Control center

Overview prioritizes cash readiness, travel funding/commitments, and stock
events. Existing wealth, paycheck-routing, and bank-flow charts remain available
in expandable details. Buttons link to the relevant tab without changing data.

Optional `private/control-center.md` holds append-only dated sections:

- `Cash planning inputs`: an `Input | Value` table, with `Observation date`,
  `Non-travel bills`, `Additional tax holdback`, `Emergency reserve target`,
  `Unpaid travel bookings`, and `Travel spent this allowance`. Known travel
  usage also requires `Travel allowance start/end` matching the profile.
- `Bill watch`: `Date | Item | Amount USD | Observed | Basis` references.
  Displayed statement balances and scheduled debits do not establish a complete
  unpaid-bill total and never fill missing cash-planning inputs automatically.
- `Stock events`: `Date | Item | Kind | Status | Amount USD | Observed | Basis`.
  Kinds are `espp_purchase`, `stock_sale`, and `cash_received`; statuses are
  `planned`, `confirmed`, and `cancelled`. RSU dates/shares come from the export.
  Date-reached planned events remain unverified, not automatically completed.
  Confirmed receipts need amounts, and still do not change the dated balances.

Cash headroom requires every input: cash less non-travel bills, additional taxes,
reserve target, and **max(earmarked travel cash, unpaid travel bookings)**. All
reservations must be non-overlapping and within the same captured cash scope.
Travel bookings must not be counted again in bills, and paid trip costs must not
be included in unpaid bookings. The approved allowance is not another cash
deduction. Negative headroom/remaining allowance remains an explicit shortfall.
Missing values remain unknown, not zero; missing control context disables the
estimate rather than inventing it.

## Historical flow comparison (provisional)

```sh
python3 finance/flow_history.py
python3 finance/dashboard.py
```

To regenerate the private 2025 Loan Servicer bill-to-bank matching evidence after
adding statements, run `python3 finance/loan_bills.py` (same optional
`pypdf` dependency as payroll extraction). Its derived last-payment fields
remain in `private/` and each observation retains the original PDF hash.

The dashboard's **2025 vs 2026 flows** tab offers matched January-September
2025/2026 and full-calendar-2025 views. Original historical CSVs and their
SHA-256 inventory stay under `private/exports/history-2025-2026/`; derived
`private/reports/history-2025-2026/flows.json` stays owner-only. The history
builder checks source hashes, period boundaries, and that selected 2026 exports
retain all previously collected canonical transactions. Superseded Chase
captures, duplicate Capital One downloads, and overlapping Venmo monthly
statements are not counted twice. Rebuilds do not modify the older canonical
March-September spending inputs.

The tab leads with a **matched January-September category comparison**:
two parallel year-to-category ribbons use the same dollar scale and category
order, with a full category table showing 2025, 2026 and dollar changes.
It includes card, direct bank and Venmo purchases net of classified credits;
negative net-credit categories appear in the table and are disclosed beside
the ribbons rather than drawn as positive spending. The full-year 2025 filter
does not change the matched comparison. Category labels remain distinct as
recorded, including unclassified purchases; differences are not forecasts.
Click a category name to compare its dated transactions across both years, or
click a year's ribbon/table amount to inspect only that year's transactions.
The drill-down displays source descriptions, classified charges, credits and
refunds with provenance from the original collected exports, and its sum must
equal the displayed category total. It stays in the owner-only HTML file;
changing the view does not edit classifications or original records. The
drill-down also offers an explicitly separate full-year 2025 inspection,
including October-December; it is never presented as a matched-period
comparison with 2026.

The collapsed, separate bank Sankey balances **observed bank cash**: deposits
and any net cash draw against payments and any net cash increase. Its card-payment branch is cash
settlement, not another purchase. Card charges, bank purchases and Venmo
activity form a separate consumption lens and are never added to bank
withdrawals as if contemporaneous. SoFi investment-account dividends,
deposits, purchases and sales are shown separately; a sale or withdrawal is
not new compensation, and the report does not infer retained wealth.
Fidelity's complete quarterly History CSVs for 2025 and January-September
2026 are hash-verified and displayed as a separate investment-account lens.
Its ESPP buys are matched to journal credits, and RSU deposits to the net
share quantities in the dated stock export; Fidelity's deposit-date valuation
is not substituted for payroll's vest-date value. Brokerage payouts are matched
to captured SoFi asset receipts only on exact amount within ten days before or
after Fidelity's Run Date; unmatched
payouts remain explicit rather than inferred as spending or extra income.
Unknown bank receipts, withdrawals and cash use stay visible. Reconciled
January-September 2025 and 2026 payroll investment allocations and RSU vest
delivery, plus full-year 2025, are shown in a separate, dated table: they are
**before subsequent sales** and must not be added to bank receipts or called
retained savings.

Coverage remains provisional: Capital One 2025/early 2026 is unverified
(deprioritized because of infrequent use), Cash App was waived, Venmo
February-April 2025 is user-reported inactive. The 24 captured 2025 bank loan
debits match distinct Loan Servicer billing last-payment entries, but bills do not
establish principal/interest splits or complete servicing history. Fidelity
transaction history is collected through September 2026; captured brokerage
payouts match SoFi asset receipts, but tax basis, retained investment balances, and loan
principal/interest splits still prevent a complete earnings-to-wealth comparison.

The temporary cash scenario accepts explicit zero and rejects negative,
fractional-cent, or unsafe amounts. It never changes the canonical cash estimate,
reserve policy, travel funding, or investment scenario. Reset restores recorded
inputs, and reloading discards drafts. Source dates and partial-period notices
remain visible; no amount is presented as live spending clearance.

## RSU export

```sh
python3 finance/stock.py --source /path/to/stock-export.xlsx --as-of YYYY-MM-DD --symbol EXAMPLE
```

The importer reads value-only XLSX exports with Award Summary, Vest Schedules,
and Transactions sheets using only the standard library. It preserves an
immutable owner-only source copy under `private/exports/`, verifies award,
scheduled, gross/withheld/net share and vest-value totals, and saves a normalized
summary without awardee names or award/account IDs. Symbols must be explicitly
supplied because the export does not establish the ticker. Unsupported
transaction types, formulas, source changes, or inconsistencies fail explicitly.
The dashboard verifies the source hash and re-parses the original on rebuild,
and reconciles matching-date YTD RSU compensation/withholding to payroll.

Pay & funding includes actual vesting by collected month and upcoming scheduled
shares. Future dollar values use a clearly labeled temporary share-price
assumption, initially the last actual vest's dated fair-market value, not a live
quote. They are gross/pre-tax, conditional on continued vesting, and excluded
from current net worth and the goal-growth sandbox. Price controls are not saved.

Inputs under `private/`:

- `exports/coverage-YYYY-MM-DD.json`: explicit canonical sources, provider
  schemas, date ranges, row counts, and immutable source hashes.
- `exports/payment-matches-YYYY-MM-to-MM.json`: reviewed collection-time
  bank/card/loan matches. Boundary loan records remain separately attributable.
- `classification-rules.json`: private, ordered user-confirmed or tentative
  rules; individual record overrides take precedence.

Outputs under `private/reports/YYYY-MM-DD/`:

- `ledger.json`: every canonical source row, normalized signs, dates,
  provenance, classification, and mirror relationships. Dedicated account-number
  columns are omitted; descriptions may retain provider-supplied masked references.
  `source_row` is the one-based transaction
  ordinal after CSV headers/preambles, not a physical file line number.
- `summary.json`: monthly totals, categories, recurring candidates, and review
  groups.
- `spending.md`: human-readable view of that analysis.

Reports are derived and can be regenerated. Original exports and dated
observations remain unchanged. A modified or overlapping source, stale saved
payment match, unsupported schema, or invalid monetary value fails explicitly
instead of producing reassuring but unreliable totals. Outputs have owner-only
permissions.
An alternate `--private-root` must be a dedicated folder; home/filesystem roots
and in-repository locations outside `finance/private/` are rejected.

## Interpretation

Positive normalized amounts are receipts/credits; negative amounts are
charges/debits. A card payment is not earned income, and its bank debit is not
another purchase. Loan payments contain principal and interest: full debt
service matters to cash-flow budgeting, but principal is not consumption.
Actual bank cash movements are retained even when another source mirrors them.
Spending uses the export's charge/effective date, while actual bank inflows,
outflows, and net changes have a separate report. A paycheck-versus-spending
comparison is not a claim about the month's bank balance change.

Monthly buckets use the export's declared date basis. September-like
month-to-date periods do not enter full-month averages. Those averages are not
annual forecasts: travel, annual fees, taxes, incomplete merchant classification,
and payment timing can distort them.

Payroll take-home does not include all compensation or payroll investment
deductions. Brokerage withdrawals fund cash but are not another wage receipt.
Unconfirmed reimbursements, cash use, and transfers stay visible in review
queues. Recurring candidates are observations, not verified contracts.

## Private classification policy

Use `version: 1`, an ordered `rules` list, and a `records` object keyed by
the normalized record IDs in `ledger.json`. A rule supports `provider`,
`description_regex`, `direction` (`incoming` or `outgoing`), an optional ISO
`date` and signed `amount_cents`, plus `kind`, `category`, `confidence`, and
`review_reason`.

For example, a synthetic rule might identify a confirmed housing payment:

```json
{
  "version": 1,
  "rules": [{
    "provider": "SoFi",
    "description_regex": "^EXAMPLE PROPERTY MANAGER$",
    "direction": "outgoing",
    "kind": "expense",
    "category": "Housing",
    "confidence": "user_confirmed",
    "review_reason": ""
  }],
  "records": {}
}
```

Use `user_tentative` and a review reason when the user is uncertain. Do not
turn payments, failed activity, or non-monetary events into consumption.
Knowing a payment went to another person does not establish its purpose:
use `unknown_outflow` until expense, loan, investment, or gift treatment is
clarified. Unknown cash use remains separate, not silently counted as zero.
Essential/discretionary budgets, tax forecasts and automatic advisor-context
loading remain separate steps. The dashboard displays known and unresolved
inputs without silently choosing those policies for the user.
