---
name: daily-analytics
description: The daily 08:30 run of the Instagram Marketing Agent. Use when the daily scheduled task fires, when asked to "run the daily report" / "fetch insights", or to produce today's report once. Stores Reel insights and comments, expires 7-day-old videos, writes the daily report with observations and "what worked" candidates, logs the run.
---

# Daily analytics (08:30, unattended)

Run from the project root. Every command is `npm run ima --silent -- <command>` and prints JSON.
Tally for the summary: `insights_fetched`, `videos_deleted`, `errors[]`. Nobody is watching — never ask
anything; a failing post is an error line, never a stop.

1. **Start** — `run:start --kind daily`. `skipped: true` → stop and report "skipped". Note `runId`;
   after each step: `run:log --run <id> "<what happened>"`.

2. **Insights** — `analytics:fetch`. Count `fetched[].length` into `insights_fetched`; copy `errors[]`.
   (Posts under 24 h old are skipped by design; one snapshot per post per day.)

3. **Comments** — `comments:fetch`. Errors → `errors`.

4. **Cleanup** — `cleanup:expired`. Count `deleted[].length` into `videos_deleted`; errors → `errors`.

5. **Read the numbers** — `report:data`. For each project look at `active[]` (latest snapshot per post,
   window day), `first_insights[]`, `expired[]` and the computed `observations[]` / `what_worked[]`.

6. **Write your observations** — 2–5 short bullets per project that the computed ones do not already
   say: what the best post has in common (hook shape, pillar, length, media), what underperformed and a
   plausible reason, one concrete thing to try next. Facts only from `report:data`; no invented numbers.
   Save them as plain lines in `.archify/reports/<slug>-<date>.txt`, then
   `report:daily --project <slug> --observations .archify/reports/<slug>-<date>.txt`
   (projects with no posts in the window: run `report:daily --project <slug>` without a file).

7. **End** — `run:end --run <id> --kind daily --summary '{"insights_fetched":N,"videos_deleted":N,"errors":[…]}'`.

8. **Report** in 3–5 lines: snapshots stored, videos expired, the one-line headline per project
   (best post + views), and every error. The operator reads the full report on the Report page.
