# apps/mobile - phone dashboard

One source, two targets (2026-12-05, user).

```
apps/mobile/
  src/head.html          <title> and font links
  src/styles.css         all CSS (tokens on :root, dark and light)
  src/markup.html        page markup
  src/app.js             the whole app; touches its host only through `P`
  src/platform/artifact.js  P for claude.ai (db, assets, mcp connectors, downloads, /_blob/ URLs)
  src/platform/web.js       P for the Vercel site (tools /api/tools, db Firestore, files R2, wake /api/wake, session setup /api/session)
  api/tools.js           Vercel function -> services/search-worker (env KIRINUKI_TOOLS_URL)
  api/wake.js            queue the request + fire the user's own Claude routine
  api/session.js         the user's routine ID/token and agent key (the pill "세션 연결" sheets)
  api/agent.js           data door for the user's routine (cloud/kedb.py), scoped by the agent key
  build.mjs              node build.mjs [artifact|web]
  vercel.json            Vercel: root directory apps/mobile, output dist/web
```

## Build and publish

- claude.ai: `node apps/mobile/build.mjs artifact`, then publish `apps/mobile/dist/artifact/index.html` to the
  dashboard artifact (url https://claude.ai/artifact/XbBfaCcT7M8C6nph2ks4mk). **Edit src/, never dist/.**
  Capabilities stay as declared: assets, db, downloads, user, mcp (Claude Code Remote: fire_trigger; Kirinuki:
  search, vods, images).
- Vercel: import the repository, set Root Directory = `apps/mobile`, env `KIRINUKI_TOOLS_URL` = the Worker MCP URL
  (with its secret path). Build = `node build.mjs web` (from vercel.json). Optional `src/config.js` (gitignored) sets
  `window.KIRINUKI_CONFIG`.

Checked 2026-12-05 (headless Chromium): artifact build without a host shows "오프라인"; with a mocked host it connects
and a search goes through `Kirinuki:search` + `images`; web build boots and shows "로그인 필요" (no db yet). Neither
was tried on a phone after the split.

## Web backend: Firebase + R2 (user 2026-12-05)

- **Firebase Auth (Google) + Firestore** for sign-in and all records. `platform/web.js` uses the compat SDK
  (10.14.1 from gstatic) because its `doc/collection/onSnapshot/exists` shape equals the artifact db, and prefixes
  every path with `users/<uid>/`. `firestore.rules` lets a user touch only their own subtree.
- **Cloudflare R2** for files. `POST /api/files {type, size, kind}` returns an id `<kind>/<uid>/<uuid>` (kind src, ref,
  pv, dl, out, mdl, etc; ids made before 2026-12-06 are `<uid>/<uuid>` and stay valid) and a 15-minute presigned PUT URL, the
  page uploads straight to R2 (Vercel bodies are capped at 4.5 MB). `/api/file?id=` checks the owner and redirects to
  a 10-minute presigned GET; the Firebase ID token rides in the `kt` cookie (Path=/api) because `<img>`/`<video>`
  cannot send headers. `DELETE /api/files?id=` removes one.
- Storage housekeeping (2026-12-06): `POST /api/sweep` (page, at most every 12 h; `kedb.py sweep`) walks every doc under
  `users/<uid>` (subcollections too), lists the uid's R2 keys under every prefix and deletes keys no doc names that are
  older than 24 h; it stores `usedBytes` in `secrets/<uid>`. The page also deletes highlight download pieces 3 days
  after `files[id].at` (`expired`, button "만료됨 · 다시 받기") and done / error requests 30 days old. The artifact build
  does the same sweep in the page with `assets.list()` over the known collections (2-day grace).
  Storage quota (2026-12-06): `limits.bytes` standard 1 GiB, pro 5 GiB. `/api/files` POST and agent putUrl reserve the
  size in `secrets/<uid>.usedBytes` (increment); when it would pass the quota the server recounts from R2 listings and
  refuses with 507 `{error: "quota", message}` if still over. Deletes through the API subtract the HEAD size; the sweep
  resets the counter to the listed total. `/api/plan` returns `used`; settings shows "저장 공간 x / N GB" (web only).
  R2 lifecycle backstop (`r2-lifecycle.json`, set in the Cloudflare dashboard): `dl/` deleted after 7 days.
- `/api/tools` and `/api/files*` verify the Firebase ID token with `jose` against Google's keys (no firebase-admin).
- Live: https://ke-m.vercel.app/ (Vercel, root apps/mobile; Firebase project ke-m-db, Google sign-in on, Firestore
  Standard in asia-northeast3 with firestore.rules). Add any new domain to Firebase Auth > Authorized domains.
