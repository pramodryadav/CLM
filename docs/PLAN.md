# Implementation Plan: CLM MVP

> **Status (17 Dec 2026):** Phases 1, 2 and 3 are built. The test results, performance numbers and security checklist are in `docs/OPERATIONS.md`.
> Differences from this plan:
> - Browser end-to-end runs used throwaway Puppeteer scripts, not a Playwright suite in the repository.
> - MFA was added in Phase 3. Saved searches, custom fields and iCal export (Could items) were not built.
> - OCR for scanned PDFs was not built.

Source: `docs/BRD.md` (v1.0). Requirement IDs (FR-x.x, NFR-x) refer to the BRD.

## 1. Technology Decisions

| Area | Choice | Reason |
|---|---|---|
| Backend | Node.js 20 LTS, Express, TypeScript | Requested; TypeScript catches errors in the status and permission logic |
| Database | MySQL 8 | Requested; supports FULLTEXT search for MVP |
| DB access | Knex (query builder and migrations) | Plain SQL control for FULLTEXT and audit queries, versioned migrations |
| Frontend | React 18, Vite, TypeScript, React Router, TanStack Query, Tailwind CSS, Headless UI (accessible unstyled primitives for dialogs, menus, tabs) | Fast build, server-state handling, utility-first styling, accessible components (NFR-7) |
| Auth | Email and password (bcrypt), JWT access token plus refresh token in httpOnly cookie | FR-1.1, FR-1.5 |
| Validation | Zod on all API inputs | Input validation at the trust boundary |
| File storage | Local disk behind a storage interface (S3 adapter later) | Simple for MVP, no lock-in |
| Upload scanning | ClamAV (optional in dev, required in production) | FR-4.4 |
| Email | Nodemailer (SMTP) | FR-6.3 |
| Scheduler | node-cron plus a `jobs` table with retries | NFR-5: no lost reminders on restart |
| Document text | pdf-parse and mammoth for text; OCR (Tesseract) as a Should item | FR-4.5 |
| Tests | Vitest/Jest and Supertest (API), Playwright (a few end-to-end flows) | Covers acceptance criteria |
| Dev environment | Docker Compose (MySQL, Mailpit, ClamAV) | One-command setup, NFR-9 |

## 2. Repository Structure

```
CLM MVP/
  docs/                BRD.md, PLAN.md
  backend/
    src/
      config/          env, logger
      db/              knex config, migrations, seeds
      modules/         auth, users, parties, contracts, documents,
                       approvals, reminders, search, imports,
                       audit, dashboard
      middleware/      auth, rbac, validate, error handler
      jobs/            scheduler, reminder job, expiry job
      storage/         storage interface, local adapter
    tests/
  frontend/
    src/
      api/             typed API client
      pages/           login, dashboard, contracts, parties, admin, audit
      components/
      hooks/
  docker-compose.yml
  README.md
```

## 3. Phase Overview

| Phase | Theme | Outcome |
|---|---|---|
| 1 | Foundation and core repository | Users can sign in, create contracts and counterparties, upload versioned documents, search, and every action is audited |
| 2 | Workflow, deadlines, and confidentiality | Approvals, status lifecycle, notice-period reminders, restricted contracts, relationships, dashboard |
| 3 | Import, retention, hardening, and release | Bulk import, soft delete and retention, exports, security and performance hardening, acceptance testing |

Each phase ends with a working, demoable build and its own tests.

---

## 4. Phase 1: Foundation and Core Repository

**Goal:** a secure, usable system for storing and finding contracts.

