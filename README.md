# Krikbuzz Live — AI-Powered Real-Time Cricket Match Centre

Krikbuzz Live is a production-quality, full-stack real-time cricket match centre built with **React + Vite + Tailwind CSS**, **Node.js + Express + Socket.IO**, **MongoDB + Mongoose**, **Redis-ready pub/sub**, and **Google Gemini AI** with deterministic fallbacks.

---

## Features Implemented

- **Authentication & Role-Based Access Control (M1)**
  - Signup (`FAN` role enforced on backend), Login, JWT auth, bcryptjs password hashing, persistent login, logout, and protected API routes.
  - Strict backend `ADMIN` authorization on `/api/matches/:id/simulate` and `/api/admin/*`.
  - Secure admin seeding via `backend/src/scripts/seedAdmin.js` (credentials come strictly from `.env`).
- **Live Cricket Match Engine & Persistent Simulator (M2)**
  - Always-live demo match (`matchId: "demo"`) delivering a realistic ball every **3 seconds** independently of connected users.
  - Accurate cricket rules: legal vs. illegal deliveries, wides, no-balls, byes/leg-byes, wickets, fall of wickets, strike rotation, bowler rotation, cricket overs notation (e.g., `4.3`), run rate, and innings transitions.
  - Every delivery stored in MongoDB with a unique monotonically incrementing `seq` **before** broadcasting.
  - Scorecard calculated strictly from stored `Ball` records.
  - Resumes persisted state across server restarts without resetting score or sequence numbers.
- **Real-Time WebSocket & Reconnection Replay (M3)**
  - Socket.IO endpoint at `/ws?matchId=<id>&since=<seq>` with match-specific rooms.
  - Sequence-based replay fetches all missed balls (`seq > since`) from MongoDB in ascending order on reconnect.
  - Frontend deduplicates by `seq`, guaranteeing zero duplicate or lost deliveries.
  - Tested with **50 concurrent WebSocket clients** receiving live balls within 1 second.
  - Optional **Redis pub/sub adapter** enabled automatically when `REDIS_URL` is configured.
- **Over Predictions & Live Leaderboard (M4)**
  - Predict next-over total runs (`0-5`, `6-10`, `11+`) before an over starts.
  - Locked once any ball of that over is bowled; duplicate predictions rejected (`409`).
  - Idempotent single-time scoring after over completion: **10 pts** exact, **3 pts** adjacent, **0 pts** miss.
  - Live leaderboard aggregated from MongoDB showing rank, name, total points, exact hits, and total predictions.
- **Moderated Real-Time Fan Chat (M5)**
  - Instant Socket.IO chat stored in MongoDB.
  - Sliding-window rate limiter: max **5 messages per user in 10 seconds** (`HTTP 429`).
  - AI + deterministic toxicity moderation rejects abusive messages with **`HTTP 422`**, logs them for admin review, and **never broadcasts** them.
- **Google Gemini AI Integration (M6)**
  - **Ball-by-ball commentary**: short, stat-accurate line generated asynchronously after each delivery (never blocks live feed; deterministic fallback always present).
  - **Ask the Match**: structured match context built directly from MongoDB before calling Gemini (never invents stats; explicitly reports unavailable data). Includes optional voice input in the browser.
  - **Innings Summary**: concise summary with 3 key highlights when an innings concludes.
- **AI-Powered Live Win Probability**
  - Deterministic, cricket-aware win probability engine (`T20`, `ODI`, `Test`, `Super Over`) always summing to **100%**.
  - Accounts for score, wickets, overs completed/remaining, CRR, RRR, target, wickets in hand, recent batting/bowling momentum, and partnership runs.
  - Handles Powerplay, Middle Overs, Death Overs, Innings Break, Completed/Tied matches, Super Overs, and missing data gracefully.
  - Real-time Socket.IO `win_probability` updates, smooth animated probability bar, team crests, Recharts trend chart, and deduplicated MongoDB snapshot history (`winprobabilities`).
  - Optional Gemini natural-language insight strictly explaining pre-calculated percentages (never invents probabilities).
