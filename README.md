# RefereeHQ

A soccer referee assigning and management platform: games, crews, conflict-aware assigning and automatic assigning, availability, tournaments and championship appointments, payments, match reports, assessments, certifications, communications, analytics and audit logging. A fictional demonstration dataset is available for local demos; the production setup initializes an empty organization instead.

> **Demonstration data.** Every person, competition, certification and payment in the seed is fictional or simulated. Competition names that look like real programs are labeled "Simulated" and are not affiliated with or endorsed by any governing body. Seeded certifications are never marked verified. No real money moves. Email and SMS go to a simulated outbox unless you configure a provider.

## Quick start (Docker)

```bash
docker compose up --build
# open http://localhost:3000
```

The first boot runs the migrations and seeds the demo data. After that, restarts keep your data.

## Logins

| Role | Username | Password |
|---|---|---|
| Super Administrator | `anderson.shimkus` | `admin` (**development only**) |
| Regional Administrator | `regional.demo` | `referee123` |
| Assignor | `assignor.demo` | `referee123` |
| League Administrator | `league.demo` | `referee123` |
| Mentor / Assessor | `mentor.demo` | `referee123` |
| Referee | `referee.demo` | `referee123` |

All other seeded accounts also use `referee123` (set `DEMO_PASSWORD` to change it). Passwords are stored as scrypt hashes and are never sent to the browser.

**Production:** set `SEED_MODE=production`, `ADMIN_EMAIL`, an `ADMIN_PASSWORD` (12+ characters including letters and numbers), and `APP_SECRET` (32+ random characters). The first boot creates only a clean organization, its permissions/catalogs, default fees, and one `admin` account—no fictional records are loaded. You can change the username and organization details with the optional `ADMIN_*` and `ORGANIZATION_*` settings before first boot, or edit them inside the app afterward.

## Hosting it permanently

The server needs Node.js and PostgreSQL running all the time, so it needs a host.

- **Render:** push this folder to a GitHub repo. In Render, choose **New → Blueprint** and select the repo. `render.yaml` creates the database and web service. Render asks for `ADMIN_EMAIL` and `ADMIN_PASSWORD`; sign in as `admin` with that password. Paid Render plans cost money; check Render's pricing.
- **Any Docker host** (Fly.io, Railway, a VPS): build the `Dockerfile` and set `DATABASE_URL`, `APP_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `NODE_ENV=production`, and `SEED_MODE=production`. Behind an HTTPS proxy, also set `TRUST_PROXY=true`. Set `SEED_MODE=none` to only migrate an already-initialized database.

## Local development (without Docker)

Requires Node 20+ and PostgreSQL 14+.

```bash
npm install
cp .env.example .env              # set DATABASE_URL
npm run build                     # client + server bundles
npm run seed                      # migrate + seed (idempotent; `npm run seed:reset` rebuilds)
npm start                         # http://localhost:3000
npm run dev                       # API with auto-reload (run `npm run build -- --watch` for the client)
```

`scripts/local-postgres.sh` starts a throwaway PostgreSQL in `./.pgdata` if you have the binaries installed (`FRESH=1` creates the role and database).

## Tests

```bash
createdb refereehq_test           # integration/e2e tests reset and re-seed this database
npm run test:unit                 # engine, money, CSV/ICS, time zones, scrypt, TOTP (29 tests)
npm run test:api                  # 35 end-to-end business workflows over HTTP against PostgreSQL
npm run build && npm run test:e2e # Playwright browser flows (npx playwright install chromium)
```

Override the database with `TEST_DATABASE_URL`.

The API suite covers: seed volumes and consistency, login and lockout, CSRF, role-based access control, game create/edit/duplicate/archive, the candidate picker, assigning, hard-restriction blocking, warning overrides with an audited reason, publish → accept → payment, decline, release requests, auto-assign preview/apply/undo, availability, rescheduling with conflict re-check and notifications, cancellation, match report → approval → completion, payment batches → paid, disputes, assessments with confidential notes, certification rules, safeguarding copy for youth officials, announcements, settings changing behavior, append-only audit log, all 15 analytics reports with CSV, CSV import validation, ICS feed, registration → verification → approval, password reset, two-factor login, permission matrix changes, bulk/delete-all of games, and the demo reset.

## Features worth knowing

- **Mass delete games** (Super/Regional Administrators only, `games.delete` permission). On the Games page you can tick games and press **Delete**, or use **Delete… → Delete all games matching current filters** or **Delete ALL games (erase everything)**. A preview shows exactly what will be removed. Large deletes require typing `DELETE N GAMES` or `DELETE ALL GAMES`. Assignments, match reports and payments linked to those games are deleted with them. Officials on upcoming published games are notified. The action is written to the audit log, and the audit log itself is never deleted.
- **Hard restrictions vs warnings:** expired, suspended or missing certification; missing background check or safeguarding; age limits; declared conflicts of interest; overlapping matches; and two positions in one match all block assignment and cannot be overridden. Rest period, travel time, daily workload, classification below the minimum and "marked unavailable" are warnings. They can be overridden with a documented reason, which is audited.
- **Auto-assign** only proposes officials with zero conflicts. It scores each 0–100 with an explanation, creates drafts only, and can be undone.
- **Time zones:** everything is stored in UTC and shown in the organization's time zone. The default is America/Phoenix, which has no daylight saving time.
- **Demo reset:** System Administration → Demo environment (super admin only; disabled in production unless `ALLOW_DEMO_RESET=true`).

## Architecture

- **Server:** TypeScript on Node's `http` module, with a small router, zod validation, ws WebSockets and scrypt password hashing. It uses a built-in PostgreSQL wire-protocol client (SCRAM-SHA-256, TLS, bound parameters, pooling, transactions) and plain SQL migrations in `db/migrations`.
- **Client:** a React 19 single-page app bundled with esbuild and styled with Tailwind v4. Icons are Lucide (via react-icons). Charts are built with d3-scale and d3-shape.
- **Security:** HttpOnly SameSite session cookies (Secure in production) stored as hashes, CSRF tokens plus Origin checks, rate limiting, account lockout, optional TOTP two-factor, a CSP and security headers, server-side permission checks on every route, and an audit log made append-only by a database trigger.

## Known limitations

- The spec suggested Next.js, Prisma and Recharts. This was built offline, so equivalent pieces were used: a custom Node server, SQL migrations with a built-in PostgreSQL driver, and d3-based charts. Behavior is the same, but the libraries differ.
- Email and SMS are simulated unless `EMAIL_PROVIDER=webhook` or `SMS_PROVIDER=webhook` point at your relay. Payments are tracked, not processed.
- Travel times are estimates from straight-line distance and are labeled that way. No routing provider is wired in.
- The frontend TypeScript typecheck (`tsc` on `web/`) was not run in the build environment because React type packages were unavailable offline. The server and tests type-check, and the UI is covered by the browser tests.
- The Docker image and `render.yaml` were written but not run here, because no Docker daemon was available. The app itself was run and tested directly on Node 22 and PostgreSQL 16.
