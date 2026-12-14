# Stockroom · Order & Inventory Console

An operations console for a warehouse that cannot sell the same last unit twice. React talks to a small TypeScript API; PostgreSQL enforces the stock invariant even when two requests arrive together. All names and records are fictitious.

## Run locally

With Docker Compose:

```sh
docker compose up --build --wait
```

Open **http://127.0.0.1:8787**. The app seeds fictional demo rows automatically. Both published ports are bound to localhost.

Without running the app in Docker, use Node.js 22.18+ (24 recommended) and a local PostgreSQL database. Start just the database with `docker compose up -d --wait db`, or export `DATABASE_URL` for your own database before running:

```sh
npm ci
npm run db:seed
npm run build
npm start
```

For React development, run `npm run dev` in another terminal and open **http://127.0.0.1:5173**. The development server proxies `/api` to port 8787.

## 30-second demo

1. Open the console: two orders each need one Field Notebook, and only one unit is available.
2. Click **Run concurrent demo**. This sends two real HTTP requests in parallel. One order reserves the unit, the other gets a 409, and both outcomes appear in the audit table.
3. Select the winner and click **Cancel order**. Stock returns to one available unit. Select the other order and reserve it.

`npm run db:seed` does not reset existing data. To replay from scratch, use a new local PostgreSQL database, point `DATABASE_URL` at it, rerun the seed command, and restart the API.

## What keeps stock correct?

- The API locks the order row first, so two requests for the same order cannot reserve it twice.
- The inventory update is conditional: it only increments `reserved` when at least the requested quantity remains. Different orders still contend on the same SQL row; the predicate gets rechecked when the lock becomes available.
- Inventory, order status and the audit record commit in the same transaction. A failure to add the audit event rolls back the other writes; a stock conflict is recorded without modifying stock or the order.
- Cancelling a reserved order restores stock once. Cancelled orders cannot be reserved again. Both commands are safe to repeat for the same successful state.
- A database check constraint keeps `0 ≤ reserved ≤ on_hand` even if a future code path makes a mistake.

## Checks

```sh
npm run build
npm test
```

The tests use PostgreSQL, not mocks: they run the API on an ephemeral port and use a fresh schema per test suite. Set `TEST_DATABASE_URL` for a different test server. The most important integration test holds a stock-row lock, confirms both incoming requests are waiting on it, then checks that only one succeeds. Other tests check retry safety, cancellation and rollback on audit failure.

## Deliberate limits

This is a local portfolio demo, not a production ERP. It models one SKU per order and one warehouse. It has no login, granular permissions, audit retention, deployment setup or rate limiting. It does not collect identities or use external services. Before any public deployment, add authentication and authorization and separate demo data from real data.

### Local verification record

The TypeScript/Vite build and all three integration tests were run successfully with Node 24 and PostgreSQL 17.12. An HTTP smoke check loaded the built HTML, JS and CSS and verified the seeded scenario returned 200/409 and two audit rows. Docker and an interactive browser session were not verified in that run.