- **2027 Cricket Fixtures & Live Calendar System (`/fixtures`)**
  - Provider-agnostic ingestion layer ([official2027Provider.js](./backend/src/services/providers/official2027Provider.js) + [cricketDataProvider.js](./backend/src/services/providers/cricketDataProvider.js)) covering international Men's & Women's cricket, ICC tournaments, franchise leagues, and domestic competitions.
  - Strict data integrity: **zero fabricated fixtures, players, or fake live scores**; unannounced schedules explicitly flagged `PENDING`, unconfirmed clock times display `Time TBC`, and official placeholders (`Qualifier A`, `Qualifier B`, `TBD`) are marked until confirmed.
  - Full UTC storage converted accurately to **`Asia/Kolkata` (IST)** for display and daily filtering (`Today`, `Tomorrow`, `Upcoming`, `Live`, `Completed`, `Full Calendar`, `2027 Competitions`).
  - Verified status transitions (`UPCOMING`, `LIVE`, `INNINGS_BREAK`, `STUMPS`, `DELAYED`, `INTERRUPTED`, `COMPLETED`, `ABANDONED`, `POSTPONED`, `CANCELLED`) — never auto-promotes `UPCOMING` to `LIVE` based on clock time.
  - Redis-backed distributed sync lock (`SyncLockManager`) with safe in-memory fallback, exponential backoff retry, idempotent upserts (`dedupeKey` + `{ sourceId, providerFixtureId }`), and live Socket.IO broadcasts (`fixture_update`, `fixtures_synced`).
  - Strict **Demo Simulator Isolation**: real-world fixtures can never be targeted by the simulator (`HTTP 403`), and demo cards display an explicit `DEMO` badge.
  - Admin **Fixtures & Sync Management** panel with manual sync triggers, provider coverage status (no secrets exposed), pending competition overview, and audit-logged fixture corrections.
- **Bonus & Product Quality (M7)**
  - Responsive mobile-first dark-navy/live-green sports dashboard.
  - Interactive runs-per-over bar chart (Recharts) highlighting wicket overs.
  - Browser wicket push notifications toggle.
  - PWA manifest, service worker, and offline scoreboard caching.
  - Full **Admin Dashboard** (users, matches, simulator start/pause/step/reset, moderation logs).

---

## Project Structure

```text
Krikbuzz-Live/
├── backend/
│   ├── src/
│   │   ├── config/          # env.js, db.js
│   │   ├── models/          # User, Match, Ball, Prediction, Chat
│   │   ├── middleware/      # auth.js, rateLimit.js, errorHandler.js
│   │   ├── services/        # matchData, scoringEngine, simulator, predictionService, chatService, aiService
│   │   ├── sockets/         # wsServer.js (Socket.IO /ws + Redis adapter)
│   │   ├── controllers/     # auth, match, prediction, chat, ai, admin
│   │   ├── routes/          # health, auth, match, admin
│   │   ├── scripts/         # seedAdmin.js
│   │   ├── app.js
│   │   └── server.js
│   ├── tests/               # scoringEngine, predictions, api, ws (50 clients + replay)
│   ├── .env.example
│   └── package.json
├── frontend/
│   ├── public/              # favicon.svg, manifest.json, sw.js
│   ├── src/
│   │   ├── api/             # client.js (Axios)
│   │   ├── context/         # AuthContext.jsx, MatchContext.jsx
│   │   ├── components/      # Navbar, Layout, ScoreboardBanner, MatchCard, CommentaryFeed, OverRunChart, etc.
│   │   ├── pages/           # Home, LiveMatch, Scorecard, Predictions, Leaderboard, FanChat, AskMatch, Login, Signup, AdminDashboard
│   │   ├── utils/           # format.js
│   │   ├── App.jsx
│   │   ├── main.jsx
│   │   └── index.css
│   ├── .env.example
│   └── package.json
├── .gitignore
├── package.json
└── README.md
```

---

## Quick Start

### 1. Prerequisites
- Node.js `v18+` (tested on `v24.13.0`)
- MongoDB running locally (or MongoDB Atlas URI)
- Optional: Redis (for multi-instance Socket.IO scaling)
- Optional: Google Gemini API key (deterministic fallbacks work automatically without a key)

### 2. Install Dependencies
```bash
npm run install:all
```

### 3. Configure Environment Variables
Copy `.env.example` to `.env` in both `backend/` and `frontend/`:

**`backend/.env`:**
```env
PORT=5000
NODE_ENV=development
MONGODB_URI=mongodb://127.0.0.1:27017/krikbuzz_live
JWT_SECRET=replace_with_strong_random_secret
JWT_EXPIRES_IN=7d
CORS_ORIGIN=http://localhost:5173
REDIS_URL=
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.1-flash-lite
SIMULATOR_ENABLED=true
SIMULATOR_INTERVAL_MS=3000
ADMIN_NAME=Match Admin
ADMIN_EMAIL=admin@krikbuzz.live
ADMIN_PASSWORD=ChangeMeAdmin123!
```

**`frontend/.env`:**
```env
VITE_API_URL=http://localhost:5000
VITE_WS_URL=http://localhost:5000
```

