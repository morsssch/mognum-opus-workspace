export const roleLabels = {
  owner: 'Владелец',
  lead: 'Руководитель',
  tech: 'Тех. администратор',
  member: 'Участник',
} as const;

// JSON contracts served by server.mjs, lib/workspace.mjs and lib/github.mjs.
// Dates are ISO strings and task/document IDs are SQLite integers.
export type Role = 'owner' | 'tech' | 'lead' | 'member';
export interface User {
  id: string;
  name: string;
  role: Role;
  github: string | null;
}
export interface Member extends User {
  active: 0 | 1;
}
export interface Session {
  user: (User & { scope: 'human'; label: string }) | null;
  demo: boolean;
}

export type TaskStatus =
  | 'backlog'
  | 'active'
  | 'review'
  | 'draft'
  | 'checks'
  | 'changes'
  | 'closed'
  | 'behind'
  | 'stale'
  | 'approved'
  | 'done'
  | 'released'
  | 'incident';
export type TaskAction =
  'claim' | 'release' | 'assign' | 'replace' | 'edit' | 'attachments' | 'result' | 'comment' | 'handoff' | 'approve' | 'lead-approve' | 'changes' | 'archive' | 'restore';
export type Priority = 'low' | 'normal' | 'high';
export type ReviewRoute = 'routine' | 'technical';

export interface MaterialLink {
  url: string;
  label: string;
}
export interface AttachmentFile {
  id: string;
  name: string;
  preview?: boolean;
}

export interface TaskComment {
  id: string;
  by: string;
  at: string;
  role: 'human' | 'agent';
  body: string;
  result: boolean;
  resultVersion?: { attempt: number; head: string | null };
  mentions: string[];
  links: MaterialLink[];
  files: AttachmentFile[];
}
export interface TaskReport {
  id: string;
  kind: 'review' | 'work';
  by: string;
  label: string;
  at: string;
  body: string;
  head: string | null;
  base: string | null;
  verdict: 'pass' | 'changes' | null;
  checks: string;
  decisions: string;
  attempt: number;
}
export interface GitHubPullRequest {
  number: number;
  head: string;
  headRef: string;
  base: string;
  draft: boolean;
  state: 'open' | 'closed';
  author: string;
  merged: boolean;
  mergedBy: string | null;
  merge: string | null;
  mergedAt: string | null;
  baseHead: string | null;
  mergeBase: string | null;
  checks: 'passed' | 'pending' | 'failed' | 'disabled';
  behind: number | null;
  mergeable: boolean | null;
  files: string[];
  checkedAt: string;
  lineChanges: number;
  filesComplete: boolean;
  manual: { by: string; reason: string } | null;
}
interface EventActor {
  by: string;
  at: string;
}
interface ReviewApproval extends EventActor {
  head: string;
  base: string | null;
  note: string;
  route: ReviewRoute;
  source?: 'github' | 'lead' | 'release';
  ciRun?: string;
  github?: string;
}
export interface Release {
  tag: string;
  commit: string;
  at: string;
}
export interface PersonalReleasePreview {
  id: string;
  fingerprint: string;
  develop: string;
  main: string;
  expiresAt: string;
  items: Array<{
    branch: string;
    head: string;
    taskId: number | null;
    title: string;
    pr: number | null;
    files: string[];
    protectedFiles: string[];
    technical: boolean;
  }>;
  releaseFiles: string[];
  releasePr: number | null;
}
export interface PersonalReleaseRun {
  id: string;
  state: 'running' | 'failed' | 'cancelled' | 'done';
  message: string;
  updatedAt: string;
  expiresAt: string;
  progress: Array<{ at: string; text: string; url?: string }>;
}
export interface CompletedTask extends EventActor {
  merge: string;
  head: string;
  pr: number;
  approval: ReviewApproval | null;
  files: string[];
  report: TaskReport | null;
  release?: Release;
}
export type CategoryIcon = 'folder' | 'layout' | 'sound' | 'mechanics' | 'controls' | 'cycle';
export type CategoryColor = 'neutral' | 'violet' | 'aqua' | 'amber' | 'rose' | 'mint';
export interface TaskCategory { name: string; icon: CategoryIcon; color: CategoryColor }

