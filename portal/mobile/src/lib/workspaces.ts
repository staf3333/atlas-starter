/** The five workspaces and where each one lives in the app. Home's cards, its shortcuts and the tests all read this list. */
export type WorkspaceKey = "focus" | "life" | "drills" | "learn" | "finance";

export type Workspace = {
  key: WorkspaceKey;
  title: string;
  blurb: string;
  href: string;
  /** "tab" workspaces have their own tab; "push" ones open on top of Home and go back to it. */
  surface: "tab" | "push";
};

export const WORKSPACES: readonly Workspace[] = [
  { key: "focus", title: "Focus", blurb: "Pomodoro timer, study streaks and sprint pacing.", href: "/focus", surface: "push" },
  { key: "life", title: "Life", blurb: "Roots you water, branches that grow, and the priorities in between.", href: "/life", surface: "tab" },
  { key: "drills", title: "Drills", blurb: "Spaced-repetition flashcards, weakest first.", href: "/drills", surface: "tab" },
  { key: "learn", title: "Learn", blurb: "A queue of links to learn from, with a 70/30 Meal pick.", href: "/learn", surface: "push" },
  { key: "finance", title: "Finance", blurb: "Spending pace, accounts, plan and cash flows.", href: "/finance", surface: "push" }
];

/** The bottom tabs, in order. At most five, the most iOS will show comfortably. */
export const TABS = ["(home)", "drills", "life", "account"] as const;
