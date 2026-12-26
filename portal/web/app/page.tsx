import { cookies } from "next/headers";
import { requireOwner } from "../lib/access";
import { environmentConfig } from "../lib/auth";
import { HIDE_COOKIE } from "../lib/hide-values";
import { isPostgresEnabled } from "../lib/db";
import { readFocusPublication, readPublication } from "../lib/publication";
import { FinanceHomeCard } from "../components/finance/finance-home-card";
import { FocusHomeCard } from "../components/focus/focus-home-card";
import { HomeLifeOverview } from "../components/life/home-life-overview";
import { LifeHomeCard } from "../components/life/life-home-card";
import { DrillsHomeCard } from "../components/drills/drills-home-card";
import { LearnHomeCard } from "../components/learn/learn-home-card";
import { readLifeState } from "../lib/life/read-state";
import { summarizeFocusForLife } from "../lib/life/focus-link";
import { readDrillsState } from "../lib/drills/read-state";
import { readLearnState } from "../lib/learn/read-state";
import { getDeckCategories, loadBundledDeck } from "../lib/drills/deck";
import { ThemeToggle } from "../components/theme-provider";
import { HideValuesToggle } from "../components/hide-values-toggle";
import { QuickJumpTrigger } from "../components/quick-jump";
import { AtlasBrandMark } from "../components/app-icon";
import "../components/life/life-home.css";

export const dynamic = "force-dynamic";

function defaultTodayKey(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

export default async function Home() {
  await requireOwner();
  const [report, focus, lifeRaw, drills, learn, jar] = await Promise.all([
    readPublication(),
    readFocusPublication().catch(error => {
      // A database outage must not take Finance down with it.
      if (!isPostgresEnabled()) throw error;
      return null;
    }),
    // A bad Life file must not take Finance and Focus down with it.
    readLifeState({ includeFocus: false }).catch(() => null),
    readDrillsState().catch(() => null),
    readLearnState().catch(() => null),
    cookies()
  ]);
  const life = lifeRaw ? { ...lifeRaw, focus: summarizeFocusForLife(focus) } : null;
  const today = defaultTodayKey();
  const hidden = jar.get(HIDE_COOKIE)?.value === "1";
  const isLocal = environmentConfig().mode === "local";
  const drillsDeck = loadBundledDeck();
  const drillsCardIds = drillsDeck.map(card => card.id);
  const drillsCategoryCount = getDeckCategories(drillsDeck).length;

  return <div className="atlas-home-shell">
    <div className="atlas-topbar">
      <div className="atlas-topbar-inner">
        <div className="atlas-brand">
          <span className="atlas-brand-mark" aria-hidden="true"><AtlasBrandMark /></span>
          <span className="atlas-brand-name">Atlas</span>
          <span className="atlas-brand-model">SI-02</span>
        </div>
        <div className="atlas-topbar-actions">
          <QuickJumpTrigger />
          <HideValuesToggle initial={hidden} compact />
          <ThemeToggle />
          {isLocal ? <span className="status warning atlas-env-pill">Local preview</span> :
            <a className="atlas-util-btn" href="/.auth/logout">Sign out</a>}
        </div>
      </div>
    </div>

    <main className="home">
      <header className="home-header">
        <div className="home-title-group">
          <h1>Atlas</h1>
          <p>A place for your records, plans, and next decisions.</p>
        </div>
        {isLocal && <span className="status warning home-mobile-env">Local preview / no sign-in</span>}
      </header>

      {life && <HomeLifeOverview initial={life} local={isLocal} initialToday={today} />}

      <div className="portals">
        <FinanceHomeCard report={report} />

        <FocusHomeCard focus={focus} initialToday={today} />

        <LifeHomeCard life={life?.data ?? null} initialToday={today} />

        {/* Spaced-repetition flashcards portal */}
        <DrillsHomeCard
          cardIds={drillsCardIds}
          categoryCount={drillsCategoryCount}
          initialStats={drills?.data ?? null}
        />

        <LearnHomeCard items={learn?.items ?? null} />
      </div>

      <footer>
        <span>Notes and plans remain yours. Finance observations are refreshed separately. This home does not expose your repository.</span>
        <span className="footer-keys">PRESS [P] PRIVACY LOCK · [⌘K] QUICK JUMP</span>
      </footer>
    </main>
  </div>;
}
