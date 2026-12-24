# Deploying Socrates on Railway

Socrates runs as a self-hosted Next.js web app inside Docker with all state persisted to a single mounted volume (`/data`).

## 1. Create a Railway project from GitHub

1. Push this repository to GitHub.
2. In [Railway](https://railway.com), create a **New Project → Deploy from GitHub repo** and select your repository.
3. Railway automatically detects `railway.json` and builds the `Dockerfile` (multi-stage Node 22 + headless Chromium).

## 2. Attach a persistent volume

1. In your Railway service, open **Volumes → Add Volume**.
2. Set the mount path to `/data`.

All persistent state lives inside `/data`:
- Chats, knowledge graph, flashcards, study records, settings, notes, and uploaded PDFs (`LH_DATA_DIR=/data`)
- Saved API keys (`LH_AUTH_FILE=/data/auth.json`)
- Google Calendar refresh token (`/data/google-calendar.json`)

> **Note on volume permissions:** Railway mounts fresh volumes owned by `root`. The container's `docker-entrypoint.sh` automatically creates `/data`, runs `chown -R node:node /data` if started as `root`, and then drops privileges to the non-root `node` user via `runuser`.

## 3. Configure environment variables

In your Railway service **Variables**, add:

| Variable | Required | Description |
| --- | --- | --- |
| `SOCRATES_PASSWORD` | **Yes** | Password used to sign in to the hosted web UI. |
| `SOCRATES_SESSION_SECRET` | Optional | Secret for signing session cookies. Defaults to a secret derived from `SOCRATES_PASSWORD` if unset; set an explicit random string for production stability across password changes. |
| `APP_URL` | Optional | Your public HTTPS origin (e.g. `https://your-app.up.railway.app`). If unset, Socrates derives it from `x-forwarded-proto` / `x-forwarded-host`. |
| `GEMINI_API_KEY` | Optional | Your Google AI Studio Gemini API key. Can also be configured in the app under **Settings → Keys**. |

## 4. Generate a public domain and sign in

1. Under **Settings → Networking → Public Networking**, click **Generate Domain** (HTTPS is provisioned automatically).
2. Open the generated `https://...up.railway.app` URL.
3. Sign in with `SOCRATES_PASSWORD`.
4. Open **Settings** to add your Gemini API key (if not set via env var) and select your models.

## 5. Optional: Google Calendar integration

1. Go to the [Google Cloud Console](https://console.cloud.google.com/apis/credentials) and create an OAuth 2.0 Client ID of type **Web application**.
2. Under **Authorized redirect URIs**, add:
   - `https://<your-railway-domain>/api/integrations/google/callback`
   - `http://127.0.0.1:3000/api/integrations/google/callback` (if you also run locally)
3. In Socrates **Settings → Keys**, save `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`.
4. Connect Google Calendar from the **Today** page.

## 6. Updating

Every `git push` to your connected branch (e.g. `main`) triggers an automatic rebuild and redeploy on Railway. Your chats, knowledge graph, notes, flashcards, settings, and keys remain untouched on the `/data` volume.
