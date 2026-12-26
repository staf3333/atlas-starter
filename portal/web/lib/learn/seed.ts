import type { LearningItem } from "./types";

export const STARTER_SEED_RECEIPT_ID = "seed-starter-v1";

/**
 * Curated 8-item starter queue seeded once on a fresh database
 * (only when both `learning_items` and `learning_receipts` are empty).
 * Descending `created_at` timestamps preserve the exact 1..8 curated order inside each priority tier.
 */
export const STARTER_LEARNING_ITEMS: readonly LearningItem[] = [
  {
    id: "learn-starter-01",
    title: "Combining Database Indexes with PostgreSQL — Hussein Nasser",
    url: "https://www.youtube.com/watch?v=mBonHTpQO7E",
    kind: "youtube",
    priority: "now",
    topic: "SD",
    reason: "Composite B-tree indexes, column ordering, and when Postgres picks bitmap scans vs. index scans.",
    status: "queued",
    created_at: "2026-12-26T12:08:00.000Z",
    completed_at: null
  },
  {
    id: "learn-starter-02",
    title: "Design a Payment System (the timeout nothing can answer)",
    url: "https://www.youtube.com/watch?v=0aqDemJjv_8",
    kind: "youtube",
    priority: "now",
    topic: "SD",
    reason: "Idempotency keys, double-entry ledgers, transactional outbox, and reconciliation in distributed payments.",
    status: "queued",
    created_at: "2026-12-26T12:07:00.000Z",
    completed_at: null
  },
  {
    id: "learn-starter-03",
    title: "Six Little Lines of Fail — Jimmy Bogard",
    url: "https://www.youtube.com/watch?v=VvUdvte1V3s",
    kind: "youtube",
    priority: "now",
    topic: "Backend",
    reason: "Classic dual-write and transactional outbox failure modes in real production services.",
    status: "queued",
    created_at: "2026-12-26T12:06:00.000Z",
    completed_at: null
  },
  {
    id: "learn-starter-04",
    title: "Design a Real-Time Chat System — System Design Walkthrough",
    url: "https://www.youtube.com/watch?v=cr6p0n0N-VA",
    kind: "youtube",
    priority: "next",
    topic: "SD",
    reason: "WebSockets, pub/sub fan-out, presence heartbeats, and offline message delivery.",
    status: "queued",
    created_at: "2026-12-26T12:05:00.000Z",
    completed_at: null
  },
  {
    id: "learn-starter-05",
    title: "Rethinking Claude Code Best Practices — Lydia Hallie (Anthropic)",
    url: "https://www.youtube.com/watch?v=vlfCjWuv4es",
    kind: "youtube",
    priority: "next",
    topic: "AI",
    reason: "Practical habits for AI-assisted development: planning, small diffs, and verification loops.",
    status: "queued",
    created_at: "2026-12-26T12:04:00.000Z",
    completed_at: null
  },
  {
    id: "learn-starter-06",
    title: "Claude Code Best Practices — Code w/ Claude (Anthropic)",
    url: "https://www.youtube.com/watch?v=gv0WHhKelSE",
    kind: "youtube",
    priority: "next",
    topic: "AI",
    reason: "Core workflow for structuring context, tests, and iterative edits with coding agents.",
    status: "queued",
    created_at: "2026-12-26T12:03:00.000Z",
    completed_at: null
  },
  {
    id: "learn-starter-07",
    title: "The Log: What Every Software Engineer Should Know — Jay Kreps",
    url: "https://www.linkedin.com/blog/engineering/distributed-systems/log-what-every-software-engineer-should-know-about-real-time-datas-unifying",
    kind: "article",
    priority: "variation",
    topic: "SD",
    reason: "Foundational essay on append-only logs, replication, change data capture, and stream processing.",
    status: "queued",
    created_at: "2026-12-26T12:02:00.000Z",
    completed_at: null
  },
  {
    id: "learn-starter-08",
    title: "Next.js App Router Architecture & Server Components Guide",
    url: "https://nextjs.org/docs/app/getting-started/server-and-client-components",
    kind: "article",
    priority: "variation",
    topic: "Frontend",
    reason: "Clean mental model for server rendering boundaries, streaming, and client state hydration.",
    status: "queued",
    created_at: "2026-12-26T12:01:00.000Z",
    completed_at: null
  }
];
