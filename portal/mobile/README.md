# Atlas mobile (iOS)

Expo + React Native + TypeScript client for Atlas. It talks to the `/api/native/*` routes in `portal/web`
using a device token, never Easy Auth cookies. Focus, Life, Drills and Learn are wired, and Finance is read-only so far.

## Navigation

Four tabs: **Home · Drills · Life · Account**.

- **Home** is the launchpad. Focus, Learn and Finance open on top of it (a stack with a "‹ Home" control), so Home stays highlighted
  while you are in them. Opening one of them directly, from a link or a notification, still leaves Home underneath.
- **Life** has three views: **Tree**, **Branches** and **People** (`/life?tab=tree|branches|people`). The day's quick actions
  (Top 3, roots, tasks due, quick add) live on Home.
- **Drills** and **Life** are tabs because they are used most. **Account** holds the server and pairing, appearance, privacy
  (hide amounts), notification status, pending-sync count with a refresh and a safe "clear cached data", and versions.
- Group folders such as `(tabs)` and `(home)` are not part of a URL, so `/`, `/focus`, `/learn`, `/finance`, `/drills`, `/life`
  and `/account` are the addresses. `src/lib/workspaces.ts` lists the workspaces and where each lives; a test checks it
  against the real routes.
- "Clear cached data" removes only saved copies of server data. Unsent changes, the timer and preferences are listed in
  `src/lib/storage-keys.ts` as protected and are never touched.

**Home** answers "what now?" and "how are things?". From the top: a **Now** card (the shared timer with Start/Pause and today's focus
minutes), a sync strip that appears only when offline or changes are unsent, the day's Life actions (**Top 3**, **roots** to water,
**tasks due today**, a **quick task** bar, shared with Life through the same store, so a change in one shows in the other), and a card
for each workspace with a few facts (Focus: streak and sprint; Life: leaves, roots watered, last review; Drills: progress and
accuracy; Learn: up next and the queue; Finance: spending against its target, net worth, transactions to review). Each card loads on its
own and shows "Unavailable" by itself if its workspace can't be read. The Finance card carries raw numbers and formats them through
the Hide setting, and its pace bar hides with the amounts. Pull down to refresh everything. What each card says is computed in
`src/lib/home.ts`.

### Life: Branches and People

**Branches** lists each branch with its open count, when it was last touched and its live Focus time. Tap one to open it: its tasks (tap to complete, or to
reopen from "Show completed"), tags for Next, Top 3, milestone and due date, a **Pin** button for today's Top 3 (it refuses
when three open priorities are already pinned, rather than dropping one), and an add-task field with Milestone and Due today.
Below the branches are the **roots**: hydration, how long they have been dry, what they feed, and a water button (auto-fed
roots show "Auto-watered"). **People** groups follow-ups by Overdue / Due today / This week / Later, filters by Reach out
or Waiting on, checks people off and reopens them, snoozes by 3 or 7 days, flips the direction, and adds a person with
quick follow-up dates. Reordering, editing and deleting tasks, people and roots stay in the web app.

### Everywhere-features

- **Mini timer.** While a focus session runs or is paused, a pill above the tab bar shows the clock on every screen except Focus itself, with
  Pause/Resume, and opens Focus when tapped. (`Screen` renders it and reserves room for it, so no screen needs to know.)
- **Search and quick actions.** The magnifier in every screen header opens a sheet: search screens, Life branches and actions with the web
  app's own ranked matcher (`filterQuickJumpItems`), **Add a task** (a small capture form), start/pause/resume the timer, hide amounts, and
  switch theme. The timer's label follows its state. Destinations are listed in `src/lib/quick-jump.ts`; a test checks each one is a real
  screen and each `?tab=` value is one the screen accepts.
- **Life tab badge** shows the number of overdue follow-ups (the same count as the People view), and hides at zero.
- **Haptics** on checking things off (a firmer tap on completing), starting or pausing the timer, finishing a session, and Drills answers.
  Not on every button.

## Loading, empty and error states

Every screen that waits for data uses one `LoadState`: calm still placeholders while loading, then either "this version of the app can't read
the server's data. Update the app." or "Could not reach the Atlas server." with Retry. Empty lists say what to do next ("Nothing needs review.
Every transaction has a category.", "Nothing pinned yet. Pin a task from Life → Branches").

## Accessibility

- **VoiceOver.** Every pressable declares a role (a test fails otherwise); text inputs are named by their placeholder unless given a label;
  section titles are headings; tabs read their badge ("Transactions, 2"); the mini timer and tree state their meaning, and the Life tree's
  branches and roots are also a plain list below it, since individual limbs in the drawing can't be focused one by one.
- **Dynamic Type.** Text follows iOS's size setting up to 1.5x, headline numerals and labels to tighter caps (`src/components/text.tsx`), so a
  very large setting can't push fixed-size layouts apart. Checked at the largest accessibility size on Focus.
- **Reduce Motion** switches off the tree's growth effects, and the loading placeholders never animate.
- Contrast is tested for both themes, and every touch target is at least 44pt (chips have an expanded hit area).

