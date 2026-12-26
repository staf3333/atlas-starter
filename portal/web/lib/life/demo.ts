import { addDays, dateAtProgress, daysInYear, weekStart } from "./analytics";
import { applyLifeOps } from "./decoder";
import { MAX_TOP3, SAMPLE_PREFIX, type LifeData, type SampleTask, type SampleYear } from "./types";

type Script = { titles: string[]; milestones: string[]; open: string[] };

const SCRIPTS: Record<string, Script> = {
  "branch-work": {
    titles: ["Refresh resume", "Map target teams", "Draft project story", "Mock system design", "Ship rollout doc",
      "Mentor new hire", "Close out migration", "Write promo packet", "Refine interview stories", "Plan next half"],
    milestones: ["Led the platform launch", "Promotion packet approved", "Closed the year on target"],
    open: ["Send updated resume to two referrals", "Outline 2-page career plan"]
  },
  "branch-gym": {
    titles: ["Squat session", "Pull day", "Mobility circuit", "Zone 2 ride", "Shooting workout", "Tempo run",
      "Tendon loading block", "Upper strength", "Pickup game", "Recovery swim", "Deadlift session"],
    milestones: ["First pain-free dunk", "225 squat for reps", "Played a full game healthy"],
    open: ["Book the next ankle check-in", "Program January strength block"]
  },
  "branch-finance": {
    titles: ["Reconcile accounts", "Raise 401k rate", "Cancel unused plans", "Review allocation", "Tax documents",
      "Rebalance portfolio", "Update cash plan", "Negotiate insurance"],
    milestones: ["Emergency fund complete", "Maxed the Roth IRA"],
    open: ["Set next year's savings targets", "Check year-end tax lots"]
  },
  "branch-coding": {
    titles: ["Graph drills", "Ship portal fix", "Dynamic programming set", "Read systems paper", "Refactor worker",
      "Contest practice", "Write design note", "Binary search set", "Heap review", "Mock interview"],
    milestones: ["Shipped Atlas Focus", "100 problems solved", "Finished the systems course"],
    open: ["Two timed graph problems", "Tidy the drills deck"]
  },
  "branch-relationships": {
    titles: ["Dinner with parents", "Call grandma", "Plan trip with friends", "Birthday letter", "Coffee with mentor",
      "Host game night", "Weekend visit", "Send photos"],
    milestones: ["Family reunion", "Ten-year friends trip"],
    open: ["Pick a date for dinner with parents", "Send holiday notes"]
  },
  "branch-trading": {
    titles: ["Weekly journal", "Backtest entry rule", "Review losers", "Size rules update", "Post-earnings notes",
      "Trim oversized position", "Paper trade setup", "Risk review"],
    milestones: ["Three months rule-perfect"],
    open: ["Write the January risk limits"]
  }
};

const GENERIC: Script = {
  titles: ["First steps", "Weekly practice", "Small improvement", "Deep session", "Shared progress", "Review notes"],
  milestones: ["Reached the first big goal", "Finished the year strong"],
  open: ["Choose the next small step"]
};

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Strong start, a summer dip, strong finish. */
const energy = (at: number) => 1 - 0.72 * Math.exp(-(((at - 0.5) / 0.085) ** 2));

