# Hotel Offer Orchestrator

Aggregates hotel offers from two suppliers, removes duplicate hotels, keeps the **best (cheapest) offer per hotel**, and lets clients **filter by price range inside Redis**. The comparison flow is orchestrated with **Temporal**.

**Stack:** Node.js 22 LTS · TypeScript · Express 5 · Temporal · Redis · Docker Compose

---

## Quick start (Docker)

```bash
git clone https://github.com/sushantkr961/Tripare_assignment.git
cd Tripare_assignment
docker compose up --build
```

This starts 4 containers:

| Service | What it does | URL |
| --- | --- | --- |
| `api` | Express API: `/api/hotels`, mock suppliers, `/health` | http://localhost:3000 |
| `worker` | Temporal worker: runs the workflow and activities | – |
| `temporal` | Temporal dev server + Web UI | gRPC `localhost:7233`, UI http://localhost:8233 |
| `redis` | Stores the deduplicated list, does price filtering | `localhost:6379` |

Wait until the worker logs `Temporal worker started`, then:

```bash
curl "http://localhost:3000/api/hotels?city=delhi"
curl "http://localhost:3000/api/hotels?city=delhi&minPrice=3000&maxPrice=6000"
curl "http://localhost:3000/health"
```

Open the Temporal UI at http://localhost:8233 to see every workflow run, its activities, retries and results.

---

## Architecture

```mermaid
flowchart LR
    C[Client] -->|GET /api/hotels?city=delhi| API[Express API]
    API -->|start workflow & wait| T[(Temporal Server)]
    T --> W[Temporal Worker]
    W -->|activity, in parallel| A[/GET /supplierA/hotels/]
    W -->|activity, in parallel| B[/GET /supplierB/hotels/]
    W -->|dedupe + pick cheapest| W
    W -->|activity: save| R[(Redis)]
    API -->|minPrice / maxPrice: ZRANGE … BYSCORE| R
```

### Workflow: `hotelOffersWorkflow(city)`

1. **Call Supplier A and Supplier B in parallel**: two `fetchSupplierHotels` activities started together with `Promise.allSettled`.
2. **Deduplicate by hotel name** (case- and space-insensitive) and **keep the cheaper offer**. If only one supplier has the hotel, that offer is kept. On an exact price tie, the higher commission wins.
3. **Save the result in Redis** (`saveHotelsToRedis` activity).
4. **Return** the list, cheapest first.

**Failure handling**

