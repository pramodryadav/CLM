# User Guide: CLM Contract Management

This guide shows how to do everyday tasks. Start with **Getting started**, then go to the section for your role. Button and field names are written in **bold**, exactly as they appear on screen.

---

## 1. Getting started

### Signing in
1. Open the app (on this PC: http://localhost:5173).
2. Enter your **Email** and **Password**, then click **Sign in**.
3. If two-step sign-in is on, enter the 6-digit code from your phone's authenticator app and click **Verify**.

After 5 wrong passwords or codes, the account locks for 15 minutes.

### Finding your way around
The menu is on the left. On a phone, tap the ☰ button at the top.

| Menu item | What it's for |
|---|---|
| **Dashboard** | Contracts by status, upcoming deadlines, what's waiting for you |
| **Contracts** | Search, filter and open every contract you're allowed to see |
| **Counterparties** | The companies and people you have contracts with |
| **Reports** | Total contract value by counterparty, type, owner or month |
| **Approvals** | Contracts waiting for your decision, and delegation while you're away |
| **Notifications** | Reminders, approval requests and changes to your contracts |
| **Audit log** | Every action taken in the system (admins and auditors only) |
| **Administration** | Users, approval rules, deleted contracts and settings (admins only) |

A number next to **Approvals** or **Notifications** means something is waiting for you.

### Your account
Click **Account** at the bottom of the menu.
- **Change password:** enter your current and new password (at least 10 characters). You'll be signed out and need to sign in again.
- **Two-step sign-in** (recommended):
  1. Click **Set up two-step sign-in**.
  2. Scan the QR code with an authenticator app, such as Google or Microsoft Authenticator.
  3. Enter the 6-digit code and click **Turn on**.
  4. Save the **recovery codes** somewhere safe. Each one lets you sign in once if you lose your phone.

### The life of a contract

| Status | Meaning | What happens next |
|---|---|---|
| **Draft** | Being prepared; can be edited freely | The owner clicks **Submit for approval** |
| **In Review** | Waiting for approvals; locked so approvers see exactly what was submitted | Approvers approve, or Legal rejects (back to Draft) |
| **Approved** | All approvals done; ready for signature | Legal uploads the signed copy and clicks **Mark as signed** |
| **Signed** | Signed by both sides; not started yet | Becomes Active on its start date, or when Legal clicks **Activate** |
| **Active** | In force. Reminders run for its deadlines | Expires at its end date, renews automatically, or is terminated |
| **Expired** | Ended at its end date | Kept for the retention period |
| **Terminated** | Ended early, with a reason | Kept for the retention period |

**Who approves?** It depends on the value (an admin can change the rules):
- NDAs: Legal only.
- Up to 25,000: Legal.
- 25,000 to 250,000: Legal, then Finance.
- Over 250,000: Legal, then Finance, then Executive.

**Notice deadline:** the last day to cancel or renegotiate. It's the **end date minus the notice period**. The system reminds the owners 90, 60, 30 and 7 days before the notice deadline and before the end date. A red or amber banner on the contract warns when a deadline is close or has passed.

---

## 2. Requester (for example, Procurement or Sales)

You create contracts, keep their documents up to date, and send them for approval.

### Create a contract
1. Go to **Contracts → New contract**.
2. **Basics:** fill in **Title** and **Contract type**, and choose a **Counterparty** by typing its name. Leave **Reference number** blank and one is generated for you.
3. **Ownership:** you're the **Business owner** by default. Pick a **Legal owner** if you know who it is.
4. **Dates and value:** enter the **Start date**, **End date**, **Value** and **Currency**.
5. **Renewal and notice:**
   - If the contract renews by itself, tick **Renews automatically** and enter the **Renewal term (months)**.
   - Enter the **Notice period (days before the end)**. The **Notice deadline** is calculated for you.
6. Add a **Description** and **Tags** (comma separated) if useful, then click **Create contract**.

The contract is saved as a **Draft**.

If the counterparty doesn't exist yet, ask Legal to add it under **Counterparties**. Requesters can't create counterparties.

### Upload the document
On the contract page, in the **Documents** card:
1. Choose the file (PDF, DOC or DOCX).
2. Keep **Upload as: New document**, give it a name if you like, and click **Upload**.
3. For a revised version, choose **Upload as: New version of "…"**. Older versions are kept and can still be downloaded.

### Send it for approval
Click **Submit for approval** at the top of the contract. The status becomes **In Review**, and the contract and its documents are locked. Follow progress in the **Approval** card. You'll get a notification when it's approved or rejected.

- **Rejected?** The contract goes back to **Draft**, and the reason is shown in the **Approval** card and **Status history**. Fix it and submit again.
- **Need to change something during review?** Click **Cancel approval**. It returns to Draft and you can edit it.

### Other everyday tasks
- **Find a contract:** go to **Contracts** and type in the search box. It also finds words inside the uploaded documents. Use the filters for status, type, owner, tag, end date or value.
- **Comment:** write in the **Comments** card and click **Post comment**. The owners are notified.
- **Add reminder recipients:** in **Reminder recipients**, click **Edit** and tick the people who should also get deadline reminders.
- **Link related contracts** (an amendment, a renewal, or a statement of work under a master agreement): in **Related contracts**, click **Add link**, choose the relationship, find the other contract, then click **Link**.
- **Export a list:** on **Contracts**, set your filters and click **Export CSV**.

You can edit contracts you own or created. Everything can be changed while the contract is a **Draft**. After approval the main terms are locked, and only Legal can change dates and renewal terms; you can still change tags.

---

## 3. Legal

You review and approve contracts, handle signature, and look after confidentiality and records. You can also do everything a Requester can.

### Approve or reject
1. Open **Approvals**. The list shows what's waiting for you. Click **Review**.
2. Read the details and documents, then use the **Approval** card:
   - **Approve:** you can add a comment. The next stage, such as Finance, is notified automatically.
   - **Reject:** a reason is required. The contract goes back to Draft and the owner sees your reason.

You can't approve a contract you submitted yourself.

### Get a contract signed
When a contract is **Approved**:
1. In **Documents**, upload the signed PDF, then click **Mark executed** on that version.
2. Click **Edit**, fill in the **Executed date**, and click **Save changes**.
3. Click **Mark as signed** and confirm.
4. Click **Activate** if it has already started. Otherwise it becomes Active by itself on the start date.

The system won't let you sign without an executed copy and an executed date.

### Other Legal tasks

| Task | How |
|---|---|
| End a contract early | Open it and click **Terminate**. A reason is required. |
| Reopen an approved contract | Click **Reopen as draft**. A reason is required. |
| Change owners | Click **Transfer ownership** and choose the new business or legal owner. |
| Restrict a contract | In **Confidentiality**, click **Manage**, tick **Restricted contract**, tick the people who may see it, then click **Save**. Everyone else won't see it anywhere: not in lists, search or reports. |
| Place a legal hold | In **Records and deletion**, click **Place legal hold** and give a reason, such as a case reference. The contract then can't be deleted. |
| Delete a contract | In **Records and deletion**, click **Delete contract** and give a reason. Only drafts, approved contracts, and finished contracts past their retention period can be deleted. An admin can restore them. |
| Add a counterparty | Go to **Counterparties → New counterparty**. If a similar name exists, you'll be warned. Click **Create anyway** only if it really is a different company. Open a counterparty to add contacts. |
| Import existing contracts | See *Import contracts* below. |

### Import contracts
1. Go to **Contracts → Import** and download the **CSV template**.
2. Fill in one row per contract. Columns marked * are required, and dates use YYYY-MM-DD.
3. To attach documents, put the files in a ZIP and write each file's name in the row's `file_name` column.
4. Choose the CSV (and ZIP), then click **Check file**. The preview lists any problems row by row. Nothing is saved yet.
5. Click **Import N contracts**. Rows with errors are skipped. Click **Download full report (CSV)** to see exactly what happened.

---

## 4. Approver (for example, Finance or Management)

You decide on contracts that reach your stage.

1. When a contract needs you, the **Approvals** badge shows a number, and you get an email and a notification.
2. Open **Approvals** and click **Review**.
3. In the **Approval** card, click **Approve** (a comment is optional) or **Reject** (a reason is required).

**Going away?** Under **Approvals → Delegate my approvals**:
1. Choose a colleague and the **From** and **Until** dates, then click **Delegate**. They can then decide on your behalf, and the record shows it was done as your delegate.
2. To stop early, click **Revoke**.

If you don't decide within 24 hours, you'll get a reminder. After 72 hours, the administrators are told.

You can also open any contract (except restricted ones), download its documents, comment, see **Reports** and use **Export CSV**. You can't create or edit contracts.

Delegation works the same way for Legal and Admin users, who also approve.

---

## 5. Viewer

You can search, open and download contracts, see counterparties and reports. You can't change anything or comment. Restricted contracts are not shown to you, unless Legal has added you to that contract's access list.

- **Find contracts:** use **Contracts** and its search and filters.
- **Download a document:** open the contract, and in **Documents** click **Download**.
- **Totals:** use **Reports**.
- **A list for a spreadsheet:** on **Contracts**, set the filters and click **Export CSV**.
- If someone adds you as a **reminder recipient**, you'll also get deadline reminders for that contract.

---

## 6. Auditor

You have read-only access, plus the full history.

- **Audit log** lists every sign-in, change, approval, download and export, with who did it and when. Filter by action (for example, `contract.` or `approval.`), entity type or ID, then click **Export CSV**.
- Entries can't be edited or deleted by anyone.
- Entries about restricted contracts you can't access are hidden.
- Everything a Viewer can do (contracts, documents, counterparties, reports, contract export) you can do too. Like a Viewer, you can't change anything or comment.

---

## 7. Administrator

You manage people and the rules. You can see every contract, including restricted ones.

| Task | Where |
|---|---|
| Add a user | **Users → New user**. Choose the role and set a first password, and ask them to change it under **Account**. |
| Change a role, reset a password, deactivate | **Users → Edit**. Before you can deactivate someone, transfer their contracts (**Transfer ownership** on each contract). |
| Reset someone's two-step sign-in (lost phone) | **Users → Edit → Reset two-step sign-in** |
| Change who approves what | **Approval rules**. Each rule has a contract type and value range, plus stages: a role or a named person. Steps in the same stage run together. The highest **Priority** wins when several rules match. |
| Reminder timing, time zone, approval reminders | **Settings → Deadlines and approvals** |
| Contract types, retention years, our legal entities | **Settings**, using **Retention** on each contract type to set how many years to keep it after it ends |
| Restore a deleted contract | **Deleted contracts → Restore** |

### Roles at a glance

This table matches the permission rules in the software.

| What | Requester | Legal | Approver | Viewer | Auditor | Admin |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| **Seeing** | | | | | | |
| Dashboard, notifications | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Open, search and filter contracts¹ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ all |
| Download documents | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| View counterparties and contacts | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Reports and **Export CSV** of the contract list | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Audit log (read and export) | | | | | ✓ | ✓ |
| **Working on contracts** | | | | | | |
| Create contracts | ✓ | ✓ | | | | ✓ |
| Edit contracts and upload documents | own² | any | | | | any |
| Submit for approval, cancel approval | own² | any | | | | any |
| Comment | ✓ | ✓ | ✓ | | | ✓ |
| Link related contracts, set reminder recipients | own² | any | | | | any |
| **Approvals** | | | | | | |
| Approve or reject | | stages for Legal³ | stages for Approvers³ | | | any stage |
| Delegate my approvals while away | | ✓ | ✓ | | | ✓ |
| **Legal control** | | | | | | |
| Mark executed copy, sign, activate, terminate, reopen | | ✓ | | | | ✓ |
| Transfer ownership | | ✓ | | | | ✓ |
| Restrict a contract and choose who can see it | | ✓ | | | | ✓ |
| Legal hold, delete a contract | | ✓ | | | | ✓ |
| Add and edit counterparties | | ✓ | | | | ✓ |
| Import contracts | | ✓ | | | | ✓ |
| **Administration** | | | | | | |
| Users, approval rules, settings, contract types | | | | | | ✓ |
| Restore deleted contracts | | | | | | ✓ |

1. Restricted contracts are hidden from everyone except admins and the people allowed in. That means the business owner, the legal owner, whoever created it, and anyone on its access list, whatever their role. So a Viewer added to the access list can see that one contract.
2. "Own" means contracts where you're the business owner or the creator.
3. Each approval stage names a role or a person. You can only decide stages assigned to you, or to someone who delegated to you. You can never approve a contract you submitted yourself (an admin can allow this in **Settings**).

---

## 8. Quick answers

| Question | Answer |
|---|---|
| I can't find a contract someone mentioned. | It may be restricted. Ask Legal for access. |
| The **Edit** button is missing, or fields are greyed out. | You can only edit contracts you own or created. After approval, the main terms are locked, and Legal changes dates. While a contract is **In Review** nothing can change; click **Cancel approval** first. |
| A document says "No searchable text". | It's a scanned image, so search can't read words inside it. The file itself is fine. |
| I didn't get a reminder email. | Check **Notifications** in the app. Every reminder appears there too. On a test PC, emails go to Mailpit (http://localhost:8026), not real inboxes. |
| My account is locked. | Wait 15 minutes, or ask an admin to reset your password. |
| I lost my phone (two-step sign-in). | Sign in with one of your recovery codes, or ask an admin to reset it. |