/** A believable, deterministic year shaped to the user's own branches and roots, up to `through`. */
export function sampleYear(data: LifeData, year: number, through: string): SampleYear {
  const days = daysInYear(year);
  const branches = data.branches.filter(branch => !branch.archived);
  const tasks: SampleTask[] = [];
  branches.forEach((branch, index) => {
    const script = SCRIPTS[branch.id] ?? GENERIC;
    const next = random(year * 31 + index * 977);
    const count = 19 + Math.floor(next() * 8);
    const placed: SampleTask[] = [];
    for (let slot = 0; slot < count; slot++) {
      const at = (slot + 0.15 + next() * 0.7) / count;
      if (next() > energy(at)) continue;
      const date = dateAtProgress(year, at);
      if (date <= through) placed.push([branch.id, script.titles[slot % script.titles.length], date, false]);
    }
    script.milestones.forEach((title, number) => {
      const at = Math.min(0.985, (number + 0.72 + next() * 0.3) / script.milestones.length);
      const date = dateAtProgress(year, at);
      if (date <= through) placed.push([branch.id, title, date, true]);
    });
    placed.sort((a, b) => a[2]!.localeCompare(b[2]!));
    tasks.push(...placed, ...script.open.map((title): SampleTask => [branch.id, title, null, false]));
  });

  const root_days = Object.fromEntries(data.roots.map((root, index) => {
    const next = random(year * 17 + index * 613);
    const bitmap = Array.from({ length: days }, (_, day) => {
      const date = addDays(`${year}-01-01`, day);
      const level = energy(day / days);
      const roll = next();
      if (date > through) return "0";
      if (root.cadence === "weekly") {
        return new Date(`${date}T00:00:00Z`).getUTCDay() === 0 && roll < level + 0.02 ? "1" : "0";
      }
      return roll < Math.min(0.96, root.target_per_week / 7 + 0.06) * level ? "1" : "0";
    });
    return [root.id, bitmap.join("")];
  }));

  const id = (name: string) => `${SAMPLE_PREFIX}${name}`;
  const known = (branchId: string) => branches.some(branch => branch.id === branchId) ? branchId : null;
  const person = (key: string, name: string, direction: "reach_out" | "waiting_on", branchId: string, topic: string, offset: number) =>
    ({ id: id(`person-${key}`), name, direction, branch_id: known(branchId), topic, follow_up_date: addDays(through, offset),
      done: false, completed_date: null });
  const openSampleTaskId = (branchId: string): string | null => {
    const index = tasks.findIndex(task => task[0] === branchId && task[2] === null);
    return index < 0 ? null : id(`task-${String(index).padStart(4, "0")}`);
  };
  const preferredTop3 = ["branch-work", "branch-gym", "branch-relationships"]
    .map(openSampleTaskId)
    .filter((taskId): taskId is string => taskId !== null);
  const fallbackTop3 = tasks
    .map((task, index) => (task[2] === null ? id(`task-${String(index).padStart(4, "0")}`) : null))
    .filter((taskId): taskId is string => taskId !== null && !preferredTop3.includes(taskId));
  const sampleTop3 = [...preferredTop3, ...fallbackTop3].slice(0, MAX_TOP3).map(task_id => ({ task_id }));
  return {
    year,
    created_at: `${year}-01-01T12:00:00Z`,
    tasks,
    root_days,
    people: [
      person("maya", "Maya Chen", "reach_out", "branch-work", "Referral for the platform team", -2),
      person("dad", "Dad", "reach_out", "branch-relationships", "Lock in the holiday dinner date", 0),
      person("omar", "Omar", "waiting_on", "branch-finance", "Updated insurance quote", 3),
      person("priya", "Priya", "waiting_on", "branch-coding", "Feedback on the design note", 5),
      person("lena", "Coach Lena", "reach_out", "branch-gym", "January strength block", 12)
    ],
    top3: sampleTop3,
    reviews: [{
      id: id("review-1"), date: addDays(through, -7), week_of: weekStart(addDays(through, -7)),
      wins: Object.fromEntries(branches.slice(0, 3).map(branch => [branch.id, "Kept the weekly rhythm"])),
      top3_titles: ["Finish the design note", "Two long runs", "Call grandma"], notes: "Protect mornings next week."
    }]
  };
}

/** Local-only overlay for "Preview demo year"; nothing is saved. */
export function previewYear(data: LifeData, year: number): LifeData {
  const blank: LifeData = { ...data, root_logs: [], tasks: [], top3: [], daily_top3: [], people: [], reviews: [], receipts: [] };
  return applyLifeOps(blank, [{ request_id: "preview-year", action: "load_sample", ...sampleYear(data, year, `${year}-12-31`) }]);
}
