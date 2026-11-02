# DFD — Instagram Marketing Agent

Version 0.4 · 2026-10-28 · Stack: Next.js + Supabase · aligned to the Design canvas · See [SRS.md](./SRS.md), [TECH_STACK.md](./TECH_STACK.md)

Shapes: rectangle = external actor · rounded box = process · cylinder = data store · arrow = data flow.
(Mermaid — renders on GitHub and in VS Code.)

## Level 0 — Context

```mermaid
flowchart LR
    OP[Operator]
    SCHED[launchd job<br/>→ Claude Code CLI]
    EL[ElevenLabs]
    IG[Instagram API]

    IMA((Instagram<br/>Marketing Agent))

    OP -->|projects, topics,<br/>approvals, settings| IMA
    IMA -->|board, scripts, videos,<br/>reports| OP
    SCHED -->|hourly tick<br/>daily tick| IMA
    IMA -->|narration text| EL
    EL -->|audio + timestamps| IMA
    IMA -->|publish reel, read insights,<br/>manage comments| IG
    IG -->|media id, metrics,<br/>comments| IMA
```

## Level 1 — Main processes

```mermaid
flowchart TB
    OP[Operator]
    SCHED[Scheduled Tasks<br/>on the Mac]
    EL[ElevenLabs]
    IG[Instagram API]

    P1(1 Dashboard<br/>Next.js)
    P2(2 Write Script<br/>Claude)
    P3(3 Approve)
    P4(4 Produce Reel<br/>ElevenLabs + HyperFrames)
    P5(5 Publish / Schedule)
    P6(6 Fetch & Store Post Data<br/>24 h after post, then daily ≤ 7 d)
    P7(7 Daily Report)
    P8(8 Cleanup<br/>delete video 7 d after post)

    DB[(Supabase Postgres · 13 tables<br/>projects · themes · topics · discussion<br/>media · knowledge · insights · comments<br/>runs · run requests · daily reports)]
    ST[(Supabase Storage<br/>reels: public, 7-day · uploads: private)]
    FS[(Local folder<br/>videos · reports)]

    OP <-->|manage projects & topics,<br/>approve, view results| P1
    P1 <-->|read / write| DB
    P1 -->|video preview| ST

    SCHED -->|hourly| P2
    SCHED -->|hourly| P4
    SCHED -->|hourly| P5
    SCHED -->|daily| P6
    SCHED -->|daily| P7

    DB -->|pending topic + rules, instructions,<br/>knowledge, learned notes, reference video| P2
    P2 -->|question, status needs_discussion| DB
    P2 -->|script json| DB
    DB -->|approval mode| P3
    P2 --> P3
    P3 -->|approved / script_ready| DB

    DB -->|approved script, theme prompt,<br/>video instructions, media, voice| P4
    P4 -->|narration text| EL
    EL -->|mp3 + timestamps| P4
    P4 -->|mp4 + cover| FS
    P4 -->|mp4 + cover| ST
    P4 -->|reel record, status rendered| DB

    DB -->|posts due: publish_at reached,<br/>auto-upload, ig token| P5
    ST -->|public video url| P5
    P5 -->|create container,<br/>publish| IG
    IG -->|media id, permalink| P5
    P5 -->|post status| DB

    SCHED -->|daily| P8
    DB -->|published posts with<br/>video not yet deleted| P6
    P6 -->|insights, comments| IG
    IG -->|metrics, comments| P6
    P6 -->|snapshot rows, comments| DB
    DB -->|snapshots| P7
    P7 -->|daily_reports row| DB
    P7 -->|report.md copy| FS
    DB -->|posts published over 7 days ago| P8
    P8 -->|delete mp4 + cover| ST
    P8 -->|delete mp4 + cover| FS
    P8 -->|status expired,<br/>video_deleted_at| DB
```

## Level 2 — Produce Reel (process 4)

```mermaid
flowchart LR
    DB[(Supabase)]
    EL[ElevenLabs]
    FS[(Local folder)]
    ST[(Storage)]

    A(4.1 Narration<br/>per scene)
    B(4.2 Subtitles<br/>from timestamps)
    C(4.3 Timeline<br/>scene start/length)
    D(4.4 Fill theme template<br/>Claude · then validate)
    E(4.5 Preview 3 s, then<br/>render MP4)
    F(4.6 Mix audio +<br/>cover · ffmpeg)
    G(4.7 Save + upload<br/>+ validate)

    DB -->|script, voice,<br/>colours, theme template| A
    A -->|text| EL
    EL -->|mp3 + timestamps| A
    A --> B --> C --> D --> E --> F --> G
    G -->|mp4, jpg| FS
    G -->|mp4, jpg| ST
    G -->|reel record,<br/>status rendered / failed| DB
```

