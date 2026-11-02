---
name: agent-cycle
description: The hourly run of the Instagram Marketing Agent. Use when the hourly scheduled task fires, when asked to "run the cycle" / "run the agent", or to process the board once. Publishes due posts, renders approved topics, writes scripts for pending topics, logs the run.
---

# Agent cycle (hourly)

Scheduled by launchd on this Mac (`scripts/run-cycle.sh hourly` → Claude Code `claude -p` → this skill,
at the interval set on the Logs page, default every hour). It also runs by hand with `/agent-cycle`. In the scheduled run nobody is watching:
never ask the operator here — questions about a topic go through `topic:ask`; anything else is logged
as an error and the run continues. Hard limit: the runner kills Claude after 55 min, so stop starting
new renders once 40 min have passed and finish with `run:end`.

Run from the project root. Every command is `npm run ima --silent -- <command>` and prints JSON.
Keep a tally for the summary: `scripts_written`, `questions_asked`, `reels_rendered`, `posts_published`, `comments_answered`, `errors[]`.
A failure in one topic is logged and never stops the run (R6).

1. **Start** — `run:start --kind hourly`.
   `skipped: true` → another run holds the lock; stop and report "skipped".
   Note the `runId`. After each step append one line: `run:log --run <id> "<what happened>"`.
   **Focus run:** when the result has a non-empty `focusTopics` list (the operator pressed "Run now" on
   specific cards), do ONLY those topics and skip steps 2–4: for each focus topic by `status` —
   `pending` → script-writer skill with `topics:next --topic <id>` (write, save, or `topic:ask`);
   `approved` / `failed` → reel-composer skill with `reel:produce-db --topic <id>`;
   `script_ready` / `needs_discussion` → nothing (log "waiting for the operator");
   `rendered` / `scheduled` → `post:publish-due --topic <id>` (publishes if due).
   Then go to step 5 with the tally and say in the report that this was a focus run.

2. **Publish due posts** — `post:publish-due`. The JSON has `published[]` (count them in `posts_published`),
   `missed[]` (posts more than 3 h late, now back in Rendered with reason missed_slot — mention each title in
   the report; the alert goes out automatically) and `errors[]` (copy into `errors`). "Instagram is not
   connected" is an error only if `published`/`missed`/`errors` show due posts; otherwise it is just empty.

2b. **Insights due** — `analytics:fetch` (cheap: only posts that crossed 24 h since the last check, one
   snapshot per day). Add `fetched.length` to `insights_fetched`; errors → `errors`.

2c. **Comment automation** — `comments:auto-reply` (only posts whose Publish popup has "Auto-reply to
   comments" on; fetches new comments, replies publicly or sends the DM / follow-first message as
   configured per post). Add `replied + dms_sent + follow_ups_sent` to `comments_answered`; `errors[]` →
   `errors`. Never write reply text yourself here — the operator's templates are the only wording used.
   Then `webhook:handle --pending` (E9 catch-up: Meta webhook deliveries the dashboard route stored but
   could not hand off, e.g. the dashboard was closed); add its counts the same way.

3. **Render approved topics** — follow the **reel-composer** skill (`topics:approved` →
   `reel:produce-db --topic <id>` per topic, 2–6 min each; repairs compositions when the validator
   complains). Count `reels_rendered`; failures go to `errors` with the topic title.
   After a render the result says `status: "scheduled"` + `publish_at` when auto-upload is on (the slot
   was picked automatically) or `status: "rendered"` when the operator has to press Publish — report which.

3b. **Pending themes** — `theme:pending`; for each, follow the **theme-from-video** skill
   (analyse → write prompt → `theme:save`). Count them in `themes_written`.

4. **Write scripts** — follow the **script-writer** skill exactly (it calls `topics:next`, writes
   and saves scripts, asks questions). Count `scripts_written` and `questions_asked`.

5. **End** — `run:end --run <id> --kind hourly --summary '<json tally>'`
   (add `--error "<text>"` if the run itself broke, e.g. the database was unreachable).
   Status is derived: errors with work → `partial`, only errors → `failed`, else `success`.

6. **Report** in 3–6 lines: what was published, rendered, written, asked, and every error with its topic.
   If anything failed or a question was asked, say so first.
   Alerts are sent automatically after the run by `ima alerts:send` (macOS notification + optional push
   webhook, once per failed/partial run, question and missed slot) — do not send notifications yourself.
