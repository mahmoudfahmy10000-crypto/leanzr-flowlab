# LEANZR FlowLab

Arabic-first line balancing for Egyptian production lines: stations, tasks, operators, takt
time, absence replanning, time studies and a printed shift sheet. The interface is RTL Arabic
by default with an English toggle; engineering codes (ST-01, OP-010, VA/NVA, OEE, LE) stay
Latin on purpose.

This is a multi-tenant SaaS: one organisation per factory, owner-invited engineers and viewers,
every row scoped to its organisation, and the plan saved on the server rather than in the
browser.

## What the reviewer needs installed

- **Node.js 22 LTS** and **npm 10** (the Dockerfile pins `node:22-bookworm-slim`).
- **Docker with Compose v2** for the one-command path below. Without Docker you can still run
  everything locally against Postgres in WASM (PGlite), no database server needed.
- **Python 3 with the `playwright` package and a Chromium build** only if you want to run the
  two browser suites. Nothing else needs Python.

## Run it the documented way

```bash
docker compose up --build
```

That starts Postgres, builds the site, runs the migrations and the seed, and serves the app on
**http://localhost:8787**. The compose file sets `DATABASE_URL` for you and defaults
`JWT_SECRET` to a development value; set a real `JWT_SECRET` before this is exposed to anyone.

The seed creates one organisation with an owner account so the app is not empty:
**owner@leanzr.local / leanzr-first-run**. It forces a password change on the first sign-in.
Override with `SEED_EMAIL`, `SEED_PASSWORD`, `SEED_ORG`, `SEED_NAME`. Signing up a new factory
from the sign-in screen works too and creates a fresh organisation.

## Run it without Docker

```bash
npm ci --legacy-peer-deps
cp .env.example .env          # then edit JWT_SECRET (openssl rand -base64 48)
npm run db:migrate            # creates the schema
npm run db:seed               # one demo organisation and line, optional
npm run site                  # builds the SPA into dist-site/
SITE_DIR="$(pwd)/dist-site" npm run api
```

The app is then on http://localhost:8787. With `DATABASE_URL` left empty the API runs on PGlite
(Postgres compiled to WebAssembly) and keeps its data in `./.pglite`, which is the quickest way
to look around without a database server.

`npm run dev` starts the Vite dev server on port 3000 for frontend work. It is not wired to the
API (the API sets no CORS headers), so the verified way to use the product is the built site
served by the API as above.

## Tests

```bash
npm test              # 153 unit tests: the engineering engine, the server, the offline queue
npm run smoke         # the tenant story only: sign up, save, stale save refused, viewer refused, isolation
npm run smoke:ui      # real Chromium: sign in, open a line, save, reload, read the value back
npm run test:offline  # real Chromium, with the network cut: refused saves, absence, study queue
npm run test:browser  # Phase 1 UI regressions, real Chromium
```

The engine and its tests are the asset of this project: the SaaS layer wraps them and must not
change their numbers. The three browser suites start their own servers and close only what they
started; they need Python Playwright with Chromium, and install nothing. `tests/browser/README.md`
says how to point them at an installed browser when Playwright has not provisioned one.

## What you have to supply

Nothing in this repository is a real credential. Before a real deployment:

- `JWT_SECRET`: a long random string.
- `DATABASE_URL`: a Postgres 16 instance, or use the compose file.
- Stripe: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_STARTER`,
  `STRIPE_PRICE_PRO`. While these are empty the app runs normally and billing stays in trial.
- A host for the API and a domain (`APP_URL`).

## Layout

- `src/` the React interface: studio, morning screen, time studies, report, auth screens.
- `server/` the API: Fastify routes, auth, organisation scoping, billing webhook, migrations, seed.
- `server/db/schema.sql` the database schema, applied by `npm run db:migrate`.
- `shared/` the engineering engine used by both the app and the server, with its tests.
- `tests/browser/` the Chromium suites.
- `docs/` the engineering audits and implementation notes.
- `scripts/`, `public/`, `Dockerfile`, `docker-compose.yml`, `.env.example`.

## How it behaves, briefly

- Roles: owner, engineer, viewer. Viewers read; engineers write; the owner also manages members
  and billing.
- Plan limits: trial and Starter allow 3 lines, Pro is unlimited, a past-due account drops to 3.
- Saves are revision-guarded: a save based on an old copy is refused with a conflict that
  carries the server's current copy, and the screen offers the choice.
- Offline: the last opened line stays readable, marked as the copy saved on the device. Line
  edits are refused visibly while the API is unreachable rather than queued. Time studies are
  the one thing that queues, in IndexedDB, and they push themselves when the connection returns.