### 4. Seed Admin Account
```bash
npm run seed:admin
```

### 5. Run Backend & Frontend
```bash
# Terminal 1 — starts API + Socket.IO + always-live demo simulator
npm run dev:backend

# Terminal 2 — starts React Vite dev server on http://localhost:5173
npm run dev:frontend
```

### 6. Run Automated Tests & Integration Check
Ensure MongoDB is running on `127.0.0.1:27017` (or set `TEST_MONGODB_URI`):
```bash
# Run all unit, integration, WebSocket, AI fallback, and Redis adapter tests
npm run test:backend

# Safe secret-free live diagnostic (checks MongoDB, Gemini if keyed, Redis if configured)
npm run verify:env
```

---

## API Contract Reference

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `GET` | `/api/health` | Public | Returns `{ "status": "ok" }` (strict contract) |
| `GET` | `/api/health/details` | Public | Operational status for Redis, WebSocket adapter, memory, and Gemini AI metrics (no secrets) |
| `POST` | `/api/auth/signup` | Public | `{ name, email, password }` → `201 { token, user }` |
| `POST` | `/api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET` | `/api/auth/me` | JWT | Returns current authenticated user |
| `GET` | `/api/matches` | Public | Lists all matches |
| `GET` | `/api/matches/:id` | Public | Match metadata & current scoreboard |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | `{ "balls": [] }` with `seq > since` ascending |
| `GET` | `/api/matches/:id/scorecard` | Public | Full batting/bowling scorecard derived from stored balls |
| `GET` | `/api/matches/:id/summary` | Public | AI/grounded innings summaries with 3 highlights |
| `GET` | `/api/matches/:id/win-probability` | Public | Live win probability (`teamA + teamB === 100%`) and snapshot history |
| `POST` | `/api/matches/:id/predictions` | JWT | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`) |
| `GET` | `/api/matches/:id/predictions` | JWT | Current user's predictions |
| `GET` | `/api/matches/:id/leaderboard` | Public | Ranked leaderboard |
| `GET` | `/api/matches/:id/chat` | Public | Approved chat history |
| `POST` | `/api/matches/:id/chat` | JWT | `{ text }` (5 msg/10s -> `429`, abusive -> `422`) |
| `POST` | `/api/matches/:id/ask` | Public/Optional JWT | `{ question }` → `{ "answer": "..." }` |
| `POST` | `/api/matches/:id/simulate` | **ADMIN** | `{ action?: "step"\|"start"\|"pause"\|"resume"\|"reset", outcome? }` |
| `GET` | `/api/admin/overview` | **ADMIN** | System stats, matches, users |
| `GET` | `/api/admin/users` | **ADMIN** | Registered users list |
| `GET` | `/api/admin/moderation` | **ADMIN** | Rejected chat moderation logs |
| `GET` | `/api/fixtures` | Public | Filterable & paginated real 2027 fixtures (`view`, `date`, `from`, `to`, `competition`, `category`, `country`, `gender`, `format`, `team`, `status`, `search`, `page`, `limit`) |
| `GET` | `/api/fixtures/summary` | Public | Today/Tomorrow/Live/Upcoming/Completed counts, calendar date counts & last sync info |
| `GET` | `/api/fixtures/competitions` | Public | All 2027 competitions with `ANNOUNCED` / `PARTIAL` / `PENDING` schedule status |
| `GET` | `/api/fixtures/teams` | Public | Real international, franchise & domestic teams (optional `?includePlaceholders=true`) |
| `GET` | `/api/fixtures/:id` | Public | Single real fixture detail (isolated from demo matches) |
| `GET` | `/api/admin/fixtures` | **ADMIN** | Admin fixture list with audit logs |
| `GET` | `/api/admin/fixtures/sync-status` | **ADMIN** | Provider configuration (no API keys), lock backend, recent sync logs & pending schedules |
| `POST` | `/api/admin/fixtures/sync` | **ADMIN** | Trigger manual fixture sync (`{ mode: "upcoming" \| "live", sourceId? }`) |
| `PATCH` | `/api/admin/fixtures/:id` | **ADMIN** | Reconcile/correct fixture metadata or status with mandatory audit log entry |

### 2027 Fixture Sync & Environment Variables

```env
# Optional external live cricket scores & rolling fixture API (server-side only; never exposed to browser)
CRICKET_API_KEY=
CRICKET_API_BASE_URL=https://api.cricapi.com/v1
CRICKET_API_DAILY_LIMIT=90