## Data stores

Each workspace's data lives in an **app-level store** (`src/stores/`), mounted once by `AppData` for the signed-in app:
`useFocusStore` (Focus data plus the running timer), `useLifeStore`, `useDrillsStore`, `useLearnStore` and
`useFinanceStore` (the Finance core payload). Screens read the store; they do not run the data hooks themselves (a test
enforces this). Two reasons: several screens will show the same data (Home and its workspace), and they must share one
cache, one pending-write queue and one set of optimistic updates; and the Focus timer has to keep running, saving and
scheduling its notification while another screen is showing. All five load once at launch and refresh when the app returns
to the foreground. Heavier Finance sections (review, flows) stay lazy and are loaded by the screens that need them.

## Look and feel

The app uses the web app's design language: the **Dark Swiss Instrument** and **Swiss Daylight** palettes, Plus Jakarta Sans
for text and JetBrains Mono for numerals and labels, the same 4/6/8px corners, flat bordered cards, mono tracked
eyebrows, and the orange "signal" accent. `src/theme/tokens.ts` is generated from `portal/web/app/themes.css`, and
`tests/theme.test.ts` parses that file and fails if either palette drifts. Shared building blocks live in
`src/components/ui.tsx` (`Screen`, `ScreenHeader`, `Card`, `Button`, `Chip`, `TabStrip`, `Meter`, `Notice`, `Pill`,
`Headline`) and `src/components/text.tsx` (use its `Text`, with `mono` for numerals, not React Native's).

**Settings → Appearance** picks Dark, Light or System (the default, which follows iOS). The web app defaults to dark; the
phone defaults to System. The fonts ship inside the app, so there is no network load at launch.

## Focus timer

The phase logic (rounds, long breaks, recovery after the app is killed, daily rollover) is the web app's own
`portal/web/lib/focus/timer.ts`, shared through Metro as `atlas-focus/*`. Start/pause/reset live in
`src/lib/timer-engine.ts` because the web keeps them inside a React component.

- **Alerts:** starting a timer schedules one local notification for its end time with the OS, so it fires with the app
  suspended or killed. Pausing, resetting or finishing replaces it. Permission is requested on the first Start.
- **Persistence:** the timer is stored in AsyncStorage under the web app's keys. On launch and on returning to the app,
  a phase that ended in the meantime is completed and its session saved.
- **Offline:** finished sessions go into a pending queue and are resent until the server accepts them (the server
  dedupes by `request_id`).

## Run it against the local demo (simulator)

```sh
# terminal 1: the demo server, with native pairing enabled (the secret is any 32+ character string)
cd portal/web && ATLAS_NATIVE_SECRET=$(printf 'n%.0s' {1..40}) npm run dev

# terminal 2
cd portal/mobile && npm install && npm run ios
```

First launch shows **Sign in**: it opens `/native/enroll` in the system web-auth sheet, receives a one-time
`atlas://auth?code=…`, and trades it (with a PKCE verifier) for a 30-day token kept in the iOS Keychain.

Local mode only accepts loopback, so it works in the simulator but not on a physical device. For a device or a
hosted server, set `EXPO_PUBLIC_ATLAS_ORIGIN=https://<your-atlas-host>`.

## Life

**Life → Tree** is the web app's year tree: the **Elevation** view (branches grow up from a shared trunk, roots go down
through the soil) and **Year Rings** (the year as concentric rings), drawn from the same `tree-geometry` and
`buildTreeModel` code with `react-native-svg`. Phones use the web's own compact layout, with numbered branches and
roots, and a legend below. Tap a branch, root or leaf for details (and to complete a branch's next action or water a
root), pick a year, drag the slider or press **Play Year** to watch it grow, and preview a demo year when a year is
empty. The Elevation/Year Rings choice is saved and shared with the web app. Not here yet: the poster PNG export and the
continuous root-flow animation. Growth animates like the web app: a bright **pulse** runs from a watered root's tip, up the trunk and out along every bough it
feeds (or along the branch that finished a task), and each new leaf **sprouts** from nothing. They play when new growth
arrives while the tree is on screen, including growth made on another tab or another device and picked up on refresh, and
are skipped under iOS Reduce Motion, while scrubbing or playing the year, and when the tree is not visible. Built on
Reanimated; the timing curves and pulse path come from the web's CSS and geometry.



Life shows the Top 3 (today / this week), roots (tap to water; Focus- and review-fed
roots are automatic), tasks due today, a quick-task bar, each branch's next action, and people follow-ups. Pinning
Top 3 tasks, the weekly review and editing branches or roots stay in the web app for now.

The Life rules are the web app's own `portal/web/lib/life/*`, shared through Metro as `atlas-life/*`, so the mobile app
validates and applies changes exactly as the server will. Changes apply to the screen immediately, wait in a queue
(AsyncStorage, same key as the web app) and are sent in order. The server dedupes by `request_id`, so a retry is safe.
A change the server would reject (for example, its task was deleted elsewhere) is shown instead of queued.

