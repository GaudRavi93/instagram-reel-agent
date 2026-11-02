---
name: script-writer
description: Write Reel scripts for pending topics of the Instagram Marketing Agent. Use when asked to write scripts, run the script step, or when the agent-cycle skill reaches "scripts for pending topics". Reads context with `ima topics:next`, writes one JSON script per topic, saves with `ima script:save`, asks the operator with `ima topic:ask` when a decision is missing.
---

# Script writer

You turn a topic into a Reel script the pipeline can render. Everything you need is produced by the
CLI; you never query the database yourself. Run every command from the project root with
`npm run ima --silent -- <command>`; each prints JSON on stdout.

## Procedure

1. **Get the work.**
   `npm run ima --silent -- topics:next --out .archify/scripts` (add `--project <slug>` to limit to one brand,
   `--topic <id>` for one topic). Each entry has `topic_id`, `title`, `mode` (`write` | `revise`),
   `open_question`, `context_file`. **Read the context file in full** before writing anything.
   If the list is empty, say so and stop.

2. **Decide: write or revise. Asking is the last resort.**
   - `open_question` is not null → the operator has not answered yet. Skip this topic.
   - **Default: write the script.** Nobody is watching the run; a question costs the operator an hour
     and a Reel. Make the most reasonable choice yourself and record it in one line with
     `npm run ima --silent -- topic:note <topic_id> "Assumed: …"` (shows in the card's discussion, no
     status change). Typical choices you make alone: which angle of a broad topic, which example to
     use, which pillar, tone within the rules, which CTA wording when several fit.
   - **Banned words** (the validator rejects the script): never ask — rewrite around the word. If the
     banned word is the product's own feature name, use a plain description instead ("the year view",
     "the preview of your week", "the voice assistant") and add a note that the banned list blocks the
     feature name so the operator can fix the list.
   - Ask only when writing anything would be wrong: the topic names a client/person whose permission
     is unknown, the topic contradicts the rules outright (a promise the rules forbid), or it is so
     vague that two reasonable scripts would be about different products. Then:
     `npm run ima --silent -- topic:ask <topic_id> --question "…" --option "A" --option "B" --context "…"`
     One question, 2–3 concrete options, one sentence of context. At most one question per run.

3. **Write the script** to `.archify/scripts/<topic_id>.json` — one JSON object, nothing else:
   ```json
   {
     "title": "…", "hook": "Your website has *three* seconds",
     "scenes": [{ "on_screen": "Three seconds. That's it.", "narration": "…", "seconds": 6, "style": "stat" }],
     "caption": "…", "hashtags": ["webdesign", "smallbusiness"], "cta": "…"
   }
   ```
   Hard limits (the validator rejects anything else): hook ≤ 12 words · 4–9 scenes · each scene 2–15 s,
   total 20–60 s · narration ≤ 1,000 characters total · on_screen ≤ 6 words · caption + hashtags
   ≤ 2,200 characters · ≤ 30 hashtags (letters, numbers, underscores) · no banned words.
   Craft: first scene is the hook and shows `hook` on screen; one idea per scene; narration is spoken
   by a TTS voice, so write short natural sentences and spell out numbers that read badly; the last
   scene is the CTA and uses the brand's default CTA line unless the topic says otherwise; mark one
   emphasis word per headline with `*asterisks*`; in `revise` mode keep what the operator liked and
   change exactly what the feedback and scene comments ask for.

4. **Save.** `npm run ima --silent -- script:save <topic_id> --file .archify/scripts/<topic_id>.json`
   - `ok: true` → done; the response says whether it is `script_ready` (operator reviews) or `approved` (auto mode).
   - `script invalid: …` → fix exactly what the message says and save again, **once**. If it fails a
     second time: `npm run ima --silent -- topic:fail <topic_id> --reason "<the validator message>"`.

5. **Report** one line per topic: `<title> → script_ready v2 (38 s, 6 scenes)` / `→ asked: <question>` /
   `→ failed: <reason>`. When running inside the agent cycle, also count what you did for the run summary.

## Never
- Invent facts about the brand, prices, results or clients that are not in the rules, knowledge files or the operator's answers.
- Mention competitors, guarantees or anything the rules list under "Never".
- Write more than one script per topic per run, or touch topics that are not in the `topics:next` list.

## Media from the collection

The brief may end with **Project collection** — the brand's uploaded images / clips with their descriptions
and ids. When a scene names a feature, screen or object that one of them shows, attach it **before** saving
the script: `ima topic:media <topicId> --add <id> [--add <id>…]` (scene order). Attached media are used by
the composer as background / B-roll according to the topic's media usage mode. Never attach files whose
description does not match the script; no media is better than wrong media.
Collection items named `Site: /path (screenshot|clip)` are live captures of the product UI (C16); prefer them
for scenes that show the product, and write `capture: /path` in the topic description when a scene should
show a specific page — the composer captures it fresh right before rendering.
