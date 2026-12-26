# Atlas Starter

**Atlas** is a single-user Personal OS dashboard built with Next.js, TypeScript, PostgreSQL, and Python — styled in a custom **Dark Swiss Instrument** & **Swiss Daylight** design system.

It brings five daily workspaces under one fast, keyboard-first roof: **Finance**, **Focus**, **Life**, **Learn**, and **Drills** (plus an optional **MCP** connector). This starter repository ships with realistic fictional demo data so you can explore every portal locally in 60 seconds with zero cloud, bank, or database setup.

---

## 60-Second Quick Start (Zero Cloud Setup)

**Requirements:** Node.js 20+ (22 recommended) and `npm`.

```bash
git clone https://github.com/staf3333/atlas-starter.git
cd atlas-starter/portal/web
npm install
npm run dev
```

Open **[http://localhost:3000](http://localhost:3000)** in your browser.

### How Local Demo Mode Works
- On first run, `npm run dev` automatically seeds a local, gitignored folder (`portal/web/.atlas-local-data/`) from `portal/web/demo-data/` and sets `ATLAS_MODE=local`.
- **Changes persist locally:** Completing tasks, watering roots, logging Pomodoro sessions, grading flashcards, or editing your learning queue saves directly to `.atlas-local-data/` across reloads without dirtying git.
- **Reset demo data anytime:**
  ```bash
  cd portal/web
  npm run reset-demo
  ```

---

## Feature Tour & How to Navigate

### Home (`/`)
Your daily command center and portal launchpad:
- **Daily & Weekly Top 3 toggle:** Switch between today's three priorities and this week's three commitments.
- **1-click auto-advancing branch checkboxes:** Checking off a branch's next action smoothly advances to the next open task in that branch.
- **Today queue & inline Quick Task capture:** Add tasks directly into any branch without leaving Home.
- **1-tap Root watering pills:** Log daily foundational habits (Sleep, Body & Movement, Deep Focus, Weekly Review) in one click.
- **Live Portal Launchpad:** At-a-glance cards for Finance, Focus, Life, Drills, and Learn showing live status, streaks, and queues.

### Finance (`/finance`)
Private personal-finance clarity designed around verified numbers:
- **Spending & Budget Pace:** Monthly category breakdown, recurring bills, and pace against prior closed months.
- **Accounts & Net Worth:** Asset/liability directory, liquidity buckets, net worth trendline, and manual balance observations.
- **Plan:** Cash readiness & headroom calculator, upcoming bill schedule, travel allowance tracker, and compounding scenario curves.
- **Flows:** Interactive Sankey cash-flow diagram showing income sources, spending categories, and savings/investment flows.
- **Transactions & Review Inbox:** Fast search, split/reimbursement tracking, and a **1-click Review inbox** for triaging unclassified purchases (2 sample items are waiting in demo mode).
- **Privacy Lock (`P`):** Instantly masks dollar amounts and sensitive figures across Finance and Focus when sharing your screen.

### Focus (`/focus`)
Deep-work Pomodoro timer paired with streak and sprint analytics:
- **Presets & shortcuts:** `25/5`, `50/10`, or custom intervals; hit **`Space`** to start/pause and **`R`** to reset.
- **Prep vs. Work tracks:** Separate intentional study/building sessions from day-job Work sessions, each with its own daily goal ring.
- **Linked Life task check-off:** Attach an open Life task to your active timer and mark it done in one click (with Undo) when the session finishes.
- **Analytics & motivation:** Consistency heatmap, daily/weekly bars, category donut, time-of-day rhythm, selectable Web Audio chimes, and **Forge Overdrive** visuals when you push past `100%` of your daily or sprint goal.

### Life (`/life`)
Built around the **"water the roots, not the branches"** model:
- **Roots & Branches:** Track foundational habits (*Roots*) that feed long-term life areas (*Branches* such as Work/Career, Fitness, Personal Finance, Side Projects, Relationships, and Learning).
- **Interactive Growth Tree:** Switch between the **Elevation Tree** and **Year Rings** views, inspect completed milestones, and export a high-resolution **PNG poster** of your year.
- **Live Focus auto-watering:** Finishing any Focus session automatically waters the *Deep Focus* root for the day.
- **Branches, People & Weekly Review:** Manage ordered branch tasks, track `Reach out` / `Waiting on` People follow-ups, and run a structured Sunday Weekly Review that rolls into next week's Top 3.

### Learn (`/learn`)
Curated high-signal reading and watch queue:
- **YouTube & Article queue:** Organize links by `Now`, `Next`, and `Variation` priority tiers plus custom topics (`SD`, `AI`, `Backend`, `Frontend`, `Coding`, `Infra`).
- **70/30 "Meal Pick" button:** One-click weighted picker that pulls 70% from `Now` and 30% from `Next`/`Variation` without repeating the last suggestion—great when you have 20 minutes and don't want to browse.

### Drills (`/drills`)
Fast spaced-repetition flashcards:
- **Weakest-first ordering:** Automatically surfaces missed and unseen cards ahead of mastered ones across sessions.
- **Keyboard & mobile-first controls:** Press **`Space`** / **`Enter`** to reveal, **`1`** / **`←`** for *Missed*, **`2`** / **`→`** for *Got it*.
- Ships with a 12-card **Sample Deck** covering Python Fundamentals, System Design, and Algorithms (`portal/web/lib/drills/deck.json`).

### Global Shortcuts & UX
- **`⌘K` / `Ctrl+K`** — **Quick Jump** command palette to jump to any portal, sub-tab, Life branch, or action.
- **`P`** — **Privacy Lock** toggle (masks dollar figures globally; persists via cookie).
- **Theme switcher** — Toggle between **Dark Swiss Instrument** and **Swiss Daylight** from any top bar.
- **iPhone PWA install** — Open your hosted Atlas in Safari → Share → **Add to Home Screen** (supports optional Face ID / WebAuthn passkey lock on mobile).

---

## Architecture

Local demo mode runs everything inside the Next.js app against `.atlas-local-data/`. When self-hosted in production, Atlas separates fast interactive web reads/writes on **Neon Postgres** from background **Plaid** bank syncing in an internal Python worker:

```mermaid
flowchart LR
  User["Browser / iPhone PWA"] -->|HTTPS + Easy Auth| Web["Next.js App\n(Azure Container Apps)\nFinance · Focus · Life · Learn · Drills"]
  Web <-->|Pooled SQL\n20–50 ms writes| Neon[("Neon Postgres\nCanonical DB & Snapshots")]
  Web -->|Sync / Mutations| Worker["Warm Python Worker\n(portal.server / worker.py)"]
  Worker <-->|COPY bulk upsert| Neon
  Worker <-->|Tokens & Secrets| KV["Azure Key Vault"]
  Worker <-->|Transactions & Holdings| Plaid["Plaid API"]
  Plaid -.->|ES256 Webhooks\n/finance/webhook| Web
  MCP["Optional AI Client\n(Meta Muse / MCP)"] -.->|Scoped Bearer Tokens\n/api/mcp| Web
```

---

## Repository Layout

```text
atlas-starter/
├── portal/
│   ├── web/                 # Next.js 15 App Router frontend + API routes + MCP endpoint
│   │   ├── app/             # Pages: /, /finance, /focus, /life, /learn, /drills, /unlock
│   │   ├── components/      # UI components & Dark Swiss / Swiss Daylight themes
│   │   ├── demo-data/       # Fictional schema-valid JSON data for 1-command local demo
│   │   ├── lib/             # Parsers, Postgres stores, analytics, auth, MCP server
│   │   ├── scripts/         # Local demo seeder & Postgres migration scripts
│   │   └── tests/           # Node/tsx test suite (270 tests)
│   ├── *.py                 # Python worker, warm HTTP server, Postgres & finance publishing
│   └── README.md            # Full self-hosting, Neon Postgres, Plaid, and MCP guide
├── finance/                 # Python finance analytics, categorization, balance sheet & tests
├── infra/atlas/             # Azure Container Apps Bicep template + Google auth helper
└── docs/performance.md      # Measured latency, payload, and sync optimization ledger
```

---

## Self-Hosting & Production Deployment

Ready to run Atlas with your own data? Everything you need is included:

1. **Neon Postgres + Azure Container Apps + Auth:** Follow **[`portal/README.md`](portal/README.md)** for step-by-step instructions covering:
   - Provisioning **Neon Postgres** (`DATABASE_URL`) and running schema migrations.
   - Deploying via **[`infra/atlas/main.bicep`](infra/atlas/main.bicep)** with Azure Easy Auth (Google sign-in + Microsoft Entra ID backup) and optional mobile Face ID passkey unlock.
   - Connecting **Plaid** for automated bank & brokerage syncing with ES256-verified webhooks.
   - Enabling the optional **MCP connector** (`/api/mcp`) with scoped read/write/finance bearer tokens.
2. **Performance & Architecture Notes:** See **[`docs/performance.md`](docs/performance.md)** for benchmarked latency and payload optimizations across SSR, Neon Postgres, and the warm Python worker.

---

## Running Tests Locally

```bash
# Web typecheck, unit tests, and production build
cd portal/web
npm run typecheck
npm test
npm run build

# Python finance & portal unit tests (from repo root)
cd ../..
python3 -m unittest discover -s finance -p "test_*.py"
python3 -m unittest portal.test_focus portal.test_life portal.test_finance_plan portal.test_manual_balances
```
