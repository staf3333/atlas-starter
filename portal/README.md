# Atlas web home

Next.js/TypeScript is the user-facing application; Python retains finance
imports, reconciliation and publishing. Finance is the first portal, not the
whole site. All work here is local until a separately approved Azure deployment
and private-data migration. No resource is created by a build or preview command.

## Transaction categories

The transaction editor uses the same searchable category picker on laptop and
phone. Opening it shows the full grouped catalog, including unused built-ins,
existing transaction categories, and saved custom categories. Search matches
group names as well as category names; arrow keys move through results and Enter
selects one. Escape or Done closes the picker without changing the transaction.

Use **Add subcategory** (or a group's **+**) to choose a group and name. The new
category is selected immediately and saved with the transaction, not on creation.
Custom categories are stored as `Group / Name` in the existing private edits
record, with a 60-character limit for the full path. They remain in their group
in the dashboard's spending rollups. Duplicate names within a group reuse the
existing category. The editor saves in place; background refresh pauses once
editing begins so it cannot discard a draft.

Transactions use a compact date-grouped ledger on both laptop and phone, not
always-visible edit forms. Hover/focus highlights reveal that a row is selectable.
Selecting it opens a non-modal laptop side panel or a native modal phone sheet;
previous/next controls switch records without closing the editor. Drafts stay
in page memory while switching or closing and are marked in the list; they are
not saved until **Save**, and navigation/reloading leaves page-memory drafts
behind. **Discard draft** restores the current row's values. Merchant-wide edits
and undo live under **More options**; matching and reimbursement actions appear
only in the selected editor. Transitions respect reduced-motion preferences.
The workspace now lives inside the native React finance app; switching finance
views retains its page-memory drafts and returns without a separate page load.

Save confirmation checks immediately after queueing, then polls at 1s for the
first 20s, 2s through the first minute and 4s thereafter, with a six-minute
confirmation timeout. Request-specific reads return only a pending status until
the persisted receipt or rejection is published; a confirmed save includes the
updated review. Older clients can still read the full review response. “Saved”
is never inferred from queue acceptance or a local optimistic category change.
The per-edit Azure job startup remains a separate latency limit.

Single-record category saves run independently in the background. A row stays
marked **Saving** until its receipt is confirmed, but other records remain
editable. **Save & next** on a transaction needing a category advances after the
server accepts the request—not after the worker finishes. Failed rows retain
their drafts and show **Save failed** for reopening/retry. Confirmations merge
only their own classification fields so out-of-order responses cannot revert
another saved category or bank amount. Dashboard refreshes must include all
locally confirmed receipts before replacing that merged review. The same record cannot submit twice while
pending; bulk, merchant-rule and reimbursement actions remain exclusive until
pending categories finish. Navigating inside Finance keeps background saves alive.

## Casual views and rich details

Spending's main view shows the selected month/account, personal total, pay context,
monthly chart, category pie and in-place purchases. **Details** opens one organized
panel: **Chart & averages**, **Cash flow**, **Merchants**, and **Coverage**. Chart
definitions and source limitations stay available there, not as separate
accordions or bottom cards on the home view. Category averages still link back
to the selected category's purchases.

Plan keeps cash readiness/setup, upcoming references, travel and the recorded
milestone visible. **Details & tools** contains cash/travel inputs and bills,
payroll verification, RSU schedules and investment channels, temporary cash and
buffer scenarios, wealth scenarios, and recorded planning context. Cash, travel
and event shortcuts open their matching sections directly. Sections start at
their beginning when selected, and the current section remains visible in the
compact horizontal navigation. Upcoming prioritizes future dated references;
past/unverified records remain available under Events. Tool inputs
remain mounted so closing the panel or switching its sections does not lose them.
The warning/unknown states and **Set up cash plan** mutation workflow are unchanged.

Both panels are native labelled dialogs with focus restoration, scrollable
content, compact section navigation and an explicit close. They do not queue
workers or mutate financial data simply by opening. Mobile Spending places the
pie beside a bounded category key, with a shorter purchase-list viewport; desktop
retains equal-height cards and list-only scrolling.
Inline category/purchase lists allow scroll chaining to the page at their
boundaries. Only modal surfaces retain scroll containment and temporarily lock
background body scrolling; closing a panel restores the previous body state.

Category changes and activity actions share the same worker-confirmed save flow:
**Applying** means queued, and **Saved** appears only after a persisted receipt is
published. Failed or unconfirmed requests keep the draft. The editor can be closed
or switched to another transaction while applying, without a page reload.
Owner-edit jobs skip Plaid; scheduled sync and Sync now still import data.
**Select** exposes batch checkboxes and **Categorize** applies one category/type
to up to 50 selected editable records in one confirmed worker request. Draft rows
and reimbursement-linked rows are not batch-selected.

Spending comparisons use prior complete months in the selected account filter.
Incomplete months and uncleared purchases do not get an above/below-average verdict;
missing payroll and its gap remain unknown. On phones, the chart shows six months
at readable scale. Review is an actionable inbox with the same categorization rule
as Transactions, plus uncertain matches, reimbursement warnings and stale/failed
connections; calculation boundaries are secondary, collapsed content. Plan starts
with provisional cash readiness and upcoming events, ahead of payroll references.

## Navigation

Finance uses a blended sticky desktop header with two compact rows on the same
surface: the Atlas/workspace link and privacy/sync/Settings controls above
underline-selected primary destinations. There is no divider between the rows
or separate navigation background. Settings is a labelled
icon rather than a primary section tab; Connections keeps its Settings highlight.
Phones and narrow tablets keep five bottom destinations: Spending, Accounts,
Plan, Transactions and Review. Settings remains in the header, and historical
Flows stays reachable from Settings on smaller screens. Spending and Review do
not repeat a general Transactions button; contextual links still preserve their
specific filters. Publication age and refresh/job-status failures share a compact
data-status control beside Sync instead of separate rows above the view. On-demand
details retain the exact errors, saved publication/source timestamps, refresh
action and source-status shortcut. The existing two-hour publication / 24-hour
source-fetch freshness rules are unchanged; missing dates never imply fresh data.
Healthy data adds no status badge, and phones keep the warning icon and accessible
label. Applying notices stay visible above the view, and failed syncs show an
explicit alert beside the sync control.

Flows keeps both the budget and bank-routing Sankey diagrams on phones. Their
labels retain the full canvas size inside a horizontally scrollable, keyboard-
focusable chart region; swipe sideways to follow the flows. Touch scrolling does
not activate hover dimming. **Text breakdown** is an optional disclosure rather
than a replacement for the diagram. Period, average-month, subcategory and
privacy controls keep the same calculations and behavior on every screen size.

Spending uses a compact heading/month/account toolbar rather than full-width
labelled filter rows. Controls keep their accessible names and coverage labels;
phones stack the heading above a single two-control row.

Accounts uses a grouped account directory with padded rounded rows, provider
initials, a clear account-name/balance hierarchy and inset hover/keyboard-focus
states. Groups stack with consistent spacing; account rows within each group use
two desktop columns and one on smaller screens, rather than reserving large gaps
below short groups. Source age sits inline with provider details (a labelled
clock on phones), and unknown amounts stay explicit. The original source coverage is
retained under **Balance coverage**. Selecting a row still opens its filtered
transaction ledger; this presentation does not change account values or totals.

Shared cards, headings and input grids use a compact 4/8/12/16px spacing scale.
Card padding is 16px on desktop and phone; mobile page-bottom padding reserves
the navigation/safe area plus 16px, rather than an extra empty block. Touch
targets and the equal-height Spending cards remain unchanged.

Displayed calendar dates use **Oct 5, 2026** and observation timestamps use
**Oct 5, 2026 · 5:30 PM UTC** through shared finance formatters. Calendar dates
are anchored to UTC so a viewer's time zone cannot shift them to another day;
timestamps explicitly name their display zone for consistent server/browser
rendering. Native date inputs, stored values, sorting and URL filter values stay
ISO-formatted. Transaction day headings start with a stable calendar label,
then retain viewer-local Today/Yesterday and compact weekday labels after
hydration; server time zones cannot produce mismatched initial text. Non-date
source notes and unknown-date labels are not guessed.

The transaction list leads the page. A compact **Reimbursements** control beside
**Add transaction** opens on-demand management, rather than putting claims and
repayment records above the ledger. Fully repaid claims appear in collapsed
**History**, labeled **Fully repaid**; claims with changed/missing records stay
actionable even when nothing is owed. Payment links and tracking controls appear
only after expanding a claim. **Manage reimbursement** in the selected transaction
opens that claim, including its History entry. Entered purchases have a separate
on-demand control. Review's `section=reimbursements` and `section=matches` deep
links open the appropriate dialog without replacing the ledger.

The category picker uses **Other**, not **Shared & other**. **Payment-app
purchases** is the display name for the legacy `Shared spending` category; it does
not imply that another person owes money. Import review labels (`Possible
reimbursements`, `Unclassified`, `Unclassified purchases`) and the system-applied
`Reimbursements` category are not offered as selectable categories. Historical
classification values and custom categories are preserved.

To record a reimbursement, open the original purchase, choose **Someone owes part
of this?**, and enter the person and their portion. Then open the incoming payment,
choose **Received a reimbursement?**, and select that tracked purchase. Alternatively,
use **Link incoming payment** on the claim. The linked portion reduces money owed
and is excluded from income; a fully linked receipt leaves the categorization
inbox. Unlink it under Reimbursements to restore the original classification.
There is no merchant-specific setup prompt on the page. Selecting a Pro Club
purchase explicitly prefills the $154.42 share; confirm the charge and portion.
Its recurring rule is explicit opt-in; editing a past claim never creates one
automatically. Existing rules stay unchanged until managed under Reimbursements.
Rules apply only to future same-account,
same-merchant charges with the exact same full charge amount.

## Life

`/life` tracks roots (weekly inputs you water), branches (life areas with ordered
tasks) and blossoms (tasks marked as milestones). It has four views: Tree,
Branches, People and Weekly Review, plus Settings behind the gear.

- The first open task in a branch is its next action on Home. Completing a task
  dates it, updates the branch's last-touched day and grows a leaf. Undo reverses
  all three.
- Finishing a weekly review replaces the Top 3 shown on Home.
- Tree draws the same log as Elevation or Year Rings; Settings keeps the default.
  **Preview demo year** only draws a made-up year. **Load sample year** saves one,
  with `demo-` ids so it can be removed without touching real entries.
- **Clear to Clean Slate** deletes entries and keeps branches, roots and settings.

Life follows the Focus save path: the browser queues edits, `/life/save` starts
`python -m portal.worker life <payload>`, and the worker applies them under a lease
to `finance-state/life-state.json` before publishing `published/life.json`. Under
`ATLAS_MODE=local`, the web app writes `life.json` in the publication folder.
`portal/life.py` and `portal/web/lib/life/decoder.ts` implement the same rules and
share `portal/web/tests/fixtures/life-parity.json`; change them together.

## Entered purchases and reimbursements

The ledger shows bank amounts separately from your personal cost and linked
reimbursement amounts. Unallocated incoming remainders appear in reimbursement
management as available credit, with **Apply credit** to link a future purchase.
They are not automatically marked as income or allocated to a new person.

## Appearance and saved planning

Settings offers **Dark**, **Light** and **System**; Dark is the default.
Dark palette uses flat charcoal surfaces, subtle neutral borders and muted sage
accents/charts; Light uses neutral whites with the same restrained green language.
Pie charts use a separate 12-color data palette with richer, distinct hues.
The allocator prefers existing category colors, avoids repeats in pies of up to
12 categories, and enforces at least 30 CIELAB delta-E between neighboring slices,
including the closing edge. That threshold is checked in both themes and with
80% selection dimming. Larger pies may reuse colors away from adjacent slices;
labels and interaction remain necessary, including for color-vision differences.
The `atlas_theme` cookie persists the device preference, and CSS tokens theme charts,
navigation, transaction editors and category dialogs before the first paint.
System follows the operating-system preference without a reload.
Shared typography tokens define page/dialog headings, body copy, form labels,
captions and transaction rows. Date-group labels stay subordinate to merchants.
Tables align text headers with labels and right-align money/count columns with
tabular numerals; `DataTable.numericColumns` can explicitly set alignment where
an all-unknown column has no numeric cells to infer from.

Finance selects use a shared, theme-aware combobox: an aligned SVG chevron,
bounded scrollable options and search for longer lists. Menus are positioned in
the browser's popover layer (inside the owning dialog when applicable), so they
are not clipped by cards or native modal sheets. Arrow/Home/End keys move through
enabled options, Enter selects, Escape closes only the dropdown, Tab moves on,
and select-only controls retain typeahead. Named form controls keep a hidden
value for existing POST handlers.

The Categories card combines the pie and the selected month/account's purchases.
Selecting a slice filters the list beneath it while keeping the chart visible;
selecting it again or **All categories** clears the filter. Selecting a purchase
reuses the contextual editor without leaving Spending. The embedded ledger keeps
drafts across filters. **Transactions** remains an explicit navigation action.
Adjacent Spending cards match heights on desktop, with the summary setting their
height. The Categories chart stays fixed and its purchase list scrolls in the
remaining space; the list is keyboard-focusable. The category key is also bounded
for long catalogs. Narrow screens use natural card heights, stacking summary
then the combined card and preserving the reading order.
Pie/legend hover and selection use a short transition; keyboard focus highlights
the actual slice rather than drawing its circular SVG bounding box. Purchase-list
filter feedback animates without remounting the editor or losing drafts. All
motion is disabled when the device requests reduced motion.
Monthly chart interaction targets the whole month: both spending and identified
pay bars highlight together, with one combined tooltip and keyboard target. Mouse
clicks use the selected-month state rather than a browser SVG outline; keyboard
focus still has theme-matched indicators on the bars themselves. The month-wide
hit area is transparent and never draws a background box.
Posted spending bars are green at/below identified net pay and red above it only
for complete collected months across all accounts. Partial/missing payroll,
account-filtered views and Hide values use neutral spending colors. Net-pay bars
use a separate blue reference color; tooltip text explains each comparison.
The blue reference bar is net pay; bars stay fully visible outside hover even
when a month is selected. The color is not a total-budget verdict and excludes separate debt/tax obligations
and uncleared purchases.

Plan's **Set up cash plan** saves dated owner-reviewed estimates through
`POST /finance/plan` and an edit-only worker job. It preserves the underlying
Markdown, source balances and financial transactions. Blank is unknown, not zero.
Use known observed cash only after reviewing missing/stale account coverage.
The original temporary scratchpad remains separate and unsaved.

## Entered purchase behavior

Use **Add transaction** to enter a purchase before its bank import arrives, or
**Enter now** on an imported pending purchase. Entered purchases count in planned
spending as uncleared; they never increase or decrease the bank balance or net
worth. Posted spending charts remain posted-only. A linked settled amount replaces
the entered amount, while retaining your category and showing any amount change.

Plaid's explicit pending-to-posted link takes precedence. Otherwise automatic
matching requires a unique purchase with the same account, exact amount and
normalized merchant within ten days. Ambiguous purchases appear as possible
matches: choose **Link import** to confirm one. Link/unlink/delete are explicit
actions; unlink blocks automatic relinking to that import. Disappearing linked
records require review rather than silently recreating spending.

**Someone owes part of this?** tracks a named reimbursement and its full or partial portion.
That portion is excluded from personal spending immediately. **Link incoming payment**
allocates a settled incoming transaction from any mapped account to the amount
owed, including partial receipts or one receipt split across claims. Allocations
cannot exceed either the receipt or the claim; payroll, investment proceeds,
duplicates and payment records cannot be repayments. Linked receipts are not
personal income. Unlinking a receipt restores its original classification.
Changed or missing bank records are flagged for review.

A recurring reimbursement rule matches the same account, normalized merchant and
exact charge amount, only after the rule's creation date. Existing purchases
require individual confirmation. Removing a tracked purchase prevents the rule
from recreating it; removing a rule leaves earlier claims unchanged. Historical
Flows reports remain the captured bank/export history before these adjustments,
and are labeled accordingly; current Spending and Plan use adjusted personal
spending. Reimbursement receivables are tracked separately from bank net worth.

Activity lives in separate private SQLite metadata and survives Plaid replacement
and hourly sync. The owner-only API queues the leased worker and waits for a
persisted request receipt; it never reports queued work as saved. Writes are
disabled in local preview. No private source file or bank transaction is mutated.

## Local preview

From the repository root:

```sh
finance/private/plaid-venv/bin/python -m pip install -r portal/requirements.txt
finance/private/plaid-venv/bin/python -m portal.prepare
cd portal/web
npm ci
ATLAS_MODE=local NEXT_TELEMETRY_DISABLED=1 npm run dev
```

Open `http://127.0.0.1:3000`. The local server deliberately binds to loopback and
does not require sign-in. Do not expose it on your network, through a tunnel,
or behind a reverse proxy. `ATLAS_MODE` defaults to **azure**, not local, so a
missing hosted configuration fails closed. To use another publication folder,
set `ATLAS_PUBLICATION_DIR` to its absolute path.

`portal.prepare` validates existing finance source data, derives the reviewed
baseline, and writes owner-only files under `finance/private/atlas/`:

- `finance.sqlite`: connection metadata/cursors, accounts and transactions in
  indexed tables, plus versioned-schema input metadata. Holdings remain in each
  connection's structured payload for compatibility with the existing importer.
- `published/finance.json`: a v2 structured dashboard and review snapshot with a
  freshness/status envelope. It contains no generated HTML.
- `published/review.json`: the compatibility transaction/receipt publication
  used by protected mutation polling.

It never reads Keychain secrets or uploads anything. The database contains
sensitive financial records, account IDs and derived planning context; it is
gitignored, not a safe public artifact. Original PDFs, raw statements and export
files are **not** packaged. The prepared baseline is a verified snapshot, not
ongoing synchronization of Markdown edits. Re-run preparation for local previews
after changing plans. Updating an already-hosted baseline needs a controlled
import that preserves cloud cursors; the initial migration command deliberately
refuses to overwrite an existing cloud database.

## Web application

- `/`: Atlas home, with Finance publication/sync status, no balances on the home.
- `/finance`: native React finance app; views and transaction selections use
  fragments on this same pathname and preserve page-memory drafts.
- `/finance/data`: owner-protected, runtime-validated dashboard and job status.
- `/finance/transactions` and `/finance/connections`: compatibility redirects
  into the native app. Their existing mutation subroutes remain protected APIs.
- `/finance/view`: protected compatibility redirect; no generated HTML is served.
- `/healthz`: public, fixed liveness response with no financial data.

Both the middleware and server-side pages/routes authorize the owner before
reading a publication. Browser data is never cached; dynamic rendering prevents
build-time or cross-user pre-rendered finance pages. All hosted display is React
and SVG, with nonce-protected scripts and a CSP forbidding frames. Provider text
is rendered as text, never interpreted as HTML. Version 1 deployment compatibility
extracts only embedded JSON on the server; it never executes the old renderer.
Architecture, data-flow diagrams and module responsibilities are documented in
[`finance/README.md`](../finance/README.md#architecture-the-hosted-finance-app).

Production authentication relies on Azure Container Apps Easy Auth validating
the Microsoft identity and stripping/replacing client-supplied principal headers.
The application then checks **both tenant ID and owner object ID**; signed-in
tenant membership alone is insufficient. Do not expose the Node port outside
that proxy or disable Easy Auth. The app's proxy setting is an explicit deployment
contract, not proof that a caller is trusted. Unit tests check claim parsing;
after each deploy, the pipeline sends the owner's forged principal header to every
`/data` route and fails unless the live proxy refuses it.

A personal Microsoft account must first be represented as a user/guest in the
chosen Entra tenant. Use that tenant's object ID, not an email or the account's
consumer identifier. The single-tenant app registration needs the web callback
`https://<atlas-host>/.auth/login/aad/callback`. Limit user assignment and enable
appropriate MFA for the account/tenant. Identity setup remains an operator step;
the build does not register an app, create a secret, or change tenant settings.

## Worker and storage

The read-only web identity can read **only** the `published` Blob container.
It has no Key Vault or finance-state permissions.

The Python worker has a separate managed identity with Blob contributor access
to `finance-state` and `published`, and secret-read access to a dedicated Key
Vault. It downloads the SQLite checkpoint to an ephemeral private directory,
syncs Plaid, commits the records/cursors transactionally, projects Finance data, then
checkpoints the DB and atomically replaces the publication.

SQLite is appropriate here because there is **one finance writer** and the
website only reads immutable reports. It is not mounted on Blob Storage or
shared for concurrent writes. If Atlas gains editing workflows or multiple
writers, move this state to a managed transactional database before adding them.

An infinite lease on the database blob prevents overlapping writers. The worker
releases it on normal completion/errors. A hard-killed job deliberately leaves
the lease held: confirm no job is running, then explicitly break the blob lease
before retrying. Never break it while another job could still write. A DB
checkpoint can succeed while publication fails; the next run republishes from
that checkpoint. A failed publication stays dated and Atlas detects staleness.
Partial connection failures preserve their previous data/cursors and return a
nonzero job result; the report identifies those failures.

Key Vault secret names:

```text
plaid-production-client-id
plaid-production-secret
plaid-production-item-<local-connection-id>
```

The worker uses **ManagedIdentityCredential**, not a developer credential chain.
Only the explicit migration tool uses the operator's Azure CLI login. New
connections and expired bank logins are handled from the site; see "Adding
connections from the site" and "Reconnecting an expired bank login".

### Warm internal worker service (`portal.server`)

Interactive triggers (`Sync now`, category/activity/plan/manual-balance edits,
Plaid link/reconnect, and incoming Plaid webhooks) dispatch to an always-warm
internal-only Container App (`atlas-finance-worker`, `python -m portal.server`,
port `8081`, `external: false`) instead of cold-starting the
`atlas-finance-sync` Container Apps Job on every action. `atlas-finance-worker`
reuses the worker managed identity, an in-memory 10-minute TTL Key Vault secret
cache (invalidated on `link`/`reconnect` and Key Vault errors), Blob clients,
and a small Postgres connection pool across requests while still acquiring the
Postgres advisory lock (`FINANCE_WRITE_LOCK`) for each write.

- **Incremental Neon delta sync:** `synchronize()`, `link()`, and `reconnect()`
  persist only changed accounts and added/modified/removed transaction rows
  (`PostgresDatabase.save_delta` / `save_deltas`) instead of re-COPYing every
  unchanged transaction row on every sync, while still updating `last_success`
  in `finance_connections`. Full imports/migrations keep the bulk `COPY` path.
- **Synchronous fast-mutation path:** `POST /run` accepts an optional
  `"sync": true` flag for fast non-Plaid mutations (`classify`, `activity`,
  `plan`, `manual-balance`). The worker serializes fast mutations in-process
  (in addition to the Postgres advisory lock), waits up to ~9 seconds for
  completion, and returns `200 {"ok": true, "status": "saved", "id": ...}` (or
  `200 {"ok": false, "status": "failed", "id": ...}` on a recorded validation
  rejection) so `atlas-home` routes read the fresh Neon `review` version and
  return `{ status: "saved", review }` immediately with zero client polling.
  Long-running commands (`sync`, `link`, `reconnect`, `migrate-finance`,
  `register-webhooks`) ignore `sync: true`, and any fast mutation that hits a
  lock timeout continues in the background while returning
  `202 {"accepted": true, "id": ..., "status": "queued"}` so the client falls
  back seamlessly to receipt polling.
- **Plaid webhooks:** `POST /finance/webhook` on `atlas-home` (excluded from
  Easy Auth, enforcing a 64 KB body cap and returning zero user data) relays the
  exact raw body and `Plaid-Verification` header to `POST /webhook` on
  `atlas-finance-worker`. The worker verifies the ES256 JWT signature via Plaid
  `/webhook_verification_key/get` (cached by `kid` respecting `expired_at`),
  checks `iat` within 5 minutes, validates `request_body_sha256` in constant
  time, and coalesces actionable bank events into one debounced background sync.
  Set `ATLAS_WEBHOOK_URL` (`https://<host>/finance/webhook`) on the worker to
  register webhooks on new Links and run `register-webhooks` (`python -m
  portal.worker register-webhooks` or `POST /run {"args":["register-webhooks"]}`)
  to register existing Items.
- **Split `/finance/data`:** `GET /finance/data` (and `/finance` SSR) returns a
  lightweight core payload (~85% smaller) containing everything needed to render
  Spending, Accounts, and Plan immediately, while `Flows`, `Transactions`,
  `Review`, and older Spending months lazy-load `?section=flows|transactions|review`
  once per publication `version` (with `?section=full` preserved for full reads).
- Set `ATLAS_WORKER_TOKEN` on `atlas-finance-worker` and both `ATLAS_WORKER_URL`
  (`https://<internal-fqdn>`) and `ATLAS_WORKER_TOKEN` on `atlas-home` (or pass
  `workerToken` and optional `webhookUrl` to `infra/atlas/main.bicep`).
- `POST /run`, `POST /webhook`, `GET /status`, and `POST /cancel-links` require
  `Authorization: Bearer <ATLAS_WORKER_TOKEN>` verified in constant time;
  `GET /healthz` is used only for Container Apps liveness/readiness probes.
- When `ATLAS_WORKER_URL` is unset, `atlas-home` automatically falls back to
  starting executions of `ATLAS_LINK_JOB_ID` (`atlas-finance-sync`), which also
  remains the scheduled hourly sync backup job.

```mermaid
flowchart LR
    Client["Browser / iPhone"]
    Auth["Easy Auth<br/>(Owner only)"]
    Web["atlas-home<br/>(Next.js)"]
    Relay["/finance/webhook<br/>(Public relay)"]
    Neon[("Neon Postgres<br/>(Focus, Life, Finance)")]
    Worker["atlas-finance-worker<br/>(Warm Python HTTP)"]
    Cron["atlas-finance-sync<br/>(Hourly cron backup)"]
    KV[("Azure Key Vault<br/>(Worker-only tokens)")]
    Plaid["Plaid APIs"]
    PlaidWH["Plaid Webhooks"]
    Muse["Meta Muse"]
    MCP["/api/mcp<br/>(Muse tools, off by default)"]

    Client -->|"HTTPS + Face ID"| Auth --> Web
    Web -->|"/finance/data (core + lazy)<br/>Focus & Life R/W"| Neon
    Web -->|"Bearer token<br/>/run, /status"| Worker
    PlaidWH -->|"POST + ES256 JWT"| Relay
    Muse -->|"Read, write, or finance token<br/>(skips Easy Auth)"| MCP
    MCP -->|"Life, prep & spending-pace reads,<br/>Life add + complete, audit log"| Neon
    Relay -->|"Raw body + Bearer"| Worker
    Worker -->|"TTL secret cache"| KV
    Worker -->|"Sync & JWK verify"| Plaid
    Worker -->|"Incremental deltas<br/>& publications"| Neon
    Cron -->|"Hourly sync"| Plaid
    Cron -->|"Read tokens"| KV
    Cron -->|"Deltas & publish"| Neon
```

### Optional Postgres for Focus, Life, and Finance

By default, Focus and Life save through the worker and Finance stores its
canonical state in the leased `finance-state/finance.sqlite` blob plus
`published/*.json`. Set `DATABASE_URL` and all three move onto Postgres
(Neon):

- **Focus & Life:** the web app reads and writes directly in Postgres, one
  transaction per save.
- **Finance:** the Python worker stores canonical metadata, connections,
  accounts, and transactions in normalized + lossless JSONB tables
  (`finance_metadata`, `finance_connections`, `finance_accounts`,
  `finance_transactions`) under a Postgres advisory lock instead of an infinite
  Blob lease, and writes `'finance'`, `'review'`, and `'link'` snapshots to
  `finance_publications`. The web app checks `finance_publications.version`
  before fetching payloads and falls back to `published/*.json` until the first
  migration completes. Plaid Key Vault secrets stay isolated in the worker.
- Without `DATABASE_URL`, nothing changes.

To turn it on with [Neon](https://neon.tech):

1. Create a project in the region closest to the Container App and copy the
   **pooled** connection string.
2. Store it as a secret and point both the web app and the finance worker job
   at it:

   ```bash
   az containerapp secret set -g <your-resource-group> -n atlas-home \
     --secrets database-url='<connection-string>'
   az containerapp update -g <your-resource-group> -n atlas-home \
     --set-env-vars DATABASE_URL=secretref:database-url

   az containerapp job secret set -g <your-resource-group> -n atlas-finance-sync \
     --secrets database-url='<connection-string>'
   az containerapp job update -g <your-resource-group> -n atlas-finance-sync \
     --set-env-vars DATABASE_URL=secretref:database-url
   ```

   When redeploying `infra/atlas/main.bicep`, pass the same value as the secure
   `databaseUrl` parameter, or the redeploy removes it from both resources.

3. Migrate the existing `finance-state/finance.sqlite` blob into Postgres and
   publish `'finance'` and `'review'` without calling Plaid:

   ```bash
   az containerapp job start -g <your-resource-group> -n atlas-finance-sync \
     --args 'migrate-finance'
   ```

   (`python -m portal.worker migrate-finance` is idempotent: once
   `finance_metadata` has an `'inputs'` row, re-running skips the SQLite copy
   and only republishes from Postgres. Any normal worker run with `DATABASE_URL`
   set also auto-migrates from `finance-state/finance.sqlite` on first run if
   Postgres is not yet seeded.)

The web app and worker create missing tables on first use under a shared
advisory lock. Until Focus/Life has a save or Finance has migrated, the web app
still serves the existing Blob publications for zero-downtime rollout. Use the
scripts to create the tables or load Focus/Life files yourself:

```bash
cd portal/web && npm ci
export DATABASE_URL='<connection-string>'
node scripts/migrate-postgres.mjs
node scripts/import-focus-to-postgres.mjs focus.json life.json
```

`life.json` is optional. The import skips anything already in Postgres;
`--replace` overwrites it with the file.

Removing `DATABASE_URL` returns to the last published Blob files. Changes saved
in Postgres are not copied back to Blob storage. Once seeded, Postgres is
authoritative: if the database is unreachable, Focus, Life, and Finance surface
the error instead of silently serving stale Blob data, and unsent Focus/Life
changes stay queued in the browser. Connections enforce verified TLS except on
localhost (or explicit `sslmode=disable`).

## Azure deployment preparation (not executed automatically)

`infra/atlas/main.bicep` describes a separate Atlas resource group deployment:

- Two Consumption Container Apps images: the Node web app and scheduled Python job.
- Private authenticated Blob containers, shared-key access disabled, versioning
  and seven-day deletion/version retention.
- Dedicated Key Vault with RBAC, soft deletion and purge protection.
- Separate user-assigned web/worker identities with container-scoped Blob roles.
- Owner-restricted Easy Auth and TLS-only ingress.

Storage/Vault have public service endpoints authenticated by Entra/RBAC; these
are **not private network endpoints**. Anonymous Blob access is disabled.
Additional VNet/private-endpoint isolation is a separate deployment choice with
cost/complexity implications.

Build code-only images from the repository root:

```sh
docker build -f portal/web/Dockerfile -t atlas-web:local .
docker build -f portal/Dockerfile -t atlas-finance-worker:local .
az bicep build --file infra/atlas/main.bicep --stdout >/dev/null
```

The root `.dockerignore` uses an allowlist: private records, tokens, notes,
environment files and Git history are never part of the build context.
Use private ACR repositories and immutable image digests at deployment. The
template expects an existing ACR in the Atlas resource group; it does not reuse
another project's registry or resources. Use a non-ABAC registry for the supplied
`AcrPull` role assignments, or adjust roles for an ABAC-enabled registry.

Deployment requires approval of subscription, costs/budget, identity and data
scope. Region defaults to `westus2`. Registry provisioning/image upload, app
registration, auth secret setup and deployment are intentionally not automated
by a casual `npm` or Python command. Supply the Entra app credential through a
secure deployment mechanism, never a checked-in parameter file or chat.

Initial template defaults:

- `enablePublicIngress=false`: keep ingress internal until authentication is set.
- `enableSchedule=false`: create a manual job until data is approved and seeded.
- Web keeps 1 replica always running (no cold starts, ~$5–6/month); worker timeout is 30 minutes with no automatic retries.

After approval: provision dedicated resources, deploy, configure the identity
callback, verify authentication configuration, then enable external ingress.
Before uploading real finance data, test anonymous access, an unapproved user,
forged `X-MS-CLIENT-PRINCIPAL`, owner access, direct `/finance/data` access, and
public Blob denial. Confirm the web identity cannot read Key Vault/state.
Do not treat compilation or local mocked headers as proof of cloud security.

The one-time private migration is explicit and irreversible as a disclosure to
Azure. Review the prepared database before authorizing it:

```sh
finance/private/plaid-venv/bin/python -m portal.migrate \
  --tenant-id TENANT_ID \
  --storage-url https://STORAGE.blob.core.windows.net \
  --vault-url https://VAULT.vault.azure.net \
  --approve-private-upload
```

The operator needs temporary Blob write and secret-write roles. The tool copies
only the prepared database/publication and known Plaid credentials from Keychain;
it never prints values or deletes local originals. Partial failures may leave
secrets uploaded; inspect migration status before retrying. Remove temporary
operator grants when complete.

Past net worth is reconstructed offline from private statements, trade exports
and public closing prices (`finance/net_worth_backfill.py`, needs `pypdf` in the
local venv). Upload the result into the hosted database, then run the job:

```sh
PYTHONPATH=finance finance/private/plaid-venv/bin/python finance/net_worth_backfill.py
PYTHONPATH=finance finance/private/plaid-venv/bin/python -m portal.push_backfill \
  --tenant-id TENANT_ID \
  --storage-url https://STORAGE.blob.core.windows.net \
  --approve-private-upload
```

After editing the private snapshot or account map, upload the rebuilt inputs
the same way (`migrate` refuses to overwrite), then run the job:

```sh
PYTHONPATH=finance finance/private/plaid-venv/bin/python -m portal.push_inputs \
  --tenant-id TENANT_ID \
  --storage-url https://STORAGE.blob.core.windows.net \
  --approve-private-upload
```

Ingress was enabled after deployment with `az containerapp ingress enable`.
Any later template redeploy must pass `enablePublicIngress=true` and
`enableSchedule=true` (the job was switched to hourly via an ARM PATCH after the
first verified manual run), or it will revert those settings.

### Google sign-in (default) with Microsoft backup

Easy Auth validates Google sign-ins but admits **any** Google account; Atlas
itself only accepts the numeric Google subject in `ATLAS_GOOGLE_SUBJECT`.
Microsoft remains at `/.auth/login/aad`, still restricted to the owner object ID.

1. Google Cloud Console → APIs & Services → OAuth consent screen: External,
   Testing mode, add only your own Gmail as a test user.
2. Credentials → OAuth client ID → Web application. Authorized redirect URI:
   `https://<atlas-host>/.auth/login/google/callback`.
3. Run `bash infra/atlas/set-google-auth.sh` in your own terminal (secret is read
   hidden; never paste it in chat or a parameter file).
4. Sign in with Google. The 403 page shows your Google account ID; set it with
   `az containerapp update -g <your-resource-group> -n atlas-home --set-env-vars ATLAS_GOOGLE_SUBJECT=<id>`.
   Template redeploys must pass `googleClientId`, `googleClientSecret` and
   `googleOwnerSubject`, or Google sign-in is removed.

Run the cloud job manually and verify freshness/failures before enabling the
hourly schedule. Stop the Mac scheduler/watch before handing sync ownership to
the cloud. The old LaunchAgent is not removed by this build; remove it with
`python finance/plaid_service.py uninstall` if no longer desired. Revoke Python's
Full Disk Access independently in macOS settings. No broad Mac permission is
needed for the future Azure worker.

Hosting and Plaid charges remain separate. Budget alerts are not hard limits;
estimate Container Apps, ACR, storage/versioning and secret operation costs before
provisioning. The Visual Studio subscription's available credits/eligibility have
not been established by reading its name.

## Phone app and Face ID lock

Install: open Atlas in Safari on the phone → Share → **Add to Home Screen**. It opens full screen
at Finance. Easy Auth sessions last 30 days (`login.cookieExpiration`); the manifest and icons are
excluded from sign-in because they carry no data.

On phones and tablets (by user agent) every visit also needs a recent passkey unlock (Face ID),
re-required after 5 minutes idle. Desktops rely on Google sign-in only. The web app stays read-only:
nothing is stored server-side. The unlock cookie is an HMAC-signed last-activity time, and passkey
challenges are signed, short-lived cookies.

- `ATLAS_UNLOCK_SECRET` (container secret `atlas-unlock-secret`, 32+ chars): enables the lock.
- `ATLAS_PASSKEYS`: JSON array of `{id, publicKey}`. While empty, the lock is not enforced.
- Register a device: open `/unlock?setup=1` on it, tap **Set up Face ID**, and add the printed JSON
  to `ATLAS_PASSKEYS` (a public key; adding it needs Azure access, so the page alone cannot enrol a device).

## Adding connections from the site

`/finance/connections` starts a one-off execution of `atlas-finance-sync` with
args `link <transactions|investments>`. The site never talks to Plaid directly:

1. The web identity holds **Container Apps Jobs Operator** on the job only, and
   `ATLAS_LINK_JOB_ID` names that job. The POST requires the owner and a same-origin
   `Origin` header.
2. The worker creates a Plaid Hosted Link session and writes progress to
   `published/link.json` (`starting → ready → saving → syncing → done|failed`).
   The page polls it every 5 s and only renders `https://secure.plaid.com` links.
3. After Plaid completes, the worker stores the access token in Key Vault
   (`plaid-production-item-<sha256(item_id)[:24]>`; it holds **Key Vault Secrets
   Officer** for this), waits for the database lease, syncs the item, and publishes.
   The hourly run exits quietly while a link holds the lease.

New accounts appear under Connected accounts but stay out of totals until mapped.

### Reconnecting an expired bank login

A failing connection on `/finance?tab=connections` offers **Reconnect**. It posts the
connection's published `id` (the hashed key above, never Plaid's `item_id`) to
`/finance/connections/reconnect`, which runs the worker with
`reconnect <id> <return URL>`:

1. The worker opens Hosted Link in update mode with the saved access token, so Plaid
   repairs the same Item. The token does not change and nothing is exchanged.
2. When the sign-in finishes, it takes the database lease, syncs only that connection
   and publishes. History, mapping and other connections are untouched.
3. If Plaid is closed early or the sync still fails, `link.json` reports `failed` and
   the saved data stays as it was.

A connection published before `id` existed shows Reconnect after the next sync.

## Continuous integration & deployment

`.github/workflows/ci.yml` runs web tests, TypeScript typechecking, Next.js build,
and Python unit tests on pushes and pull requests.

When self-hosting on Azure Container Apps, you can add a deployment workflow that
signs in to Azure through GitHub OIDC (federated credential scoped to your repository
`repo:<owner>/<repo>:ref:refs/heads/main`, no Azure secret stored in GitHub), builds
and pushes images to `<your-acr>.azurecr.io`, updates `atlas-home` and
`atlas-finance-sync` by digest, and smoke-tests `/healthz` (200) and anonymous
`/finance/data` (401). Infrastructure (`main.bicep`), auth settings, data, and Key
Vault remain managed separately.

## Muse MCP connector

`POST /api/mcp` is a small [MCP](https://modelcontextprotocol.io) server that lets
Meta Muse read and update Life, check today's prep, and see a coarse spending pace.
It is **off by default** and answers `503` until `ATLAS_MUSE_ENABLED=true` and at least
one token of 32+ characters is set.

| Tool | Read token | Write token | Finance token | What it does |
|---|:-:|:-:|:-:|---|
| `life_get_overview` | ✓ | ✓ | | Active branches, Top 3, open tasks, open people follow-ups, and roots |
| `prep_get_today` | ✓ | ✓ | | Today's prep and work minutes against goals, prep streak, sprint progress, drill stats, and the three weakest drill categories |
| `life_add_task` | | ✓ | | Adds a task to an active branch |
| `life_add_person` | | ✓ | | Adds a people follow-up; cannot edit one |
| `life_log_root` | | ✓ | | Logs a root for today or a past day; does nothing if that day is already logged |
| `life_complete_task` | | ✓ | | Marks a task done today; does nothing if it is already done |
| `life_complete_person` | | ✓ | | Marks a people follow-up done today; does nothing if it is already done |
| `finance_get_spending_pace` | | | ✓ | This month's posted spending against the average of up to six prior closed months, in whole dollars, plus the review inbox count |

Each token is optional. Set only the ones you need, each to a different value. The variables are
`ATLAS_MUSE_READ_TOKEN`, `ATLAS_MUSE_WRITE_TOKEN`, and `ATLAS_MUSE_FINANCE_TOKEN`.

**What Muse can see.** The overview includes task titles, people's names and topics,
and root rules, so treat every token as private. It leaves out branch notes, root-log
notes, weekly reviews, completed people, archived branches and anything attached to
them. Prep returns totals only, never session notes or card contents. The finance token
returns only monthly totals and a count: no accounts, balances, net worth, income,
transactions, or merchants. If there is no prior closed month to compare with, the pace
fields are `null`.

**What Muse can change.** It can only add records and mark tasks or follow-ups done. It
cannot edit, reopen, or delete, and it cannot log the automatic Focus and Review roots.
Muse also reads email and web pages, and a hostile one could trick it into adding junk
or completing something early; you can reopen it in Life. Prefer the read token
unless you want Muse to write.

**Checks on every request.** Easy Auth and the owner check both skip this one path
(`excludedPaths` in Bicep, `matcher` in `middleware.ts`), so the route protects itself:

- Tokens are compared in constant time, and setting any two to the same value turns the endpoint off.
- Requests with another site's `Origin` header get `403`.
- Authenticated requests are limited to 30 a minute and 64 KB each. Batches are refused.
- Refused tokens and origins are logged to the container log, never the token itself.
- Each tool call adds a row to `mcp_audit_log`: tool, token type, outcome, and the ID
  that was added or completed. No titles, names, or notes. Rows older than 90 days are removed on the next call.

### Turn it on

1. Let `/api/mcp` skip Easy Auth. The deploy pipeline does not change auth settings, so
   this needs a Bicep redeploy or this command, which **replaces** the whole list:

   ```sh
   az containerapp auth update -g <your-resource-group> -n atlas-home -o none --excluded-paths \
     "/healthz,/manifest.webmanifest,/icon,/apple-icon,/finance/webhook,/api/mcp"
   ```

2. Create a token and store it. The value stays in a shell variable, so it is never
   printed or saved in shell history. For the other tokens, replace
   `read` and `READ` with `write` and `WRITE`, or `finance` and `FINANCE`.

   ```sh
   MUSE_TOKEN=$(openssl rand -hex 32)
   az containerapp secret set -g <your-resource-group> -n atlas-home -o none \
     --secrets "atlas-muse-read-token=$MUSE_TOKEN"
   az containerapp update -g <your-resource-group> -n atlas-home -o none --set-env-vars \
     ATLAS_MUSE_ENABLED=true ATLAS_MUSE_READ_TOKEN=secretref:atlas-muse-read-token
   printf %s "$MUSE_TOKEN" | pbcopy; unset MUSE_TOKEN
   ```

3. In Muse, add a Custom Connector for `https://<atlas-host>/api/mcp` (Streamable HTTP)
   and paste the token into its secure credential field as a bearer token. If Muse gets
   `403`, the container log shows the `Origin` it sent.

A later Bicep redeploy uses its own parameters: `enableMuseMcp` defaults to `false` and
`museReadToken`, `museWriteToken`, and `museFinanceToken` to empty, so leaving them out turns Muse off.

### Rotate or revoke

Changing a Container Apps secret does **not** affect the running app until it restarts.

- **Rotate:** repeat the `secret set` command with a new token, then restart:

  ```sh
  az containerapp revision restart -g <your-resource-group> -n atlas-home --revision \
    "$(az containerapp show -g <your-resource-group> -n atlas-home --query properties.latestRevisionName -o tsv)"
  ```

- **Turn Muse off:** set `ATLAS_MUSE_ENABLED=false` with `az containerapp update --set-env-vars`.
  This starts a new revision; the old tokens work until it takes over.
- **Remove one token:** `az containerapp update --remove-env-vars ATLAS_MUSE_WRITE_TOKEN`
  leaves the other tokens working.

## Local validation

```sh
cd portal/web
npm test
npm run typecheck
npm run build
cd ../..
finance/private/plaid-venv/bin/python -m unittest portal.test_portal portal.test_finance_plan \
  portal.test_manual_balances portal.test_focus portal.test_life
```

The Python finance regression suite remains in `finance/test_*.py`.
Docker build and real Azure sign-in/managed-identity validation are separate
from local tests. No cloud deployment has been performed by these instructions.