### Backend
1. Project setup: TypeScript, ESLint, Prettier, env config, structured logging, error handler, health endpoint.
2. Docker Compose with MySQL and Mailpit; Knex migrations and seed script (admin user, default contract types).
3. Auth (FR-1.1, 1.2, 1.5): login, logout, refresh, password hashing, lockout after repeated failures, session timeout.
4. Users and roles (Administrator, Legal, Requester, Approver, Viewer, Auditor): admin CRUD, RBAC middleware with a central permission map.
5. Counterparties (FR-3.1 to 3.3): CRUD, contacts, duplicate-name warning.
6. Contracts (FR-2.1, 2.2, 2.3, 2.5): CRUD with full metadata, admin-configurable contract types, tags, ownership transfer, internal legal entities.
7. Documents (FR-4.1 to 4.4): upload, automatic versioning, mark final executed copy, type and size limits, virus scan hook, authorized download.
8. Search (FR-7.1, 7.2): metadata keyword search and filters with pagination and sorting; MySQL FULLTEXT indexes.
9. Audit log (FR-10.1, 10.2): central audit service called by all modules; insert-only table, no update or delete endpoints.

### Frontend
1. App shell: routing, layout, auth context, protected routes, role-aware navigation, API client with token refresh.
2. Pages: login, contract list with filters, contract detail (metadata, documents and versions), create/edit form, counterparty list and detail, admin users page, contract types admin.

### Database tables
`users`, `roles`, `legal_entities`, `parties`, `party_contacts`, `contract_types`, `contracts`, `tags`, `contract_tags`, `documents`, `document_versions`, `audit_log`, `refresh_tokens`.

### Exit criteria
- Users sign in and see only what their role permits.
- A contract can be created, edited, and given multiple document versions; one can be marked executed.
- Filters and search return correct results quickly.
- Every create, edit, and download is in the audit log; no API can alter it.
- API tests pass for auth, RBAC, contracts, and documents.

---

## 5. Phase 2: Workflow, Deadlines, and Confidentiality

**Goal:** the features that deliver the business value: approvals, never missing a deadline, and protecting sensitive contracts.

### Backend
1. Status lifecycle (FR-5.1, 5.6; rules 1 to 4): state machine with allowed transitions, executed-document check before Signed, locking of main terms after Approved, automatic Expired status through a daily job.
2. Approval workflow (FR-5.2, 5.3, 5.5, 5.7): approval steps (sequential or parallel), approve or reject with required rejection comment, delegation, reminders and escalation for stalled approvals, comments.
3. Approval routing rules (FR-5.4, Should): rules by contract type and value threshold, managed by admin.
4. Renewal and notice logic (FR-6.1, 6.2, 6.6): auto-renew flag, renewal term, notice period, derived notice deadline, organization time zone setting.
5. Reminders (FR-6.3 to 6.5): scheduled job with retries and failure logging, configurable intervals (default 90, 60, 30, 7), recipients (owners and extras), email plus in-app notifications.
6. Restricted contracts (FR-8.1, 8.2, FR-7.4): per-contract access list; one shared visibility filter applied in search, lists, dashboard, counterparty pages, and later exports.
7. Contract relationships (FR-2.6): parent, amendment, renewal, related links with cycle prevention.
8. Dashboard (FR-11.1): counts by status, upcoming deadlines (30/60/90 days), pending approvals for the user, recently updated.
9. Deactivation rule (rule 7): block user deactivation until owned contracts are reassigned.

### Frontend
1. Status badge, allowed-action buttons, submit-for-approval dialog.
2. Approvals inbox, approve/reject with comment, delegation settings.
3. Renewal section on contract form with computed notice deadline.
4. Restricted toggle and access-list editor.
5. Related contracts panel and linking dialog.
6. Notification bell and list; dashboard page with charts and deadline table.
7. Admin pages: approval rules, reminder defaults, time zone.

### Database tables
`approval_rules`, `approval_requests`, `approval_steps`, `delegations`, `comments`, `contract_access`, `contract_links`, `notifications`, `jobs`, `settings`.

### Exit criteria
- Invalid status transitions are rejected; a contract cannot become Signed without an executed document and date.
- Approval flows work end to end, including rejection, delegation, and escalation.
- A test contract with a 60-day notice period produces reminders on the right dates in the configured time zone (acceptance criterion 3).
- A user without access to a Restricted contract cannot see it anywhere (acceptance criterion 2).
- Reminder jobs survive a server restart without losing or duplicating emails.

