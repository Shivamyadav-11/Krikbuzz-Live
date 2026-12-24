# Krikbuzz Live — System Architecture

## High-Level Overview

```mermaid
flowchart LR
    Sim["Singleton Match Simulator (3s loop)"] -->|"1. Persist Ball (unique seq)"| Mongo[("MongoDB")]
    Sim -->|"2. Compute Win Probability"| WPE["winProbabilityService.js"]
    WPE -->|"3. Deduplicated Snapshot"| Mongo
    Sim -->|"4. Broadcast ball + win_probability"| WS["Socket.IO /ws"]
    Sim -.->|"5. Async Insight & Commentary (non-blocking)"| Gemini["Google Gemini API"]
    Gemini -.->|"Fallback always ready"| WPE
    WS -->|"Optional Pub/Sub"| Redis[("Redis")]
    Client["React + Vite + Tailwind Client"] <-->|"REST /api/* + WS /ws"| API["Express API + Socket.IO"]
    API <--> Mongo
    API <-->|"Distributed 5/10s Lua Limiter"| Redis
```

## Core Components

### 1. Backend (`backend/src/`)
- **`config/env.js`**: Validates required production secrets (`JWT_SECRET >= 32` chars, `MONGODB_URI`), Redis connection timeouts/retry caps, and Gemini timeout/retry configs.
- **`config/db.js`**: Mongoose connection lifecycle management (`strictQuery: true`).
- **`config/redis.js`**: Shared Redis singleton supporting `@socket.io/redis-adapter` and distributed rate limiting with bounded connect timeout, capped reconnection, credential redaction, and safe automatic in-memory fallback.
- **`services/scoringEngine.js`**: Pure cricket rules engine (legal vs. illegal deliveries, wides/no-balls, wickets, strike/bowler rotation, `4.3` over display, run rates, scorecard computed strictly from stored `Ball` records).
- **`services/winProbabilityService.js`**: Deterministic, format-aware win probability model (`T20`, `ODI`, `Test`, `Super Over`):
  - **Factors**: current score/wickets, overs completed/remaining, target & runs required, CRR vs RRR vs format par rate, nonlinear wickets-in-hand resource curve, recent batting & bowling momentum window, current partnership runs, and match phase (`Pre-Match`, `Powerplay`, `Middle Overs`, `Death Overs`, `Innings Break`, `Super Over`, `Test Session`, `Match Complete`, `Match Tied`).
  - **Invariant**: Always returns integer percentages `[0, 100]` summing to **exact `100%`**. Reserves `100%/0%` strictly for mathematically/officially completed matches.
  - **Snapshot deduplication**: `saveWinProbabilitySnapshot()` enforces unique `{ matchId, stateKey }` and skips consecutive identical match states.
- **`services/simulator.js`**: Singleton loop per match preventing duplicates, loading existing MongoDB state across restarts without resetting `seq`, saving `Ball` before emitting, and computing/emitting `win_probability` on every ball using already-loaded deliveries (zero extra full-match DB read).
- **`services/aiService.js`**: Sends `GEMINI_API_KEY` via `x-goog-api-key` header with timeout + exponential retry/backoff for transient `429`/`5xx`, explicit error categories (`UNAUTHORIZED`, `FORBIDDEN`, `RATE_LIMITED`, `SERVER_ERROR`, `TIMEOUT`), structured secret-free logs, `testGeminiConnectivity()`, and deterministic fallbacks:
  - Ball commentary (async, non-blocking)
  - Ask the Match (grounded strictly in MongoDB context JSON)
  - Innings summary (3 highlights)
  - Chat moderation (deterministic profanity filter + optional Gemini toxicity check)
  - **Win probability insight**: Gemini *only* explains pre-calculated numerical probabilities on major events (wickets, boundaries, over/innings completion). It never generates or alters percentages.
- **`middleware/rateLimit.js`**: Atomic Redis Lua sorted-set sliding-window limiter (`5 messages / 10 seconds` per user globally across replicas) with safe automatic fallback to in-memory `Map` sliding window.
- **`sockets/wsServer.js`**: Socket.IO bound at `/ws` with room isolation (`match:<id>`), validated `matchId`, bounded ascending missed-ball replay (`MAX_REPLAY_BATCH = 500`), and events: `ball`, `win_probability`, `chat_message`, `leaderboard_update`, `match_status`, `innings_summary`, `match_reset`.

