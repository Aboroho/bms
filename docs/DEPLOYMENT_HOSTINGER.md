# Deployment on Hostinger (shared hosting)

Target: Hostinger shared/VPS hosting with a MySQL database you already own, Node.js 20+, and
cron. No Docker, no Redis, no external queue.

---

## 1. Prerequisites

| Item | Requirement |
| --- | --- |
| Node.js | 20.9+ (Hostinger: *hPanel → Advanced → Node.js*; use the newest LTS offered) |
| Database | MySQL 8 or MariaDB 10.6+, **created by you**. The app never creates a database |
| Domain | one hostname, HTTPS enabled (Let's Encrypt through hPanel) |
| Disk | media uploads (if `MEDIA_STORAGE_DRIVER=local`) live **outside** the repo path |
| Cron | hPanel cron supports arbitrary commands; we use `curl` |

## 2. Build and upload

```bash
# on your machine
npm ci
npx prisma generate
npm run build            # must finish with 0 errors

# upload (rsync is easiest through hPanel SSH)
rsync -avz --delete \
  --exclude node_modules --exclude .git --exclude .next/cache \
  ./ user@host:~/domains/example.com/app/
```

On the server:

```bash
cd ~/domains/example.com/app
cp .env.example .env
nano .env                 # fill in DATABASE_URL, AUTH_SECRET, CRON_SECRET, SEED_*, STEADFAST_*
npm ci --omit=dev
npx prisma generate
npm run db:migrate:deploy
npm run db:seed           # first deploy only; safe to re-run
```

Then start it under the Node.js app manager (`npm start`) or PM2:

```bash
pm2 start npm --name roms -- start
pm2 save
pm2 startup
```

The app listens on `process.env.PORT` (default 3000). Point the domain's proxy at that port.

## 3. Environment variables

Required:

```
DATABASE_URL      mysql://user:pass@host:3306/dbname
AUTH_SECRET       openssl rand -base64 48        (32+ chars, else the app refuses to start)
CRON_SECRET       openssl rand -hex 32
APP_URL           https://your-domain.example
```

Recommended/optional: `NEXT_PUBLIC_APP_NAME`, `SESSION_TTL_HOURS` (default 12),
`DEFAULT_CURRENCY` (BDT), `DEFAULT_TIMEZONE` (Asia/Dhaka), `JOB_BATCH_SIZE` (25),
`SEED_ADMIN_*`, `STEADFAST_*`, `MEDIA_*`.

Secrets never go into `NEXT_PUBLIC_*` and are never committed. `.env` is gitignored.

## 4. Cron

Two entry patterns; use whichever your panel supports. All call the same authenticated endpoint.

```cron
# every 15 minutes — backfill held orders
*/15 * * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://example.com/api/jobs/held-order-allocation > /dev/null

# every 30 minutes — courier statuses
*/30 * * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://example.com/api/jobs/courier-status-sync > /dev/null

# every 2 hours — COD statements
15 */2 * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://example.com/api/jobs/courier-payment-sync > /dev/null

# nightly — maintenance
0 3 * * *    curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://example.com/api/jobs/maintenance > /dev/null
```

Notes:

- `-f` makes curl exit non-zero on 4xx/5xx, so the panel's cron log shows failures.
- Every run is recorded in `job_runs` and visible on `/jobs` — check there first, not in the
  cron log.
- A run that overlaps a still-running execution returns `SKIPPED` (200). That is normal.
- If the panel's cron cannot send headers, use `?secret=...` — but prefer the header, since query
  strings end up in access logs. If you must use the query form, rotate the secret periodically.

## 5. Media

Default (`MEDIA_STORAGE_DRIVER=local`) writes to `MEDIA_LOCAL_DIR` (e.g.
`/home/user/domains/example.com/uploads`) — **outside** the deployed code directory so a redeploy
does not delete product photos. Files are served through `/api/media/:id` with a session check,
so there is no public directory to secure.

For off-host storage set `MEDIA_STORAGE_DRIVER=external` and point the storage adapter at your
bucket/CDN; the rest of the app is unaffected.

## 6. First-run checklist

0. `node scripts/doctor.mjs` (`npm run doctor`) → it checks environment variables, secret
   strength, the Prisma engine binary, migration/model agreement, database reachability and
   whether the database has actually been seeded. Exit codes: `0` ready, `1` blocking, `2` fine
   but unseeded (expected before step 2). Add `--json` for machine output. **Run it here, on the
   server** — a build produced on a laptop often ships the wrong engine binary, and the doctor
   names that specifically instead of a generic "database error".

1. `npm run db:migrate:deploy` → "Applying migration `0001_init`".
2. `npm run db:seed` → prints permissions, roles, accounts, methods, channels, categories,
   settings, stores, admin status. It will **refuse** a weak `SEED_ADMIN_PASSWORD`.
3. Log in at `/login` with `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` → forced to
   `/account/password`. Change it.
4. `/settings` → set business name, phone, address, currency, timezone.
5. `/stores` → rename the two seeded stores, add more if needed, grant staff access.
6. `/accounting/accounts` → the chart of accounts is already installed; review the codes with
   your accountant. Do **not** retype system accounts.
7. `/accounting/periods` → create the current month's period, leave it `OPEN`.
8. `/users` → create staff with roles; each gets a one-time temporary password shown once.
9. `/courier` → if Steadfast is configured, submit one test parcel and reconcile it before
   rolling out.

## 7. Updating a deployment

```bash
cd ~/domains/example.com/app
git pull                       # or rsync the new build
npm ci --omit=dev
npx prisma generate
npm run db:migrate:deploy      # only if the schema changed
npm run build
pm2 restart roms
```

Zero-downtime is not available on this hosting class. Deploy in a quiet window; the app is
transactional, so an interrupted request rolls back cleanly rather than half-posting.

## 8. Rollback

Code: keep the previous release directory and flip the proxy back (or `git reset --hard <sha>`
+ rebuild). Database: migrations are forward-only. `0001_init` is the entire schema, so a
code-only rollback to the same schema is safe. Any future migration must ship with a written
down-migration note in this file before it is deployed.

## 9. Health checks after deploy

```bash
npm run doctor                                        # 0 = ready
curl -I https://example.com/login                    # 200
curl -X POST https://example.com/api/jobs/maintenance # 403 without a secret — that is correct
curl -X GET  -H "Authorization: Bearer $CRON_SECRET" \
     https://example.com/api/jobs/maintenance          # 200 with label + schedule
```

`npm run doctor` covers the machine-checkable half of this: env, engine, migration state and seed
data. It cannot check business invariants — those need the UI: `/accounting` must show *ledger
integrity verified*, and `/reports/inventory` must show *stock and ledger agree*. If either says otherwise, stop and read
`docs/BACKUP_AND_RECOVERY.md` §6 before taking orders.

## 10. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| 500 on every page, log says `AUTH_SECRET must be at least 32 characters` | short secret | regenerate and restart |
| Login redirects back to `/login` | cookie domain/HTTPS mismatch, or `APP_URL` wrong | set `APP_URL` to the exact https origin |
| Static pages log `PrismaClientInitializationError` during build | build-time prerender with no DB connection | harmless; pages are `force-dynamic`. Do not "fix" by removing `dynamic` |
| Jobs return 403 | `CRON_SECRET` mismatch between cron and `.env` | update the cron entry |
| Jobs return 200 but nothing happens | job completed with zero rows | check `/jobs` run history; a zero-row run is a success |
| Images 404 | `MEDIA_LOCAL_DIR` moved on redeploy | restore the path or migrate files |
| `Prisma engines do not seem to be compatible` at runtime | `npx prisma generate` ran on a different platform than the server | regenerate **on** the server |
