# focus-backend

Minimal personal reminder backend: save a weekly timetable, save a web push
subscription, and check/send due-task notifications via `web-push`. Storage
is a single `db.json` file (no real database).

## Running locally

```bash
npm install
cp .env.example .env   # optional, defaults work out of the box
npm start
```

The server listens on `http://localhost:3000` by default. On first run it
generates VAPID keys and saves them into `db.json` — they're also printed to
the console so you can copy them if needed. Keep the private key secret.

### Endpoints

- `GET /api/vapid-public-key` — public key for the frontend's `pushManager.subscribe()`
- `POST /api/timetable` — body `{ timetable: [{ day: "Monday", time: "14:30", task: "Study" }] }`
- `GET /api/timetable`
- `POST /api/subscribe` — body is the raw `PushSubscription` object from the browser
- `POST /check-and-notify` — checks for a task matching the current day + minute and pushes a notification if found

### Triggering `/check-and-notify`

This server does not run its own scheduler. Point an external cron service
(cron-job.org, GitHub Actions scheduled workflow, Render/Railway cron, etc.)
at `POST https://your-deployed-url/check-and-notify` once a minute.

## Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `PORT` | No | `3000` | Port the Express server listens on. Most hosts (Render, Railway, Heroku, etc.) inject this automatically — leave it unset in that case and their value will be used. |

There are no other required environment variables. VAPID keys, the saved
timetable, and the push subscription all live in `db.json`, which is created
automatically on first run.

## Deployment notes

- **Persist `db.json` across deploys/restarts.** It holds your VAPID keys, timetable,
  and push subscription. If your host wipes the filesystem on every deploy
  (common on free tiers of some PaaS providers), either:
  - use a persistent disk/volume for the project directory, or
  - back up `db.json` and restore it after each deploy.

  If `db.json` is lost, the server will silently generate a **new** VAPID key
  pair on next boot, which invalidates every push subscription saved by the
  frontend (users would need to re-subscribe).
- `db.json` and `.env` are git-ignored — don't commit them, they can contain
  the VAPID private key and subscription details.
- Set `PORT` only if your host requires a specific fixed port; most platforms
  set it for you.
