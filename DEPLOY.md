# Bumper Blitz — Free Production Deployment Guide (Vercel + Render)

Because the multiplayer game server keeps stateful rooms and 60 Hz physics loops over persistent **Socket.IO (`wss://`)** connections, deploy the two halves separately:

- **Static Client (`client/`)** → **Vercel Free Tier** (`vercel.json`)
- **WebSocket Game Server (`server/`)** → **Render Free Web Service** (`render.yaml`)

> Total cost: **\$0/month**, no credit card required.

---

## Step 1 — Push the Repository to GitHub

From `bumper-blitz/`:

```bash
git init
git add .
git commit -m "Ready Bumper Blitz for Vercel + Render deployment"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/bumper-blitz.git
git push -u origin main
```

---

## Step 2 — Deploy the WebSocket Game Server on Render (Free)

1. Sign in at [render.com](https://render.com) with GitHub.
2. Click **New + → Blueprint** (uses [`render.yaml`](./render.yaml) automatically) and select your `bumper-blitz` repository — **or** create a **Web Service** manually with:
   - **Runtime:** `Node`
   - **Plan:** `Free`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
   - **Environment Variables:**
     - `NODE_ENV` = `production`
     - `CLIENT_ORIGIN` = `https://*.vercel.app`
3. Wait ~1–2 minutes for the deploy to finish, then copy your Render server URL (for example: `https://bumper-blitz-server.onrender.com`).
4. Verify the server is live by opening:
   `https://bumper-blitz-server.onrender.com/health`
   Expected JSON: `{"ok":true,"rooms":0,"maxPlayersPerRoom":10}`.

*(Note: Render's free tier spins down after 15 minutes with zero active players and wakes in ~25–45 seconds when the first player opens the site.)*

---

## Step 3 — Deploy the Client on Vercel (Free)

### Option A — Vercel CLI (Recommended)

Install the Vercel CLI if needed and deploy from the repo root (`vercel.json` sets the workspace build command and `client/dist` output automatically):

```bash
npm i -g vercel
vercel login
vercel link
vercel env add VITE_SERVER_URL production
# Paste your Render URL when prompted, e.g. https://bumper-blitz-server.onrender.com
vercel --prod
```

### Option B — Vercel Dashboard

1. Sign in at [vercel.com](https://vercel.com) → **Add New… → Project** → import your GitHub repo.
2. Vercel auto-detects [`vercel.json`](./vercel.json) (`buildCommand: npm run build:client`, `outputDirectory: client/dist`).
3. Under **Environment Variables**, add:
   - **Name:** `VITE_SERVER_URL`
   - **Value:** `https://bumper-blitz-server.onrender.com` *(your actual Render URL, no trailing slash needed)*
4. Click **Deploy**.

---

## Step 4 — Lock Down CORS & Verify Live `wss://` Multiplayer

1. Once Vercel gives you your exact production URL (e.g. `https://bumper-blitz.vercel.app`), optionally update `CLIENT_ORIGIN` on Render from `https://*.vercel.app` to:
   ```text
   https://bumper-blitz.vercel.app
   ```
   (Render automatically restarts with the updated CORS rule.)
2. Open your Vercel URL in two browser windows:
   - Wait for the top-right status badge to turn **`Server Online`** (green).
   - Click **Play & Lobby → Create Private Room**, copy the invite link (`?room=CODE`), open it in the second tab, ready up both karts, and verify live `wss://` movement, weapons, Loot Chests, and leaderboard sync.