- Checked 2026-12-05 with a mocked Firebase in headless Chromium: signed out -> "로그인 필요" (tap = Google popup),
  signed in -> "연결됨", listeners on users/U1/{projects,presets,requests,highlights}. APIs answer 401 to a bad token.
  Not tried against a real Firebase project or R2 bucket yet.

- **Sign-in works on the phone (user 2026-12-05).** The first try came back signed out; fixed by serving
  the auth helper from our own domain (`vercel.json` rewrite `/__/auth/*` -> ke-m-db.firebaseapp.com, `authDomain` =
  `location.host` in web.js) plus Google Cloud > Credentials > "Web client (auto created by Google Service)":
  JavaScript origin `https://ke-m.vercel.app`, redirect URI `https://ke-m.vercel.app/__/auth/handler`. "연결됨" is set
  in the projects listener's success callback, so firestore.rules allow the user's own subtree (other users' denial
  not tested).

### Setup (user steps, once)

1. Firebase console: create a project (Spark plan), enable Authentication > Google, create Firestore, add a Web app
   and note apiKey, projectId, appId. Deploy `firestore.rules`. Add the Vercel domain to Auth > Authorized domains.
2. Cloudflare: enable R2 (activation asks for a payment method even for the free tier - seen 2026-12-05),
   bucket `kirinuki-files` (APAC) exists with CORS from r2-cors.json (`wrangler r2 bucket cors set kirinuki-files
   --file r2-cors.json`; add any new site origin there). Still a user step: an R2 API token (Object Read & Write on that bucket). Old CORS note: allow
   PUT and GET from the Vercel origin with header `content-type`.
3. Vercel env: `FIREBASE_PROJECT_ID` = `ke-m-db` (the API checks tokens against it; the page config comes from
   `firebase.config.json`, public, overridable with `FIREBASE_API_KEY`/`FIREBASE_APP_ID`),
   `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `KIRINUKI_TOOLS_URL`, `SECRETS_KEY`, `PRO_EMAILS`.

## Platform contract (`P`)

| member | artifact.js | web.js |
|---|---|---|
| `init()` | `window.claude.use(...)` | Firebase sign-in state, then db/files |
| `db` | artifact db (Firestore-like) | Firestore compat under `users/<uid>/` |
| `files.upload/delete`, `fileUrl(id)` | asset store, `/_blob/<id>` | R2 via `/api/files`, `/api/file?id=<id>` |
| `save(name, blob)` | downloads capability | `<a download>` |
| `tool(name, args)` | connector "Kirinuki" | `POST /api/tools` |
| `wake({rid, kind, text, triggerId})` | connector "Claude Code Remote" fire_trigger | `POST /api/wake` (412 = no session set up -> setup sheets) |
| `pageUrl()` | artifact URL | `location` |

app.js uses only `doc(path).get/set/update/delete/onSnapshot` and `collection(path).where/orderBy/limit/onSnapshot`
(snapshots: `docs[].id/data()`, `exists`). A backend whose client has this shape (Firestore does; guess: Supabase
would need a thin wrapper) drops in without touching app.js.

## What the web build still needs (multi-user)

1. ~~Accounts and per-user data~~ and 2. ~~file storage~~: Firebase + R2 above (code done, not yet run for real).
3. ~~Waking the editor~~ (2026-12-05, user): every user makes their own Claude Code routine and
   connects it from the page (cloud/ROUTINE.md). The server keeps routine ID/token and the hash of the user's agent
   key in server-only Firestore (`secrets`, `agentKeys`, `queue`). The routine token is stored sealed (AES-256-GCM,
   `v1:` prefix, key = SHA-256 of Vercel env `SECRETS_KEY`, at least 32 characters; lib/seal.js). Plain tokens saved
   before 2026-12-06 are sealed the next time they are used. Without the env, saving a routine fails (fail closed). Vercel env: FIREBASE_SERVICE_ACCOUNT. The routine
   fire API is experimental (not verified end to end yet). The routine checks out the repository, so it must be public
   (user plans to make it public after cleanup).
4. **Abuse limits** on /api/tools (sign-in check, rate limit) - the Worker URL itself stays secret on the server.
