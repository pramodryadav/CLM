# CLM MVP: Contract Management System

Node.js (Express, TypeScript) API, MySQL 8, React (Vite, Tailwind CSS) UI.

- Requirements: `docs/BRD.md`
- Delivery plan: `docs/PLAN.md`
- Free demo deployment on Vercel + Railway: `docs/DEPLOY_VERCEL.md`
- Server deployment, backups, performance and security: `docs/OPERATIONS.md`
- How to use the app, by role: `docs/USER_GUIDE.md`
- Demo walkthrough and demo data: `docs/DEMO.md` (load with `cd backend && npm run demo:seed`)

**Status: all three phases complete.**

## Run locally

Requires Node 20+ and Docker.

```bash
# 1. MySQL (host port 3307) and Mailpit (catches emails, web UI http://localhost:8026)
docker compose up -d mysql mailpit

# 2. Backend (http://localhost:4000)
cd backend
cp .env.example .env        # then set JWT_SECRET to a random 32+ character string
npm install
npm run migrate
npm run seed                # creates admin@example.com (password from ADMIN_PASSWORD in .env)
npm run dev

# 3. Frontend (http://localhost:5173), in a second terminal
cd frontend
npm install
npm run dev
```

Sign in with the seeded admin and change the password under Account. Then set up two-step sign-in, and create users under Administration.

## Useful commands

| Command | What it does |
|---|---|
| `cd backend && npm test` | API tests (separate `clm_test` database) |
| `cd backend && npm run demo:seed` | Load demo data into an empty database (see `docs/DEMO.md`) |
| `cd backend && npm run jobs:run` | Run reminders, expiry, approval chasers, emails and text extraction now |
| `scripts/backup.sh` | Back up the database and documents |
| `scripts/restore.sh <file>` | Restore a backup (asks for confirmation) |
| `cd backend && DB_NAME=clm_perf npx tsx scripts/perf.ts` | Load check with 50,000 contracts |
| `docker compose -f docker-compose.prod.yml up -d --build` | Production stack (see `docs/OPERATIONS.md`) |

## Features

**Phase 1: foundation**
- Sign-in, roles (admin, legal, requester, approver, viewer, auditor), account lockout
- Contracts with metadata and tags, ownership transfer, search and filters
- Counterparties with contacts and a warning for similar names
- Versioned documents with file checks, optional virus scan, and an executed-copy marker
- Insert-only audit log

**Phase 2: workflow, deadlines and confidentiality**
- Status lifecycle with history; approvals by rule (stages, parallel steps), delegation, reminders and escalation
- Edit locks during review and after approval
- Renewal terms, notice deadlines, automatic renewal, activation and expiry
- Deadline reminders by email and in the app
- Restricted contracts applied everywhere
- Contract links, comments, notifications, dashboard

**Phase 3: import, retention, hardening**
- Bulk import from CSV with a ZIP of documents: preview, partial import, error report
- Soft delete with a reason and admin restore; legal hold; retention years per contract type
- CSV export of the contract list and the audit log; value report per currency
- Search inside PDF and DOCX documents
- Two-step sign-in (authenticator app) with recovery codes
- API rate limiting, origin checks, CSV-injection protection, security headers
- Backup and restore scripts; production Docker images; performance checked at 50,000 contracts

## Phones and tablets

Below 1024 px wide, the sidebar becomes a menu button in a top bar, and its dot shows when approvals or notifications are waiting. On a contract that is in review, the approval card comes first so approvers can decide without scrolling. Tested at 390×844 (phone size): no page scrolls sideways, and wide tables scroll inside their own box.

## Known limits

- No formal accessibility (WCAG 2.1 AA) audit yet.

- Scanned PDFs have no text layer and aren't searchable (no OCR). The document list shows "No searchable text".
- Old `.doc` files are stored and versioned but not indexed for search.
- Not built (Could items or later phases in the BRD): saved searches, custom fields per contract type, calendar (iCal) export, SSO, e-signature, templates, AI features.
- Email delivery depends on your SMTP server. Locally, emails go to Mailpit.