### 2. MongoDB Collections & Indexes
| Collection | Key Indexes | Purpose |
|------------|-------------|---------|
| `users` | `email` (unique), `role` | Accounts (`FAN` / `ADMIN`), bcryptjs-hashed passwords (`select: false`) |
| `matches` | `matchId` (unique), `status` | Live match metadata, current state, target, innings summaries |
| `balls` | `{ matchId, seq }` (unique), `{ matchId, innings, over }`, `{ matchId, innings, seq }` | Immutable delivery ledger driving scorecards & replay |
| `winprobabilities` | `{ matchId, stateKey }` (unique), `{ matchId, seq }` | Deduplicated win probability snapshots & trend history |
| `predictions` | `{ userId, matchId, innings, over }` (unique), `{ matchId, innings, over, status }` | Over run-bucket fan predictions & idempotent scoring |
| `chats` | `{ matchId, moderationStatus, timestamp: -1 }`, `userId`, `moderationStatus`, `timestamp` | Approved live chat + rejected moderation audit logs |
| `teams` | `teamId` (unique), `{ teamType, gender }`, `country`, `providerTeamId` (sparse) | Real international, franchise, domestic & placeholder team identities |
| `competitions` | `competitionId` (unique), `{ category, gender, season }`, `scheduleStatus` | 2027 competitions tracking `ANNOUNCED`, `PARTIAL`, `PENDING` schedules |
| `seasons` | `seasonId` (unique), `year` | Active cricket seasons (`2025-27`, `2026-27`, `2027`) |
| `fixture_sources` | `sourceId` (unique) | Source attribution, rate limits & last sync health |
| `fixtures` | `fixtureId` (unique), `dedupeKey` (unique), `{ sourceId, providerFixtureId }` (sparse unique), `{ istDate, startTimeUtc }`, `{ status, startTimeUtc }`, `{ competitionId, startTimeUtc }`, `{ teamA.teamId, teamB.teamId }` | Official real-world fixtures strictly isolated from `demo` simulator |
| `sync_logs` | `{ startedAt: -1 }`, `{ sourceId, status }` | Secret-free synchronization history & error summaries |

### 2b. 2027 Fixture Ingestion & Demo Isolation
- **Provider Abstraction** (`backend/src/services/providers/`): `Official2027Provider` supplies verified official schedules (with explicit `PENDING` status for unannounced tournaments); `CricketDataProvider` integrates CricketData.org REST endpoints server-side when `CRICKET_API_KEY` is configured (with daily hit cap & status normalization).
- **Distributed Sync Lock** (`fixtureSyncService.js`): Uses Redis atomic `SET key token NX PX ttlMs` + Lua release across backend replicas, with automatic safe in-memory fallback when Redis is unavailable.
- **Demo Isolation**: `simulator.js` hard-blocks non-demo IDs and any match matching a `Fixture` record or `sourceType === 'REAL'`; `POST /api/matches/:id/simulate` returns `HTTP 403`. Frontend visibly badges simulated matches as `DEMO`.

### 3. Frontend (`frontend/src/`)
- **`context/MatchContext.jsx`**: Central REST loader + Socket.IO `/ws` client with `seq` deduplication, reconnect `sync`, offline scoreboard caching, wicket browser notifications, and live `win_probability` state + trend history deduplicated by `stateKey`.
- **`components/WinProbabilityCard.jsx`**: Responsive live win probability panel with team crest badges, animated horizontal probability bar (`100%` total), match phase pill, key factor pills (`CRR`, `RRR`, `Wkts Left`, `Stand`), AI/Model Insight explanation, last-updated timestamp, and Recharts `AreaChart` probability trend.

### 4. Scaling & Disclaimer
- Verified locally up to **2,000 concurrent WebSocket clients** (`0` drops, `235ms` max loopback latency) using the in-memory adapter.
- Horizontal multi-instance production scaling uses `REDIS_URL` for both Socket.IO pub/sub (`@socket.io/redis-adapter`) and distributed Lua rate limiting, plus a single-leader simulator worker and MongoDB replica sets.
- Win probability estimates are **deterministic heuristic estimates**, not historically validated predictive models for wagering.
