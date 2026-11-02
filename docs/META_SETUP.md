# Meta / Instagram setup (E6)

What the agent needs: a **Meta app** with Instagram publishing permissions and a **professional Instagram
account** (Business or Creator). Two ways to log in — pick the one that matches your Meta app; the code
detects it from `.env` (`IG_AUTH_MODE`, or automatically: *facebook* when `FB_PAGE_ID` / `FB_APP_ID` is set).

| | **Facebook Login** (Page-linked) | **Instagram Login** (no Page) |
|---|---|---|
| Instagram account | linked to a Facebook Page | stand-alone professional account |
| App products | Facebook Login + Instagram Graph API | Instagram API with Instagram Login |
| Token host | `graph.facebook.com` | `graph.instagram.com` |
| `.env` | `FB_APP_ID`, `FB_APP_SECRET`, `FB_PAGE_ID` (+ optional `GRAPH_API_VERSION`) | `IG_APP_ID`, `IG_APP_SECRET` |
| Token life | 60 days, renewed by re-exchange | 60 days, renewed by refresh |

Either way the token ends up **encrypted in the `projects` row** (`IG_TOKEN_KEY`, AES-256-GCM); the hourly run
renews it when it has under 7 days left and alerts you if that fails.

## 1. Meta app (once)

1. <https://developers.facebook.com/apps> → **Create app** → use case *Other* → type **Business**.
2. **App settings → Basic**: note **App ID** and **App secret** (Show). Add a privacy-policy URL (any page of
   your site) — required to leave Development mode later, not for testing.
3. Add products:
   - Facebook-login path: **Facebook Login** *and* **Instagram Graph API**.
   - Instagram-login path: **Instagram** → *API setup with Instagram login*.
4. **App roles → Roles**: add the Facebook/Instagram account you will post with as **Admin** or **Tester**
   (Development-mode apps work only for these roles — no App Review needed).
5. **Facebook Login → Settings → Valid OAuth Redirect URIs**: add
   `http://localhost:3000/api/instagram/callback` (http on localhost is accepted in Development mode).
   Instagram-login path: *Instagram → API setup → Business login settings → Redirect URIs*, same value.
   If Meta refuses `http://localhost`, expose the dashboard over https (ngrok / Vercel) and put that URL in
   `IG_REDIRECT_URI` and in the app.

## 2. Instagram account

- Instagram app → Settings → *Account type and tools* → **Switch to professional account** (Business or Creator).
- Facebook-login path only: link it to a Facebook Page — Page → *Settings → Linked accounts → Instagram*.
  Note the **Page ID** (Page → About, or *Meta Business Suite → Settings → Pages*) → `FB_PAGE_ID`.

## 3. `.env`

```
# Facebook-login path (Page-linked account)
FB_APP_ID=…
FB_APP_SECRET=…
FB_PAGE_ID=…
GRAPH_API_VERSION=v22.0          # or newer
IG_REDIRECT_URI=http://localhost:3000/api/instagram/callback
IG_TOKEN_KEY=…                   # openssl rand -base64 32

# Instagram-login path instead:
# IG_APP_ID=…  IG_APP_SECRET=…  IG_REDIRECT_URI=…  IG_TOKEN_KEY=…
```

Restart `npm run dev` after editing `.env`. `npm run doctor` shows `ig_auth_mode`.

## 4. Connect the account

**A. From the dashboard (normal way)** — Project settings → Instagram → **Connect Instagram** → approve in the
Meta dialog (tick the Page on the facebook path) → you land back on Settings as "Connected as @…".