# Fixture sync scheduler (Redis distributed lock with safe in-memory fallback)
FIXTURE_SYNC_ENABLED=true
FIXTURE_SYNC_INTERVAL_MS=21600000
LIVE_SYNC_INTERVAL_MS=60000
FIXTURE_DISPLAY_TIMEZONE=Asia/Kolkata
```

Run manual fixture sync via CLI: `npm run sync:fixtures --prefix backend` (pass `-- --live` for live scores when `CRICKET_API_KEY` is configured).

#### Supported 2027 Competitions & Schedule Status
- **Announced / Partial Schedules Imported**: ICC Men's Cricket World Cup 2027 (`icc-cwc-2027`, South Africa/Zimbabwe/Namibia), Border-Gavaskar Trophy 2027 (`bgt-2027`), Men's Ashes 2027 (`ashes-2027`), ICC WTC Final 2027 window (`wtc-final-2027`), Women's Premier League 2027 (`wpl-2027`), SA20 2027 Season 5 (`sa20-2027`), Big Bash League 2026–27 Playoffs (`bbl-2026-27`).
- **Pending Official Release (no fabricated fixtures)**: IPL 2027 (Mar 27 – May 30 window confirmed; match-by-match pending BCCI), PSL 2027, CPL 2027, The Hundred 2027, WBBL 2027, ILT20 (next edition), BPL 2027, Ranji Trophy, Vijay Hazare Trophy, Syed Mushtaq Ali Trophy, County Championship 2027, Women's International Cricket 2027 full FTP feed.

**WebSocket Endpoint:** `ws://localhost:5000/ws?matchId=demo&since=<seq>` (Socket.IO `path: '/ws'`).
Emits events: `ball`, `win_probability`, `chat_message`, `leaderboard_update`, `match_status`, `innings_summary`, `match_reset`, `fixture_update`, and `fixtures_synced`.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system diagrams, win probability modeling details, and MongoDB index design.

---

## Verified Test Results & Load Benchmarks

- **Backend test suite** (`npm test --prefix backend`): **34/34 passed** (`scoringEngine`, `predictions`, `winProbability`, `aiService` incl. `401`/`403`/`429`/`503`/`TIMEOUT`, `redisRateLimit` incl. unreachable Redis redaction + 2-instance `@socket.io/redis-adapter` broadcast, `api`, `ws`).
- **Live env diagnostic** (`npm run verify:env`): MongoDB `ok` (`krikbuzz_live`); Gemini `skipped` (`GEMINI_API_KEY` empty locally); Redis `skipped` (`REDIS_URL` empty locally, in-memory fallback active).
- **Frontend production build** (`npm run build --prefix frontend`): **PASS** (`dist/index.html`, CSS, JS bundles).
- **Progressive WebSocket Load Test** (local loopback, in-memory Socket.IO adapter, single machine hosting server + all clients; *not* a claim of 100K production capacity):

| Concurrent Clients | Connected | Errors | Received | Dropped | Avg Latency | p95 | Max | RSS (combined) | Heap Used | CPU (1-core %) |
|--------------------|-----------|--------|----------|---------|-------------|-----|-----|----------------|-----------|----------------|
| 50 | 50 | 0 | 50 | 0 | 16.6 ms | 19 ms | 19 ms | 98.3 MB | 31.4 MB | 127.9% |
| 100 | 100 | 0 | 100 | 0 | 18.4 ms | 22 ms | 22 ms | 109.2 MB | 37.8 MB | 87.1% |
| 500 | 500 | 0 | 500 | 0 | 37.4 ms | 49 ms | 50 ms | 135.4 MB | 54.2 MB | 122.7% |
| 1,000 | 1,000 | 0 | 1,000 | 0 | 69.0 ms | 89 ms | 90 ms | 194.6 MB | 102.2 MB | 107.9% |
| 2,000 | 2,000 | 0 | 2,000 | 0 | 158.4 ms | 227 ms | 235 ms | 272.6 MB | 141.9 MB | 112.5% |

- **Pending live external verification**: Live Gemini API calls (`GEMINI_API_KEY` unset locally) and live multi-instance Redis pub/sub (`REDIS_URL` unset; Redis/Docker not installed locally) are verified via mocks and fallback paths.

## Scaling to 100,000 Concurrent Fans

