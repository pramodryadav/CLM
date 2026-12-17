# Operations Guide: CLM MVP

## 1. Production deployment

The production stack is `docker-compose.prod.yml`: MySQL 8.4, ClamAV, the API (Node) and the web app (nginx, which also proxies `/api`).

```bash
cp backend/.env.production.example backend/.env.production   # fill in every value
docker compose -f docker-compose.prod.yml --env-file backend/.env.production up -d --build
docker compose -f docker-compose.prod.yml exec api node dist/db/cli.js seed   # first administrator
```

- Put an HTTPS proxy or load balancer in front of port 8080. The API requires `COOKIE_SECURE=true` in production, so sign-in only works over HTTPS.
- Database migrations run automatically each time the API container starts.
- The API refuses to start in production unless these are set: `JWT_SECRET`, `DATA_ENCRYPTION_KEY`, `CLAMAV_HOST`, `SMTP_HOST` and `COOKIE_SECURE=true`.
- ClamAV needs a few minutes on first start to download its virus database. The API waits for it, because uploads are rejected while the scanner is unavailable.
- Keep `DATA_ENCRYPTION_KEY` safe and back it up separately. Without it, every user's two-step sign-in stops working, and an administrator has to reset each one.
- To run more than one API instance, put the documents volume on shared storage. Scheduled jobs use a database lease, so only one instance runs them at a time.

## 2. Backups (NFR-6)

```bash
scripts/backup.sh                          # writes backups/clm-<time>.sql.gz and -files.tar.gz
BACKUP_DIR=/mnt/backups BACKUP_KEEP=30 scripts/backup.sh
```

- Run it daily, for example with cron: `15 2 * * * cd /opt/clm && scripts/backup.sh`.
- With one backup a day, at most 24 hours of data can be lost (the recovery point objective).
- The script keeps the newest 14 sets by default. Copy the backup folder off the server.
- By default it runs `mysqldump` inside the `clm-mvp-mysql` container. Set `MYSQL_CONTAINER=` (empty) to use a local `mysqldump` instead, or set it to another container's name.

## 3. Restore

```bash
# Test a backup without touching live data (do this regularly):
TARGET_DB=clm_restore_test scripts/restore.sh backups/clm-20270101-021500.sql.gz

# Real restore (stop the API first):
scripts/restore.sh backups/clm-20270101-021500.sql.gz
```

- The script asks you to type the database name before it replaces anything.
- On a real restore, the current documents folder is renamed to `storage.before-restore-<time>` rather than deleted.
- Tested on 17 Dec 2026: a backup restored into a scratch database had the same tables, users, migrations and audit triggers as the original, and the audit log in the restored copy was still insert-only.

## 4. Scheduled jobs

The API runs these jobs itself (set `SCHEDULER_ENABLED=false` to turn them off):

| Job | How often | What it does |
|---|---|---|
| Email outbox | every minute | Sends queued emails. Retries up to 5 times, then alerts administrators in the app. |
| Daily tasks | every 10 minutes | Auto-renews, activates and expires contracts. Sends deadline reminders and approval reminders, and escalates stalled approvals. Each step runs only once per contract and day. |
| Document text | every 2 minutes | Extracts searchable text from uploads that are still waiting. |

To run the jobs once immediately: `cd backend && npm run jobs:run`.

## 5. Performance (NFR-3)

`backend/scripts/perf.ts` fills a scratch database with 50,000 contracts, 2,000 counterparties and 10,000 documents with text, then times the main requests. To run it:

```bash
docker exec clm-mvp-mysql mysql -uroot -prootpass -e "CREATE DATABASE clm_perf; GRANT ALL ON clm_perf.* TO 'clm'@'%'"
cd backend && DB_NAME=clm_perf npx tsx scripts/perf.ts 50000
```

Results on 17 Dec 2026, on a laptop (HP EliteBook 840 G3) with MySQL in Docker, each request timed 5 times:

| Request | Median | Worst |
|---|---|---|
| Contract list, default sort | 217 ms | 287 ms |
| Contract list as a requester (restricted filter applied) | 232 ms | 256 ms |
| Last page (page 400) | 171 ms | 185 ms |
| Search title words (matches 24,000 contracts) | 922 ms | 1,290 ms |
| Search inside documents | 746 ms | 997 ms |
| Filter by status and end date | 238 ms | 318 ms |
| Dashboard | 504 ms | 766 ms |
| Value report by counterparty | 455 ms | 511 ms |
| CSV export of 20,000 contracts | 7.3 s | 9.1 s |

All list, search and dashboard requests are under the 2-second target. Large exports take several seconds, which is acceptable for a file download. Exports are capped at 50,000 rows.

## 6. Security checklist (NFR-1)

| Area | What is in place |
|---|---|
| Passwords | bcrypt (12 rounds); at least 10 characters; lockout for 15 minutes after 5 failures, including wrong MFA codes |
| Sessions | 15-minute access tokens; refresh token in an httpOnly, Secure, SameSite=Strict cookie, rotated on every use, with the whole session revoked if an old token is reused; sessions end on password change, deactivation and MFA changes |
| Two-step sign-in | TOTP (RFC 6238) with a replay check; 10 one-time recovery codes, stored as hashes; secrets encrypted with AES-256-GCM; administrators can reset it |
| Tokens | HS256 only; each kind of token has its own audience, so a half-finished MFA token is not accepted as a session |
| CSRF | Cookie-based endpoints (refresh, logout) require SameSite=Strict and reject foreign `Origin` headers; every other endpoint uses a bearer token |
| Access control | One permission map (`backend/src/lib/permissions.ts`); one query for contract visibility (`visibility.ts`), used by lists, search, documents, counterparties, dashboard, approvals, reminders, exports, reports and the audit log |
| Input | All input validated with Zod; SQL is parameterised; sort columns come from a fixed list; LIKE wildcards are escaped |
| Uploads | Extension allow-list plus a check of the file's real contents; size limits; ClamAV scan that rejects the upload if the scanner is down; random storage names, so no path traversal; downloads always sent as attachments with `nosniff` |
| Imports | CSV up to 5 MB and 5,000 rows; ZIP up to 200 MB, 2,000 files and 2 GB unpacked, each file checked and scanned like a normal upload |
| Exports | Cells starting with `= + - @` are made inert to prevent CSV injection; every export is written to the audit log |
| Audit | Insert-only, enforced by database triggers (tested after a backup restore); restricted entries are hidden from auditors who don't have access to the contract |
| Headers | API: Helmet (HSTS, nosniff, frame options and more), no `X-Powered-By`. Web: strict Content-Security-Policy, `X-Frame-Options: DENY`, Referrer-Policy and Permissions-Policy |
| Rate limits | 600 requests per minute per IP across the API; 30 sign-in or MFA attempts per 15 minutes per IP |
| Secrets | Only in environment files, never in code; tokens, cookies and passwords are removed from logs |
| Dependencies | `npm audit --omit=dev` reported 0 vulnerabilities in the backend and frontend on 17 Dec 2026 |

Not covered yet: SSO (SAML/OIDC), forcing MFA on for administrators, OCR for scanned PDFs, malware scanning of files imported before ClamAV was turned on, and an external penetration test.
