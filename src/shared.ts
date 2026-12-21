// Shapes that cross between the backend and the UI.
import type { Assessment, Kind, Money, Notice, Terms, WorkItem } from './engine';

export interface HistoryEntry { at: string; text: string }

export interface Agreement {
  id: string;
  projectId: string;
  projectKey: string;
  name: string;
  reference: string;
  /** Who it is with: a supplier, landlord, client or funder. */
  party: string;
  /** Where the contract says notice must go. */
  noticeTo: string;
  terms: Terms;
  /** The contract's own sentence about notice, when it was read from the text. */
  clause?: string;
  issueIds: string[];
  /** Publish the agreement's name, dates and status to Teamwork Graph for everyone on the site. */
  shareInSearch: boolean;
  /** Comment on the Jira issue when the answer changes for the worse. */
  notify: boolean;
  createdAt: string;
  updatedAt: string;
  history: HistoryEntry[];
  /** Issues the demo loader made, so that removing the demo deletes those and nothing else. */
  demoIssueIds?: string[];
}

export interface AgreementView { agreement: Agreement; items: WorkItem[]; assessment: Assessment; canAdmin: boolean }

export interface AgreementInput {
  id?: string;
  projectId: string;
  name: string;
  reference: string;
  party: string;
  noticeTo: string;
  kind: Kind;
  endDate: string;
  ruleId: string;
  notice?: Notice;
  renewMonths?: number;
  cost?: Money;
  leadWeeks?: number;
  clause?: string;
  customMaxMonths?: number;
  oneTimeUsed: boolean;
  oneTimeProhibited: boolean;
  shareInSearch: boolean;
  notify: boolean;
}

/** What to do about a renewal, or about a letter already sent. */
export type Decision = 'keep' | 'undo-keep' | 'next-term';
export type Outcome = 'approved' | 'confirmed' | 'declined' | 'withdrawn';

export interface Project {
  id: string; key: string; name: string; type?: string;
  /** The person can both load the samples here and remove them again. */
  samples?: boolean;
}

export interface Ledger { agreements: AgreementView[]; projects: Project[] }

export interface Panel {
  issueId: string;
  issueKey: string;
  view: AgreementView | null;
  /** The issue is covered through this parent rather than linked itself. */
  viaParent?: string;
  choices: { id: string; name: string }[];
  canEdit: boolean;
}