Krikbuzz Live is verified locally up to **2,000 concurrent WebSocket clients** (<235ms max fan-out, 0 drops). Reaching **100,000 concurrent fans** requires infrastructure changes and dedicated distributed load testing (not claimed here):
1. **Horizontal WebSocket tier**: Multiple stateless Node.js/Socket.IO replicas behind an L7 load balancer (ALB/Nginx/Envoy) with sticky sessions or WebSocket-only transport, connected via **Redis Cluster** (`@socket.io/redis-adapter`) or **NATS/Kafka** fan-out bus.
2. **Decoupled simulator & ingestion**: Isolate the match simulator into a dedicated single-leader worker (using distributed lease/lock in Redis/etcd) publishing immutable ball events to Kafka/Redis Streams so API/WS instances never duplicate ticks.
3. **Read-path caching**: Cache hot endpoints (`/scorecard`, `/balls?since=`, `/leaderboard`) in Redis with short TTLs or event-driven invalidation, and serve static frontend via CDN (Cloudflare/CloudFront).
4. **MongoDB scaling**: Replica set with read preference `secondaryPreferred` for replay queries, compound indexes (`{ matchId, seq }`), and archival of completed match balls into cold storage.
5. **Backpressure & rate limiting**: Distributed Redis-backed rate limiting (already implemented in `backend/src/middleware/rateLimit.js`), OS tuning (`ulimit -n`, ephemeral ports), and edge WAF/DDoS protection.

---

## Production Deployment

### Step 1: Provision Infrastructure
1. **MongoDB Atlas**: Create a free/dedicated cluster, add an Atlas DB user, configure Network Access (IP allowlist for your backend host), and copy the SRV connection string (`mongodb+srv://...`).
2. **Redis (optional, recommended for multi-instance WS scaling)**: Provision Redis (e.g., Upstash or Redis Cloud) and copy the `rediss://` TLS URL.
3. **Google Gemini API (optional)**: Generate an API key in Google AI Studio for live AI commentary, Ask the Match, and toxicity moderation.

### Step 2: Deploy Backend (Render Blueprint / Railway / Fly.io)
A ready-to-use Render Blueprint is included at [render.yaml](./render.yaml) (all secrets marked `sync: false` or `generateValue: true` — zero real credentials in Git).
- **Root directory**: `backend`
- **Node version**: `>=18.0.0` (declared in `backend/package.json`)
- **Build command**: `npm install`
- **Start command**: `npm start`
- **Health check path**: `/api/health`
- **WebSockets**: Ensure your host supports persistent WebSockets (`wss://` upgraded on `/ws`). On Render/Railway/Fly.io this works automatically; if self-hosting behind Nginx, forward `Upgrade` and `Connection "upgrade"` headers for `/ws`.
- **Required environment variables**:
  - `NODE_ENV=production`
  - `PORT=5000` (or platform-injected `$PORT`)
  - `MONGODB_URI=mongodb+srv://...`
  - `JWT_SECRET=<min 32 random chars>` — generate with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` (server fails fast in production if missing or `<32` chars)
  - `JWT_EXPIRES_IN=7d`
  - `CORS_ORIGIN=https://<your-frontend-domain>` (comma-separated if multiple; do **not** use `*`)
  - `REDIS_URL=rediss://...` (optional)
  - `GEMINI_API_KEY=<key>` (optional)
  - `GEMINI_MODEL=gemini-3.1-flash-lite`
  - `SIMULATOR_ENABLED=true`
  - `SIMULATOR_INTERVAL_MS=3000`
- **Seed the Admin account once** (from a secure shell with production env vars set, then remove `ADMIN_PASSWORD` from runtime config if desired):
  ```bash
  ADMIN_NAME="Match Admin" ADMIN_EMAIL="admin@yourdomain.com" ADMIN_PASSWORD="<strong-password>" npm run seed:admin
  ```

### Step 3: Deploy Frontend (Vercel / Netlify / Cloudflare Pages)
- **Root directory**: `frontend`
- **Build command**: `npm run build`
- **Output directory**: `dist`
- **SPA rewrites**: Pre-configured via `frontend/vercel.json` (Vercel) and `frontend/public/_redirects` (Netlify/Cloudflare Pages) so refreshing nested routes like `/match/demo/scorecard` never 404s.
- **Required environment variables**:
  - `VITE_API_URL=https://<your-backend-domain>`
  - `VITE_WS_URL=https://<your-backend-domain>`
- Note: Never place `JWT_SECRET`, `MONGODB_URI`, `REDIS_URL`, `ADMIN_PASSWORD`, or `GEMINI_API_KEY` in `frontend/.env` or any `VITE_*` variable.

### Step 4: Post-Deploy Smoke Check
1. Verify `GET https://<backend>/api/health` returns `{ "status": "ok" }`.
2. Open `https://<frontend>/match/demo` and confirm live `wss://` Socket.IO ball updates every 3s.
3. Verify `POST /api/matches/demo/simulate` without admin JWT returns `401` and with a `FAN` JWT returns `403`.