- Each supplier call times out after 5 s and is **retried 3 times** with exponential backoff (1 s, 2 s).
- 5xx / 429 / network errors are retryable; other 4xx and bad payloads are not.
- If **one supplier is still down** after retries, the workflow returns the other supplier's hotels and the API adds the header `X-Failed-Suppliers: B`.
- If **both suppliers are down**, the workflow fails with `AllSuppliersDown`. The API then serves the **last good list** for that city from Redis (kept 24 h), marked with `X-Data-Stale: true` and `X-Stale-Since`. Only if there is no last good list does it return `503`. *(Beyond the brief: see [Stale fallback](#stale-fallback-beyond-the-brief).)*

### Redis design (price filtering inside Redis)

| Key | Type | Content |
| --- | --- | --- |
| `hotels:{city}:fresh:by_price` | Sorted set | member = hotel name, **score = price** |
| `hotels:{city}:fresh:data` | Hash | field = hotel name, value = offer JSON |
| `hotels:{city}:fresh:meta` | String | marks the city as cached (even with 0 hotels) + `savedAt` |
| `hotels:{city}:stale:*` | Same three keys | the **last good list**, kept for `STALE_TTL_SECONDS` (24 h) |

- Price range query = `ZRANGE hotels:{city}:fresh:by_price <min> <max> BYSCORE` (O(log N + M), already sorted by price), then `HMGET` for only the matching hotels. `ZRANGE … BYSCORE` is the Redis 6.2+ replacement for the deprecated `ZRANGEBYSCORE`.
- Both copies are written in one `MULTI/EXEC` transaction. The fresh copy expires after `CACHE_TTL_SECONDS` (default 300); the stale copy after `STALE_TTL_SECONDS` (default 86400).

---

## API

### `GET /api/hotels?city=delhi`

Runs the Temporal workflow (fresh supplier data) and returns the deduplicated best offers.

```json
[
  { "name": "Ibis", "price": 2900, "supplier": "Supplier B", "commissionPct": 10 },
  { "name": "Lemon Tree", "price": 3100, "supplier": "Supplier B", "commissionPct": 11 },
  { "name": "Holtin", "price": 5340, "supplier": "Supplier B", "commissionPct": 20 },
  { "name": "Radison", "price": 5900, "supplier": "Supplier A", "commissionPct": 13 },
  { "name": "Taj Palace", "price": 9450, "supplier": "Supplier B", "commissionPct": 16 },
  { "name": "ITC Maurya", "price": 11200, "supplier": "Supplier A", "commissionPct": 12 },
  { "name": "The Oberoi", "price": 12800, "supplier": "Supplier B", "commissionPct": 17 }
]
```

### `GET /api/hotels?city=delhi&minPrice=3000&maxPrice=6000`

Filters the saved list **in Redis**. If the city is not in Redis yet (or it expired), the workflow runs first to fill it. Either bound can be left out.

```json
[
  { "name": "Lemon Tree", "price": 3100, "supplier": "Supplier B", "commissionPct": 11 },
  { "name": "Holtin", "price": 5340, "supplier": "Supplier B", "commissionPct": 20 },
  { "name": "Radison", "price": 5900, "supplier": "Supplier A", "commissionPct": 13 }
]
```

Response headers:

- `X-Data-Source`: `workflow` (fresh), `cache` (Redis) or `stale` (last good list)
- `X-Failed-Suppliers`: present only when a supplier failed, e.g. `B` or `A,B`
- `X-Data-Stale: true` and `X-Stale-Since: <ISO time>`: present when the last good list was served

Errors: `400` for a missing or invalid `city`, a non-numeric or negative price, or `minPrice > maxPrice`; `503` when all suppliers are down **and** there is no last good list for the city.

### `GET /health` (bonus)

```json
{
  "status": "ok",
  "timestamp": "2026-12-01T10:00:00.000Z",
  "suppliers": {
    "supplierA": { "status": "up", "latencyMs": 4 },
    "supplierB": { "status": "up", "latencyMs": 3 }
  },
  "dependencies": { "redis": "up", "temporal": "up" }
}
```

`ok` (200) when everything is up · `degraded` (200) when one supplier is down · `down` (503) when both suppliers are down, or Redis or Temporal is unreachable.

### Mock supplier APIs

- `GET /supplierA/hotels?city=delhi`
- `GET /supplierB/hotels?city=delhi`

They return static data in the supplier format (`hotelId, name, price, city, commissionPct`). Delhi and Mumbai have **overlapping hotel names** with different prices; any other city (e.g. `goa`) returns `[]`. See [`src/suppliers/data.ts`](src/suppliers/data.ts).

**Simulating a supplier outage:**

```bash
curl -X POST localhost:3000/mock/suppliers/B/status -H 'Content-Type: application/json' -d '{"up": false}'
curl -i "localhost:3000/api/hotels?city=delhi"     # 200, Supplier A only, X-Failed-Suppliers: B
curl -X POST localhost:3000/mock/suppliers/B/status -H 'Content-Type: application/json' -d '{"up": true}'
```

Or start with `SUPPLIER_B_DOWN=true`.

---

## Postman collection

Import [`postman/hotel-offer-orchestrator.postman_collection.json`](postman/hotel-offer-orchestrator.postman_collection.json) and run it in order with the Collection Runner. It covers:

1. Health check
2. **Valid city with overlaps** (`city=delhi`): checks dedupe and that the cheaper supplier wins
3. **Price filter** via Redis
4. **City with no results** (`city=goa`)
5. Validation errors
6. Raw supplier endpoints
7. **Supplier B down**: health shows `degraded`, `/api/hotels` still returns Supplier A's hotels
8. **Both suppliers down**: health is `503 down`, `/api/hotels?city=delhi` serves the stale last good list, a never-cached city returns `503`; then both suppliers are restored

Run it on a freshly started stack (`docker compose up`) so request 15 finds no cached Mumbai data.

The collection uses a `baseUrl` variable (default `http://localhost:3000`).

---

## Running locally without Docker

Requirements: Node 22+, Redis, and the [Temporal CLI](https://docs.temporal.io/cli).

```bash
npm install
cp .env.example .env            # defaults point to localhost

temporal server start-dev       # terminal 1 (UI on http://localhost:8233)
redis-server                    # terminal 2
npm run dev:api                 # terminal 3
npm run dev:worker              # terminal 4
```

## Tests

```bash
npm test          # 33 unit/API tests
npm run lint      # ESLint (typescript-eslint, flat config)
npm run typecheck # TypeScript, including tests
```

33 tests (Vitest) cover the best-offer selection (overlaps, ties, case-insensitive names, single supplier, invalid data), the Redis price filtering (inclusive and open-ended ranges, empty results, TTLs, the stale copy), and the API end to end (response format, cache use, partial results, the stale fallback, validation, health states). Redis is mocked with `ioredis-mock` and the workflow with an in-process fake, so tests need no running services. Tests live in `tests/`, mirroring the `src/` folders.

---

## Project structure

```
src/
├── server.ts                 # API entry point (wires Redis + Temporal client)
├── app.ts                    # Express app, routes, central error handler
├── config.ts / logger.ts     # env config, structured JSON logs (pino)
├── errors.ts                 # detects the AllSuppliersDown workflow failure
├── temporal/
│   ├── workflows.ts          # hotelOffersWorkflow: parallel calls → dedupe → save
│   ├── activities.ts         # fetchSupplierHotels, saveHotelsToRedis
│   ├── worker.ts             # worker entry point
│   └── client.ts             # Temporal client + health check
├── lib/selectBestOffers.ts   # pure dedupe / cheapest-offer logic
├── cache/hotelStore.ts       # Redis sorted set + hash (fresh + stale copies), price range queries
├── hotels/                   # /api/hotels route, validation, service
├── suppliers/                # mock supplier endpoints + static data
└── health/routes.ts          # /health
tests/
├── app.test.ts               # API end to end (supertest)
├── cache/hotelStore.test.ts  # Redis price filtering + stale copy
└── lib/selectBestOffers.test.ts
```

## Stale fallback (beyond the brief)

The brief covers one supplier failing. In production, both supplier APIs can be down at once (a network issue, a shared upstream). Returning `503` then means users see an empty search page.

Instead, every successful run also saves a **"last good" copy** of the list in Redis with a longer TTL (24 h). When both suppliers fail after their retries:

1. The API catches the `AllSuppliersDown` workflow failure.
2. If a last good list exists for the city, it is served, **still price-filtered inside Redis**, with `X-Data-Stale: true` and `X-Stale-Since` so the client can show "prices last updated at…".
3. If there is none, the API returns `503` as before.

This is the same "degrade, don't fail" approach I used for real-time GPS tracking at LoadingWalla, where tracking data must keep flowing even when one part of the system is down.

## My decisions & trade-offs

**Why Temporal runs the comparison.** Calling two suppliers looks simple, but in production each call can be slow, time out or fail. Temporal gives me retries with backoff, timeouts and a full history of every run without writing that plumbing myself. In the Temporal UI (http://localhost:8233) you can open any request and see both supplier calls scheduled in the same step, which proves they run in parallel.

**Why `Promise.allSettled`, not `Promise.all`.** With `Promise.all`, one failed supplier fails the whole search. With `allSettled`, I get both results, use whatever succeeded and report what failed in `X-Failed-Suppliers`. A user would rather see 5 hotels than an error page.

**Why the API waits for the workflow.** The endpoint has to return the list, so it uses `client.workflow.execute` (start and wait). Each run gets its own workflow ID, so every request can be traced in the UI.

**Why a Redis sorted set for price filtering.** The brief asks for filtering inside Redis. Storing each hotel with its price as the score means one `ZRANGE … BYSCORE` returns the matching hotels already sorted, in O(log N + M), instead of loading everything into Node and filtering in JavaScript. I used `ZRANGE … BYSCORE` rather than `ZRANGEBYSCORE` because the latter is deprecated since Redis 6.2. The full offer JSON sits in a hash next to it, so I only fetch the hotels that matched.

**Why keep the merge logic pure.** `selectBestOffers` has no I/O, so it is deterministic inside the workflow and easy to unit test. Names are compared case- and space-insensitively, and on an exact price tie the higher commission wins, so the result never depends on which supplier answered first.

**Why a stale fallback (beyond the brief).** One supplier down is handled by partial results. Both down is the real outage case, and a 503 there means an empty search page. Every good run also saves a 24-hour "last good" copy, which is served with `X-Data-Stale` and `X-Stale-Since` headers so the client can show "prices last updated at…". I handled real-time GPS ingestion at LoadingWalla the same way: degrade, don't fail.

**Clean response body.** The body is exactly the array format from the brief; extra information (data source, failed suppliers, staleness) goes in headers so the contract doesn't change.

**One Docker image for the API and the worker,** with a different start command, keeps the build simple. It uses Node 22 LTS on Debian slim, because the Temporal worker's native core doesn't run on Alpine.

### What I'd change for production

- Real supplier adapters, each with its own timeout and a circuit breaker, so a slow supplier is skipped quickly instead of retried on every request.
- Refresh popular cities on a Temporal schedule, so most requests are served from Redis and never wait on suppliers.
- Rate limiting and auth on `/api/hotels`, and the `/mock/*` toggles removed or disabled in production.
- Metrics (supplier latency, failure rate, cache hit ratio) and alerts on top of the existing JSON logs.

## How I used AI

I used **Claude Code** as a pair programmer to move faster on scaffolding and boilerplate (project setup, Docker files, the Postman collection, test cases). I directed the structure and the decisions above: the partial-result behaviour, the stale fallback, keeping tests in a separate `tests/` folder, and moving to current standards (Node 22 LTS, ESLint 9 flat config, `ZRANGE … BYSCORE`). I reviewed every file and verified the result end to end myself: `docker compose up`, the Postman collection (all requests passing), 33 automated tests, ESLint and TypeScript checks, and the Temporal UI to confirm the supplier calls run in parallel.

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | API port |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection |
| `CACHE_TTL_SECONDS` | `300` | How long a city's fresh list stays in Redis |
| `STALE_TTL_SECONDS` | `86400` | How long the last good list is kept as a fallback |
| `TEMPORAL_ADDRESS` | `localhost:7233` | Temporal server |
| `TEMPORAL_NAMESPACE` | `default` | Temporal namespace |
| `TEMPORAL_TASK_QUEUE` | `hotel-offers` | Task queue for workflow + activities |
| `SUPPLIER_BASE_URL` | `http://localhost:3000` | Where the worker calls the supplier APIs |
| `SUPPLIER_TIMEOUT_MS` | `3000` | Per-request supplier timeout |
| `SUPPLIER_A_DOWN` / `SUPPLIER_B_DOWN` | `false` | Start a supplier in "down" mode (503) |
| `LOG_LEVEL` | `info` | pino log level |