**B. From the terminal** (when the browser flow is blocked, or you already have a token from the
[Graph API Explorer](https://developers.facebook.com/tools/explorer/)):

```bash
npm run ima -- ig:connect --project <slug> --token <user token>   # exchanges it for a 60-day token and stores it
npm run ima -- ig:status                                          # live check: ok (@username)
```

Graph API Explorer: pick your app, *User or Page* = **User token**, add permissions
`instagram_basic, instagram_content_publish, instagram_manage_insights, instagram_manage_comments, instagram_manage_messages, pages_messaging, pages_manage_metadata, pages_show_list, pages_read_engagement, business_management`
(`instagram_manage_messages` / `instagram_business_manage_messages` is only used by per-post comment automation in DM mode — public auto-replies work with the comments permission alone.)

→ **Generate Access Token** → copy it into the command above. Never paste tokens into chats or commits.

**DM mode checklist** — a connection made before these scopes were added cannot send DMs (Meta answers the Send API with a bare `500 code 1`). The hourly run detects this and marks the comments "Auto-reply failed · reconnect Instagram"; they are retried for 7 days, so:
1. Reconnect Instagram (dashboard Settings → Instagram → Connect, or `ima ig:connect`) and accept the messaging permissions in the dialog (`instagram_manage_messages` **and** `pages_messaging`; without the latter Meta answers `403 #230 Requires pages_messaging permission`).
2. In the Instagram app: Settings → Messages and story replies → Message controls → *Connected tools* → allow access to messages.
3. While the Meta app is in **Development** mode, DMs only reach accounts that have a role on the app (Roles → Testers). Live mode needs App Review for `instagram_manage_messages`.
4. With Facebook Login the agent exchanges the user token for the Page token itself (`/{page-id}?fields=access_token`); the connected user must have a role on the Page.


## 5. Test the publish path without posting

```bash
npm run ima -- post:publish-due --dry-run         # creates + polls the upload container, skips media_publish
```

Schedule a rendered Reel in the dashboard ("Publish now" or a time), then run that command: the log shows
`container <id>: FINISHED` and the topic goes back to *scheduled* with a `dry-run …` note. The next hourly run
(or **Publish now**) publishes it for real and stores `ig_media_id` + permalink. If the run dies between
"container created" and "published", the next run resumes the stored container — never a second post.

## 6. Webhooks — comments and DMs in real time (E9, optional)

Without this, comment automation runs on the hourly poll. With it, Meta pushes every comment and DM to the
dashboard and the agent answers within seconds. The dashboard (`npm start` or `npm run dev`) must be running and
reachable from the internet.

1. **Public URL.** On this Mac the simplest is a tunnel:
   `brew install cloudflared && cloudflared tunnel --url http://localhost:3000` (prints an `https://….trycloudflare.com`
   URL; a named Cloudflare tunnel or ngrok gives a stable one). The webhook path is `/api/instagram/webhook`.
2. **Verify token.** Put any random string in `.env` as `IG_WEBHOOK_VERIFY_TOKEN=` and restart the dashboard.
3. **Meta app → Webhooks** (left sidebar, "Add product" if missing) → object **Instagram** → *Edit subscription*:
   Callback URL `https://<public-host>/api/instagram/webhook`, Verify token = the value above → **Verify and save**
   (Meta sends a GET; the route answers the challenge). Then **Subscribe** to the fields `comments` and `messages`.
4. **Subscribe the account**: `npm run ima --silent -- webhook:subscribe --project <slug>`
   (Facebook Login: subscribes the Page via `/{page-id}/subscribed_apps`; Instagram Login: the IG user with
   `comments,messages`). The output lists the subscribed apps.
5. **Test**: comment on a Reel from another account → the Logs page / `webhook_events` shows the delivery and the
   Published popup shows the reply or DM tag within seconds. `npm run ima --silent -- webhook:handle --pending`
   processes anything the dashboard could not hand off.

Notes: every delivery is verified with `X-Hub-Signature-256` (app secret) and stored before it is handled, so
replays are harmless; the hourly poll is still the safety net. Development-mode apps only receive events for
accounts with a role on the app; Live mode needs App Review for `instagram_manage_comments` / `_messages`.

## Limits worth knowing

- **25 API posts per 24 h** per account (enforced per project).
- Reels: MP4 (H.264 + AAC), 9:16, 3 s – 15 min, ≤ 1 GB; the video URL must be public (`reels` bucket is).
- A Development-mode app can post only with accounts that have a role on the app. For other accounts you
  need **App Review** for `instagram_content_publish` (and `instagram_manage_insights` / `_comments`).
- Tokens: 60 days. The hourly run renews them automatically; "Reconnect" in Settings forces a new one.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `(#10) Application does not have permission` | add the permission in the login scope / Explorer; the account needs a role on the app |
| `Page … has no Instagram professional account linked` | link the IG account to the Page (step 2) |
| `no Facebook Page was granted` | re-run Connect and tick the Page in the dialog (`pages_show_list`) |
| `login state mismatch` | cookies blocked / dialog took > 10 min — start again from Settings |
| `Media ID is not available` / container `ERROR` | video not reachable or wrong codec — `ffprobe` the MP4; `reels` bucket must be public |
| `redirect_uri` rejected | the URL must match the app settings exactly (scheme, host, port, path) |
