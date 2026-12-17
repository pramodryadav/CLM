# Business Requirements Document (BRD)
## Contract Management System (CLM MVP)

| Field | Value |
|---|---|
| Version | 1.0 (Draft for approval) |
| Date | 16 December 2026 |
| Status | Draft |
| Owner | To be assigned |

---

## 1. Purpose

This document defines the business requirements for the first release (MVP) of a Contract Lifecycle Management (CLM) system. The system gives the organization one controlled, searchable record of all contracts, with approvals, deadline tracking, and an audit trail.

## 2. Background and Problem Statement

Contracts are currently kept in email, shared drives, and spreadsheets. This causes:

- Missed renewal and notice deadlines (for example, unwanted auto-renewals).
- No single view of which contracts exist, who owns them, and their status.
- Slow, untracked approvals.
- Weak access control over confidential agreements.
- No reliable audit history for legal or compliance reviews.

## 3. Business Objectives

| ID | Objective | Success Measure (target to be confirmed) |
|---|---|---|
| BO-1 | Centralize all contracts in one repository | 100% of active contracts loaded within 3 months of go-live |
| BO-2 | Eliminate missed renewal and notice deadlines | Zero missed notice deadlines on tracked contracts |
| BO-3 | Shorten contract approval time | Approval cycle time reduced by 30% vs. baseline |
| BO-4 | Control access to sensitive contracts | All restricted contracts limited to named users |
| BO-5 | Provide an audit-ready history | Every change traceable to a user and timestamp |

## 4. Scope

### 4.1 In Scope (MVP)

1. User authentication, roles, and permissions
2. Contract records with metadata
3. Counterparty (party) records and contacts
4. Document upload, storage, and version history
5. Contract relationships (parent/child: MSA, SOW, amendment, renewal)
6. Status lifecycle and simple approval workflow
7. Renewal, expiry, and notice-period tracking with email reminders
8. Search and filters
9. Per-contract confidentiality
10. Bulk import of existing contracts (CSV metadata plus files)
11. Audit log
12. Dashboard and basic exports
13. Soft delete, retention settings, and backup

### 4.2 Out of Scope (MVP)

- E-signature integration (executed copy is uploaded manually)
- Template and clause library, contract request intake forms
- Redline/compare tool
- AI extraction, summaries, and risk flags
- CRM/ERP integrations, public API, webhooks
- Multi-tenancy
- Obligation and milestone tracking
- Native mobile apps

## 5. Stakeholders and User Roles

| Role | Description | Key Permissions |
|---|---|---|
| Administrator | Manages system configuration and users | Full access, user and role management, settings |
| Legal / Contract Manager | Owns contract quality and approvals | Create, edit, approve, view all non-restricted contracts, manage parties |
| Requester / Business Owner | Initiates and owns contracts for a business area | Create drafts, edit own contracts, submit for approval |
| Approver | Reviews contracts (Legal, Finance, Management) | Approve or reject with comments |
| Viewer | Read-only access | View permitted contracts |
| Auditor (optional) | Reviews history | Read-only access to contracts and audit log |

## 6. Business Requirements (Functional)

Priority: **M** = Must, **S** = Should, **C** = Could.

### 6.1 Access and Security
| ID | Requirement | Pri |
|---|---|---|
| FR-1.1 | Users sign in with email and password; passwords stored hashed. | M |
| FR-1.2 | Role-based access control per Section 5. | M |
| FR-1.3 | Multi-factor authentication. | S |
| FR-1.4 | SSO (SAML/OIDC). | C |
| FR-1.5 | Session timeout and account lockout after repeated failed logins. | M |

### 6.2 Contract Records
| ID | Requirement | Pri |
|---|---|---|
| FR-2.1 | Create, view, edit contracts with: title, reference number, type, status, counterparty, internal legal entity, business owner, legal owner, start date, end date, executed date, value, currency, description. | M |
| FR-2.2 | Contract types: NDA, MSA, SOW, Vendor, Customer, Employment, Other (admin-configurable list). | M |
| FR-2.3 | Tags to classify contracts. | S |
| FR-2.4 | Custom fields per contract type. | C |
| FR-2.5 | Transfer ownership of contracts from one user to another. | M |
| FR-2.6 | Link contracts to each other (parent, amendment, renewal, related). | M |

### 6.3 Counterparties
| ID | Requirement | Pri |
|---|---|---|
| FR-3.1 | Maintain counterparty records with name, address, tax/registration ID, and contacts. | M |
| FR-3.2 | Show all contracts for a counterparty on its page. | M |
| FR-3.3 | Warn on possible duplicate counterparties at creation. | S |

### 6.4 Documents and Versions
| ID | Requirement | Pri |
|---|---|---|
| FR-4.1 | Upload documents (PDF, DOC/DOCX at minimum) to a contract. | M |
| FR-4.2 | Every upload creates a new version; prior versions remain viewable and downloadable. | M |
| FR-4.3 | Mark one version as the final executed copy. | M |
| FR-4.4 | Virus scan, file type and size limits on all uploads. | M |
| FR-4.5 | Full-text search inside documents (including OCR for scanned PDFs). | S |