---

## 6. Phase 3: Import, Retention, Hardening, and Release

**Goal:** make the system adoptable, safe, and ready to release.

### Backend
1. Bulk import (FR-9.1 to 9.3): CSV template download, row validation, partial import with downloadable error report, optional zip of files matched by filename, counterparty matching.
2. Soft delete and restore (FR-10.3); retention periods per contract type and legal hold (FR-10.4).
3. Exports (FR-10.5, 11.2, 11.3): contract list CSV and audit log CSV, both honoring restricted visibility; value totals by counterparty, type, and period.
4. Document text search (FR-4.5): text extraction on upload, FULLTEXT search over content, OCR for scanned PDFs if time allows.
5. Optional Should/Could items: MFA (FR-1.3), saved searches (FR-7.3), custom fields per type (FR-2.4), iCal deadline export (FR-6.7), duplicate warnings refinement.
6. Security hardening (NFR-1): Helmet, rate limiting, CORS policy, CSRF protection for cookie flows, upload hardening, dependency audit, secrets from environment only, review against OWASP Top 10.
7. Performance (NFR-3): index review, load test with 50,000 generated contracts, target under 2 seconds for list and search.
8. Backup and restore scripts and documented procedure (NFR-6).

### Frontend
1. Import wizard (upload, preview, errors, confirm).
2. Reports and export pages; audit log viewer with filters.
3. Admin: retention and legal hold, trash and restore view.
4. Accessibility pass (WCAG 2.1 AA), responsive layouts for approval screens, browser checks.

### Release
1. End-to-end tests (Playwright) for: sign in, create contract, approval, reminder, restricted access, import.
2. Production Docker setup, environment documentation, README with setup and operations guide.
3. User acceptance test against BRD Section 13.

### Exit criteria
- All seven BRD acceptance criteria pass, including a 500-row import with error report and a tested backup restore.
- No high or critical findings in the dependency audit; security checklist complete.
- Documentation lets a new developer run the system in under 15 minutes.

---

## 7. Requirement Coverage

| BRD Area | Phase |
|---|---|
| 6.1 Access and security | 1 (MFA in 3) |
| 6.2 Contract records | 1 (relationships in 2, custom fields in 3) |
| 6.3 Counterparties | 1 |
| 6.4 Documents and versions | 1 (full-text and OCR in 3) |
| 6.5 Lifecycle and approvals | 2 |
| 6.6 Renewals and notifications | 2 (iCal in 3) |
| 6.7 Search | 1 (restricted filter in 2, saved searches in 3) |
| 6.8 Confidentiality | 2 |
| 6.9 Data import | 3 |
| 6.10 Audit, retention, recovery | Audit in 1; soft delete, retention, export in 3 |
| 6.11 Dashboard and reporting | Dashboard in 2; exports and totals in 3 |
| NFRs | Built in throughout; verified in 3 |

## 8. Key Technical Decisions to Note

- **Permissions:** one central permission module and one shared "visible contracts" query builder, so restricted-contract rules cannot be bypassed by a new endpoint.
- **Dates:** store timestamps in UTC, store deadlines as dates, and compute reminders in the organization time zone.
- **Audit:** written in the same transaction as the change it records.
- **Multi-tenancy:** not built, but no global singletons and all configuration in the `settings` table, so adding a tenant column later is feasible (NFR-8).
- **Storage:** all file access goes through the storage interface so S3 can replace local disk without touching business code.

## 9. Assumptions and Risks

- Single organization, web only, 10 to 100 users, up to 50,000 contracts (from BRD assumptions).
- OCR and ClamAV need extra services; they are optional in development and treated as production requirements for virus scanning only.
- Open BRD questions (SSO, compliance, approval chains, reminder defaults) may change Phase 2 and 3 details. Defaults above are used until answered.
- Risk: the status and approval logic is the most complex part. It is built as a tested state machine in Phase 2 before any UI depends on it.

## 10. Next Step

On your approval, I'll start Phase 1 and stop for your review at the end of each phase.