## Level 2 — Publish (process 5)

```mermaid
flowchart LR
    DB[(Supabase)]
    ST[(Storage)]
    IG[Instagram API]

    A(5.1 Schedule rendered reel at<br/>topic publish_at, if auto-upload on)
    B(5.2 Pick posts due<br/>publish_at <= now, < 3 h late<br/>else missed_slot + alert)
    C(5.3 Create reel container<br/>video_url + caption · store id)
    D(5.4 Poll until FINISHED<br/>retry resumes stored container)
    E(5.5 Publish + record)

    DB -->|rendered topics, publish_at,<br/>default slots, max/day| A
    A -->|post scheduled| DB
    DB -->|scheduled posts| B
    B --> C
    ST -->|public url| C
    DB -->|caption, hashtags, token| C
    C -->|POST /media| IG
    IG -->|container id| D
    D -->|GET status| IG
    D --> E
    E -->|POST /media_publish| IG
    IG -->|media id, permalink| E
    E -->|published / failed| DB
```

## Hourly cycle — step by step

```mermaid
sequenceDiagram
    autonumber
    participant T as Scheduled Task
    participant C as Claude
    participant A as agent scripts (ima)
    participant S as Supabase
    participant X as ElevenLabs / HyperFrames
    participant I as Instagram

    T->>C: hourly tick → run /agent-cycle skill
    C->>A: ima run:start
    A->>S: hourly lock + run_log + consume run_requests
    C->>A: ima post:publish-due
    A->>S: posts where publish_at <= now (< 3 h late)
    A->>I: container → poll → publish
    A->>S: published / failed
    C->>A: ima reel:produce (approved topics, max 1)
    A->>X: TTS, subtitles, fill template, validate, preview, render, mix
    A->>S: reel saved + uploaded, status rendered (+ scheduled if auto-upload)
    C->>A: ima topics:next (pending, max 3, priority + deadline order)
    A-->>C: topics + brand memory
    C->>C: write scripts
    C->>A: ima script:save
    A->>S: validate, store, approved (auto) or script_ready (manual)
    C->>A: ima run:end
    A->>S: summary, unlock
    A-->>T: push alert on failed / partial / question / missed_slot
```

## Daily cycle — step by step

```mermaid
sequenceDiagram
    autonumber
    participant T as Scheduled Task (daily)
    participant C as Claude
    participant A as agent scripts (ima)
    participant S as Supabase
    participant I as Instagram
    participant F as Local folder

    T->>C: daily tick (08:30 IST) → run /daily-analytics skill
    C->>A: ima analytics:fetch
    A->>S: posts published ≥ 24 h ago with video not deleted
    A->>I: insights + comments per post
    A->>S: insert post_insights row, upsert post_comments
    C->>A: ima cleanup:expired
    A->>S: posts published > 7 days ago
    A->>S: delete mp4 + cover from Storage
    A->>F: delete local mp4 + cover (unless keep_local_video)
    A->>S: status expired, video_deleted_at
    C->>A: ima report:daily
    A->>S: read snapshots
    C->>C: write observations
    A->>S: insert daily_reports row
    A->>F: projects/<slug>/reports/YYYY-MM-DD.md (copy)
```

## Data flows — what travels where
| Flow | Content |
|---|---|
| Script | `{title, hook, scenes[{on_screen, narration, style}], caption, hashtags[], cta}` |
| Narration | text → mp3 + character timestamps |
| Subtitles | word groups with start/end → on-screen captions + `.srt` |
| Composition | Theme template filled by Claude: `#stage` 1080×1920, `.clip` per scene with `data-start`/`data-duration`, GSAP timelines; validated (clips = scenes, durations = timeline, no external assets) before render |
| Reel | `<topic>.mp4` (H.264/AAC, 30 fps) + cover `.jpg`, local path + Storage public URL |
| Publish | `media_type=REELS`, `video_url`, `caption`, `share_to_feed`, cover → media id + permalink |
| Topic | title, description, priority (orders the queue), theme, media + usage mode, **publish_at** (auto-post time once the video exists; 3 h grace window) |
| Insights snapshot (stored) | per post: views, reach, likes, comments, shares, saves, total interactions, avg/total watch time, captured_at — first at 24 h, then daily until the video is deleted |
| Comments (stored) | per post: ig comment id, username, text, time, hidden, replied |
| Cleanup | 7 days after publishing: delete mp4 + cover from Storage and local folder, status `expired`, stop fetching |
| Report | `daily_reports` row (+ Markdown copy): new posts, current totals, 24 h deltas, top performers, observations |
| Run request | dashboard "Run at next tick" → `run_requests` row → consumed by the next scheduled run |
| Alert | push / banner / e-mail: failed or partial run, new question, missed_slot, no run in > 2 h |