## Drills

Pick a category and a session size (10, 20 or all); cards come weakest-first, a missed card returns three cards later,
and the summary shows first-try accuracy. The engine, stats and sync rules are the web app's own `portal/web/lib/drills/*`
(`atlas-drills/*`). The deck is bundled from `lib/drills/deck.json` **at build time**, so deck edits need a new app
build. Answers count immediately and are queued, in order, until the server accepts them; the server dedupes by
`request_id`, so a retry never double-counts. Resetting stats stays in the web app.

## Learn

The link queue in three tiers (Now / Next / Variation) with the web app's 70/30 **Meal pick**. Tap an item to open
it, mark it done, move it to the next tier, requeue it, or delete it (with a confirmation). Adding a link validates
exactly as the server does (https only, a title is required) and detects video vs article from the URL. Links are
handed to the OS only if the server's own URL check accepts them. Rules come from `portal/web/lib/learn/*`
(`atlas-learn/*`); changes apply instantly and sync through the same ordered, retry-safe queue as the other tabs.
Editing an item's title, URL or topic stays in the web app.

## Finance (read-only so far)

`/finance` is an **overview**: this month's spending pace, net worth with its trend, a prompt when transactions need a category,
and a list into five detail screens that open on top of it, each with a "‹ Finance" control: `/finance/spending`, `/accounts`,
`/transactions`, `/plan` and `/flows`. They share one frame (`FinanceScreen`) that handles loading, the offline and "update the app"
states, pull to refresh, Hide, and the cover that keeps balances out of the app switcher. The older single-screen addresses still
work: `/finance?tab=plan` redirects to `/finance/plan`, and `?tab=flows&open=bank` keeps its `open` option.

**Spending** shows the month's pace against its target (prior-month average, else identified net pay), the category
breakdown in the web app's palette, and recent spending, with month stepping. **Accounts** shows net worth, a 90-day
trend, and assets and liabilities. Everything is computed by the web app's own `portal/web/lib/finance/*`
(`atlas-finance/*`) from the lightweight `core` section only (about 24 KB on the demo, a fraction of the full report),
parsed with the same strict decoder. If the server's schema changes, the app says it needs an update instead of
showing wrong numbers. The last payload is cached for offline use.

**Plan** (from `core`, nothing extra to load) shows what you can spend (a dated headroom estimate, else the live
30/60-day cash runway), the next upcoming bills, RSU vests and ESPP estimates (all labelled "not cash"), the travel
allowance, and the wealth-milestone trajectory. Saving a cash plan stays in the web app.

**Flows** loads the `flows` section on first open: a period picker, period total vs average month, subcategories, the
web app's staged "where the money goes" cards (a phone-sized alternative to the Sankey), the year-over-year spending
comparison, and bank cash routing. The web app refuses to assume a zero for a payroll figure it cannot verify, and so
does the app: it shows the web's own explanation instead of a breakdown (the bundled demo period lacks an "Employee HSA"
channel, so the demo shows that message). 

**Transactions** lists everything from the `review` section (loaded the first time you open it, then cached), newest
first by day, with the web app's own filters (Needs review, Spending, All) and search. The chip shows how many rows
need a category. It is read-only: changing a category stays in the web app, because finance writes are hosted-only
(local mode answers 409), go through the Python worker with a receipt to poll, and `transactions/save` is a form post.
A mobile write path needs a JSON variant of that route and a hosted environment to test against. 

Privacy: **Hide** masks every amount and is remembered; the screen is covered whenever the app is not active, so
balances never appear in the iOS app switcher. Not yet here: category edits, the Plan
and Flows views, manual balances and Plaid connections, and the Face ID lock the web app uses on phones.

## Local testing without signing in

Two terminals, no pairing and no secret:

```
cd portal/web    && npm run dev:open
cd portal/mobile && npm run ios:open
```

`ios:open` sets the token and clears Metro's cache. Expo bakes `EXPO_PUBLIC_*` values in when it bundles, so a cached bundle from an
earlier run keeps showing the sign-in sheet. If it still does, quit Expo Go in the simulator and run the command again.

`dev:open` starts the demo server with `ATLAS_NATIVE_DEV_OPEN=1`, so `/api/native/*` accepts any token. The server honours the flag only
when `ATLAS_MODE=local` and never in a production build, so setting it on a deployed server does nothing. The app reads
`EXPO_PUBLIC_DEV_TOKEN` only when `__DEV__` is true, so release builds ignore it and still pair normally.

To test the real flow against a server that checks tokens, pair once with curl (or the sheet) and pass that token as
`EXPO_PUBLIC_DEV_TOKEN` instead; run the server without the flag.

## Tests

`npm test` checks the app's PKCE and Focus payloads against the real server code in `portal/web/lib`.

## Before shipping

- `ios.bundleIdentifier` (`app.atlas.mobile`) and the icon are placeholders.
- Hosted use needs `ATLAS_NATIVE_SECRET` on the server and `/api/native/*` excluded from Easy Auth (see `infra/atlas/main.bicep`).