### 6.5 Status Lifecycle and Approvals
| ID | Requirement | Pri |
|---|---|---|
| FR-5.1 | Statuses: Draft, In Review, Approved, Signed, Active, Expired, Terminated. Only valid transitions are allowed. | M |
| FR-5.2 | Submitting for review routes the contract to one or more approvers in sequence or in parallel. | M |
| FR-5.3 | Approvers approve or reject with a mandatory comment on rejection. | M |
| FR-5.4 | Approval routing rules configurable by contract type and value threshold. | S |
| FR-5.5 | Approver delegation when away, plus reminders and escalation for stalled approvals. | M |
| FR-5.6 | Status changes to Expired occur automatically when the end date passes without renewal. | M |
| FR-5.7 | Comments on contracts and approval steps. | M |

### 6.6 Renewals, Deadlines, and Notifications
| ID | Requirement | Pri |
|---|---|---|
| FR-6.1 | Record auto-renew flag, renewal term, and notice period (days). | M |
| FR-6.2 | System calculates the notice deadline (end date minus notice period) and displays it prominently. | M |
| FR-6.3 | Email reminders at configurable intervals (default: 90, 60, 30, 7 days) before the notice deadline and the end date. | M |
| FR-6.4 | Reminders go to the business owner, legal owner, and optional extra recipients. | M |
| FR-6.5 | In-app notifications in addition to email. | S |
| FR-6.6 | Deadlines respect the organization's configured time zone. | M |
| FR-6.7 | Calendar export (iCal) for deadlines. | C |

### 6.7 Search and Discovery
| ID | Requirement | Pri |
|---|---|---|
| FR-7.1 | Keyword search across contract metadata. | M |
| FR-7.2 | Filters: status, type, counterparty, owner, entity, date ranges, value range, tags. | M |
| FR-7.3 | Saved searches. | C |
| FR-7.4 | Search results only show contracts the user is permitted to see. | M |

### 6.8 Confidentiality
| ID | Requirement | Pri |
|---|---|---|
| FR-8.1 | A contract can be marked Restricted, making it visible only to named users and administrators. | M |
| FR-8.2 | Restricted contracts are hidden from search, dashboards, and counterparty pages for non-permitted users. | M |

### 6.9 Data Import
| ID | Requirement | Pri |
|---|---|---|
| FR-9.1 | Bulk import contract metadata from CSV with a downloadable template. | M |
| FR-9.2 | Attach files to imported records (by filename match or zip upload). | S |
| FR-9.3 | Import validation report listing rejected rows and reasons. | M |

### 6.10 Audit, Retention, and Recovery
| ID | Requirement | Pri |
|---|---|---|
| FR-10.1 | Record who did what and when for create, edit, view of restricted contracts, status change, approval, download, permission change, and delete. | M |
| FR-10.2 | Audit log cannot be edited or deleted by users, including administrators. | M |
| FR-10.3 | Deletion is soft by default; administrators can restore. | M |
| FR-10.4 | Configurable retention period per contract type; legal hold prevents deletion. | S |
| FR-10.5 | Audit log export (CSV). | S |

### 6.11 Dashboard and Reporting
| ID | Requirement | Pri |
|---|---|---|
| FR-11.1 | Dashboard shows counts by status, upcoming notice deadlines and expiries (30/60/90 days), pending approvals for the user, and recently updated contracts. | M |
| FR-11.2 | Export contract list to CSV. | M |
| FR-11.3 | Total contract value by counterparty, type, or period. | S |

## 7. Non-Functional Requirements

| ID | Category | Requirement |
|---|---|---|
| NFR-1 | Security | Encryption in transit (TLS) and at rest; protection against OWASP Top 10; secrets not stored in code. |
| NFR-2 | Privacy and compliance | Support GDPR obligations (access, correction, erasure handling consistent with retention rules); data residency to be confirmed. |
| NFR-3 | Performance | Search and list pages respond within 2 seconds for up to 50,000 contracts. |
| NFR-4 | Availability | Target 99.5% uptime during business hours. |
| NFR-5 | Reliability | Reminder jobs run on a scheduler with retries and failure alerts; no reminder lost on restart. |
| NFR-6 | Backup | Daily backups; recovery point objective 24 hours; recovery time objective 8 hours; restore tested. |
| NFR-7 | Usability | Responsive web UI usable on tablets and phones for approvals; WCAG 2.1 AA target. |
| NFR-8 | Scalability | Architecture does not preclude later multi-tenancy. |
| NFR-9 | Maintainability | Automated tests for core workflows; documented setup and deployment. |
| NFR-10 | Browser support | Current versions of Chrome, Edge, Firefox, Safari. |

## 8. Key Business Rules

