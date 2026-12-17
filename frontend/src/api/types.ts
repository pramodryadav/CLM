export type Role = 'admin' | 'legal' | 'requester' | 'approver' | 'viewer' | 'auditor';

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrator',
  legal: 'Legal / Contract Manager',
  requester: 'Requester / Business Owner',
  approver: 'Approver',
  viewer: 'Viewer',
  auditor: 'Auditor',
};

export type ContractStatus = 'draft' | 'in_review' | 'approved' | 'signed' | 'active' | 'expired' | 'terminated';

export const STATUS_LABELS: Record<ContractStatus, string> = {
  draft: 'Draft',
  in_review: 'In Review',
  approved: 'Approved',
  signed: 'Signed',
  active: 'Active',
  expired: 'Expired',
  terminated: 'Terminated',
};

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
}

export interface AdminUser extends User {
  isActive: boolean;
  mfaEnabledAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface RefItem {
  id: number;
  name: string;
  isActive: boolean;
  retentionYears?: number | null;
}

export interface ContractSummary {
  id: number;
  referenceNumber: string;
  title: string;
  status: ContractStatus;
  contractTypeId: number;
  partyId: number;
  legalEntityId: number | null;
  businessOwnerId: number;
  legalOwnerId: number | null;
  startDate: string | null;
  endDate: string | null;
  executedDate: string | null;
  value: number | null;
  currency: string;
  autoRenew: boolean;
  renewalTermMonths: number | null;
  noticePeriodDays: number | null;
  noticeDeadline: string | null;
  isRestricted: boolean;
  legalHold: boolean;
  statusChangedAt: string | null;
  matchedInDocument?: boolean;
  createdAt: string;
  updatedAt: string;
  typeName: string;
  partyName: string;
  businessOwnerName: string;
  legalOwnerName: string | null;
  legalEntityName: string | null;
  tags: string[];
}

export interface DocumentVersion {
  id: number;
  documentId: number;
  versionNumber: number;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  isExecuted: boolean;
  createdAt: string;
  uploadedByName: string;
  textStatus: 'pending' | 'done' | 'no_text' | 'failed' | 'unsupported' | null;
}

export interface ContractDocument {
  id: number;
  name: string;
  createdAt: string;
  versions: DocumentVersion[];
}

export interface StatusTransition {
  to: ContractStatus;
  label: string;
  commentRequired: boolean;
}

export interface ContractLink {
  linkId: number;
  type: 'amendment_of' | 'renewal_of' | 'child_of' | 'related';
  direction: 'outgoing' | 'incoming';
  contractId: number;
  referenceNumber: string;
  title: string;
  status: ContractStatus;
}

export interface StatusHistoryEntry {
  id: number;
  fromStatus: ContractStatus | null;
  toStatus: ContractStatus;
  comment: string | null;
  createdAt: string;
  changedByName: string | null;
}

export interface ContractDetail extends ContractSummary {
  description: string | null;
  createdBy: number;
  documents: ContractDocument[];
  statusHistory: StatusHistoryEntry[];
  links: ContractLink[];
  watchers: { id: number; name: string }[];
  accessUsers?: { id: number; name: string }[];
  legalHoldReason: string | null;
  retainUntil: string | null;
  permissions: {
    canEdit: boolean;
    canTransfer: boolean;
    canMarkExecuted: boolean;
    canSubmit: boolean;
    canCancelApproval: boolean;
    canRestrict: boolean;
    canComment: boolean;
    canManageWatchers: boolean;
    canLink: boolean;
    transitions: StatusTransition[];
    canDelete: boolean;
    deleteBlockedReason?: string;
    canLegalHold: boolean;
  };
}

export interface ApprovalStep {
  id: number;
  stepOrder: number;
  approverLabel: string;
  status: 'waiting' | 'pending' | 'approved' | 'rejected' | 'canceled';
  decidedByName: string | null;
  decidedAt: string | null;
  decidedVia: 'direct' | 'delegate' | 'admin_override' | null;
  comment: string | null;
  canDecide: boolean;
  via?: string;
  reason?: string;
}

export interface ApprovalRequest {
  id: number;
  status: 'pending' | 'approved' | 'rejected' | 'canceled';
  ruleName: string;
  submittedAt: string;
  completedAt: string | null;
  submittedByName: string;
  steps: ApprovalStep[];
}

export interface InboxItem {
  stepId: number;
  requestId: number;
  contractId: number;
  referenceNumber: string;
  title: string;
  value: number | null;
  currency: string;
  partyName: string;
  submittedByName: string;
  submittedAt: string;
  activatedAt: string;
}

export interface Delegation {
  id: number;
  fromUserId: number;
  toUserId: number;
  startsOn: string;
  endsOn: string;
  fromName: string;
  toName: string;
}

export interface Comment {
  id: number;
  body: string;
  createdAt: string;
  userId: number;
  userName: string;
  userRole: Role;
}

export interface NotificationItem {
  id: number;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  contractId: number | null;
  readAt: string | null;
  createdAt: string;
}

export interface AppSettings {
  timezone: string;
  reminderIntervalsDays: number[];
  approvalReminderAfterHours: number;
  approvalEscalateAfterHours: number;
  allowSelfApproval: boolean;
}

export interface RuleStep {
  stepOrder: number;
  approverUserId?: number | null;
  approverRole?: 'admin' | 'legal' | 'approver' | null;
  approverName?: string | null;
}

export interface ApprovalRule {
  id: number;
  name: string;
  contractTypeId: number | null;
  contractTypeName: string | null;
  minValue: number | null;
  maxValue: number | null;
  priority: number;
  isActive: boolean;
  steps: RuleStep[];
}

export interface DashboardData {
  today: string;
  timezone: string;
  statusCounts: Record<ContractStatus, number>;
  totalContracts: number;
  deadlineCounts: { notice30: number; notice60: number; notice90: number; end30: number; end60: number; end90: number; noticeMissed: number };
  deadlines: { contractId: number; referenceNumber: string; title: string; kind: 'notice' | 'end'; date: string; daysLeft: number }[];
  pendingApprovals: { count: number; items: InboxItem[] };
  recent: { id: number; referenceNumber: string; title: string; status: ContractStatus; updatedAt: string; partyName: string }[];
}

export interface PartySummary {
  id: number;
  name: string;
  registrationId: string | null;
  address: string | null;
  contractCount: number;
}

export interface PartyContact {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
}

export interface PartyDetail {
  id: number;
  name: string;
  address: string | null;
  registrationId: string | null;
  notes: string | null;
  contacts: PartyContact[];
  contracts: { id: number; referenceNumber: string; title: string; status: ContractStatus; endDate: string | null; typeName: string }[];
}

export interface ImportRow {
  row: number;
  status: 'ok' | 'error' | 'imported' | 'failed';
  title: string;
  referenceNumber?: string;
  counterparty: string;
  partyAction?: 'existing' | 'create';
  fileName?: string;
  contractId?: number;
  errors: string[];
  warnings: string[];
}

export interface ImportPreview {
  totalRows: number;
  validRows: number;
  errorRows: number;
  newCounterparties: string[];
  unusedZipFiles: string[];
  rows: ImportRow[];
}

export interface ImportResult {
  id: number;
  totalRows: number;
  importedRows: number;
  failedRows: number;
  filesAttached: number;
  rows: ImportRow[];
}

export interface ImportJob {
  id: number;
  fileName: string;
  totalRows: number;
  importedRows: number;
  failedRows: number;
  filesAttached: number;
  createdAt: string;
  createdByName: string;
}

export interface TrashItem {
  id: number;
  referenceNumber: string;
  title: string;
  status: ContractStatus;
  deletedAt: string;
  deleteReason: string | null;
  partyName: string;
  deletedByName: string | null;
}

export interface ValueSummary {
  groupBy: string;
  statuses: ContractStatus[];
  items: { groupKey: string | number | null; label: string; currency: string; contracts: number; withoutValue: number; totalValue: number }[];
  totals: Record<string, { contracts: number; totalValue: number }>;
}

export interface MfaStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesLeft: number;
}