export interface Task {
  archivedAt?: string;
  id: number;
  number: string;
  status: TaskStatus;
  title: string;
  summary: string;
  criteria: string;
  tag: string;
  due: string;
  priority: Priority;
  reviewer: string | null;
  assignee: string | null;
  risk: ReviewRoute;
  route: ReviewRoute | null;
  links: MaterialLink[];
  documentIds: number[];
  delegated: boolean;
  author: string;
  created: string;
  rev: number;
  attempt: number;
  history: (EventActor & { text: string })[];
  attachments?: AttachmentFile[];
  comments: TaskComment[];
  reports: TaskReport[];
  branch?: string | null;
  handoff?: EventActor & { id: string; head: string };
  approval?: ReviewApproval;
  changes?: EventActor & { head: string; version?: string; note: string };
  pr?: GitHubPullRequest;
  syncError?: string;
  reviewRef: string | null;
  leadApprovalAvailable?: boolean;
  protectedChanges: string[];
  completed?: CompletedTask;
}

export type DocumentCategory = 'mechanic' | 'architecture' | 'guide' | 'decision';
export interface DocumentVersion extends EventActor {
  rev: number;
  title: string;
  body: string;
  reason: string;
  approvedBy: string;
  taskId: number | null;
  merge?: string;
}
export interface DocumentFolder {
  id: string;
  category: DocumentCategory;
  parentId: string | null;
  name: string;
}
export interface DocumentRecord {
  id: number;
  category: DocumentCategory;
  folderId?: string | null;
  versions: DocumentVersion[];
}
interface InboxBase extends EventActor {
  source?: 'human' | 'agent';
  id: number;
  title: string;
  body: string;
  state: 'pending' | 'accepted' | 'rejected';
  taskId: number | null;
  resolvedBy?: string;
  resolvedAt?: string;
  decision?: string;
}
export type InboxItem =
  | (InboxBase & {
      type: 'task';
      criteria: string;
      taskFields?: {
        tag: string;
        due: string;
        priority: Priority;
        reviewer: string | null;
        assignee: string | null;
        risk: ReviewRoute;
        links: MaterialLink[];
        documentIds: number[];
        delegated: boolean;
      };
      possibleDuplicate?: { proposalId: number | null; taskId: number | null };
      createdTask?: number;
      attachments?: AttachmentFile[];
    })
  | (InboxBase & {
      type: 'result';
      taskId: number;
      version: NonNullable<TaskComment['resultVersion']>;
      mentions: string[];
      attachments?: AttachmentFile[];
      publishedResult?: string;
    })
  | (InboxBase & {
      type: 'document';
      shared?: boolean;
      documentId: number | null;
      baseRev: number;
      category: DocumentCategory;
      reason: string;
      location?: string;
      publishedDoc?: number;
    });

export type TaskProposal = Extract<InboxItem, { type: 'task' }>;

export interface GithubScan {
  mode: 'github';
  at: string;
  checked: number;
  errors: number;
}
export type GithubScanResult = GithubScan | { mode: 'offline'; checked: 0 };
export type GithubRefreshResult = Task | { problem: string } | Record<string, never>;

export type InboxNotificationKind = 'task' | 'result' | 'document' | 'review' | 'mention' | 'decision';
export interface InboxNotification {
  kind: InboxNotificationKind;
  id: string;
  ref: string;
}
export type InboxUnseen = Record<InboxNotificationKind | 'all', number> & { refs: InboxNotification[] };
export interface Snapshot {
  personalRelease?: boolean;
  labs: {name: string; url: string; mine: boolean; published: boolean | null; preview: string | null}[];
  releaseAt: string | null;
  user: NonNullable<Session['user']>;
  demo: boolean;
  repo: string;
  base: string;
  origin: string;
  people: Member[];
  tasks: Task[];
  taskCategories?: TaskCategory[];
  docs: DocumentRecord[];
  docFolders?: DocumentFolder[];
  inbox: InboxItem[];
  manualEntries: InboxItem[];
  latestRelease?: Release | null;
  orphans: (Pick<GitHubPullRequest, 'number' | 'head' | 'headRef' | 'state' | 'merged' | 'author'> & {
    reason: string;
    target: string;
    at: string;
  })[];
  sync: {
    configured: boolean;
    last?: GithubScan | null;
    deliveries: { status: 'pending' | 'done' | 'failed'; count: number }[];
  };
  unseen: InboxUnseen;
  unseenReviews: InboxNotification[];
}
export interface TokenRecord {
  id: string;
  label: string;
  created: string;
  expires: number;
}
export interface IssuedToken {
  token: string;
  endpoint: string;
  mode: 'agent';
}