1. A contract in Approved or later status cannot have its main terms edited; changes require a new version or an amendment record.
2. A contract can only move to Signed after an executed document is attached and an executed date is entered.
3. The notice deadline is always derived from end date and notice period; the end date is not the primary alert date.
4. Rejected contracts return to Draft with the reviewer's comment visible.
5. Restricted contracts follow the visibility rule in 6.8 everywhere in the system, including reports and exports.
6. Deleting a contract under legal hold or within its retention period is not permitted.
7. When a user is deactivated, their owned contracts must be reassigned before deactivation completes.

## 9. Assumptions

- Single organization (single tenant) with one primary time zone and one or more legal entities.
- Web application only; users have a corporate email address.
- Email delivery service is available for reminders.
- Existing contracts are available in digital form for import.
- Approximately 10 to 100 users and up to 50,000 contracts in the first year (to be confirmed).

## 10. Constraints and Dependencies

- Dependency on an email delivery service and a secure file storage service.
- Compliance requirements (GDPR or others) may add controls once confirmed.
- Budget, timeline, and technology stack are not yet fixed.

## 11. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Poor data quality in imported contracts | Wrong deadlines and reminders | Validation report; staged import; review of key fields |
| Low user adoption | Contracts remain outside the system | Simple UI, training, bulk import, executive sponsorship |
| Scope growth (e-signature, AI) | Delayed MVP | Hold to Section 4; manage later phases as separate releases |
| Email reminders land in spam or fail | Missed deadlines | Verified sender domain, in-app notifications, delivery monitoring |
| Unauthorized access to sensitive contracts | Legal and reputational harm | Restricted flag, audit trail, least-privilege roles |

## 12. Roadmap

| Phase | Contents |
|---|---|
| MVP (this document) | Sections 4.1 and 6 |
| Phase 2 | Intake forms, templates and clause library, e-signature, obligation tracking, redline compare, advanced reporting |
| Phase 3 | AI extraction and risk flags, CRM/ERP/SSO integrations, multi-tenancy, public API and webhooks |

## 13. Acceptance Criteria (MVP)

1. All Must requirements in Section 6 are implemented and pass user acceptance testing.
2. A user without access to a Restricted contract cannot see it in search, lists, dashboards, counterparty pages, or exports.
3. A test contract with a 60-day notice period generates reminders on the configured dates.
4. A CSV of at least 500 contracts imports with a clear error report for invalid rows.
5. Every create, edit, status change, approval, and delete appears in the audit log with user and timestamp.
6. A soft-deleted contract can be restored by an administrator.
7. Backup restore has been tested successfully.

## 14. Open Questions (answered with common market practice, 17 Dec 2026)

Without answers from the business, each question below uses the approach common in CLM products such as Ironclad, Icertis, Agiloft, DocuSign CLM and ContractSafe. All of the configurable answers can be changed by an administrator in the app without code changes. Items marked **Confirm** still need a decision from the business.

| # | Question | Answer used |
|---|---|---|
| 1 | Who are the users and how many? | The six roles in Section 5. The system is sized for 10 to 100 users and tested with 50,000 contracts. **Confirm** the real numbers before choosing a server. |
| 2 | Which contract types are in the first release? | NDA, MSA, SOW, Vendor, Customer, Employment, Other: the usual starting set. Admins can add or retire types under Settings. |
| 3 | Technology stack and hosting? | Node.js, MySQL and React, as decided. Most CLM products are cloud-hosted (SaaS), so cloud hosting is recommended, with Docker images provided. **Confirm** the provider and region. |
| 4 | Compliance and data residency? | GDPR-style controls are in place: role-based access, restricted contracts, an immutable audit log, encryption in transit, retention and legal hold. Host in the region where your data must stay. **Confirm** whether GDPR applies, and whether SOC 2 or ISO 27001 is required. These are certifications of how the organisation operates; software alone can't provide them. |
| 5 | Is SSO required at launch? | No. Smaller CLM tools start with email and password plus MFA, which is built. Enterprise tools offer SAML/OIDC SSO, which is a later phase here (FR-1.4). |
| 6 | Existing contracts to migrate? | CSV of contract details plus a ZIP of PDF/DOCX files, the usual migration format. Built as bulk import (up to 5,000 rows per import). |
| 7 | Approval chains and value thresholds? | A tiered matrix, applied as default rules: **NDA:** Legal only. **Up to 25,000:** Legal. **25,000 to 250,000:** Legal, then Finance (the "Approver" role). **Over 250,000:** Legal, then Finance, then Executive (the "Administrator" role). **Confirm** the thresholds and who is Finance and Executive; named people can replace the roles. Thresholds ignore currency. |
| 8 | Reminder intervals and recipients? | 90, 60, 30 and 7 days before the notice deadline and before the end date, counting back from the notice deadline as well as the expiry. Reminders go to the business owner, the legal owner and any extra recipients per contract. This matches the common 90/60/30 practice. |
| – | Retention (FR-10.4) | 7 years after a contract ends, for every type, which covers common limitation periods. **Confirm** with your legal team, especially for employment contracts and your jurisdiction. |

## 15. Approval

| Name | Role | Signature | Date |
|---|---|---|---|
| | Business Sponsor | | |
| | Legal Lead | | |
| | Product Owner | | |
| | IT / Engineering Lead | | |
