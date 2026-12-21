import type { ISODate } from './dates';
import type { Pace } from './pace';
import type { Route, RouteId } from './rules';

/**
 * The two ways an agreement can catch a team out.
 * `renews`: it carries on, and charges again, unless someone gives notice in time.
 * `ends`: it stops, unless someone asks for more time in time.
 */
export type Kind = 'renews' | 'ends';

/** Kept as written in the contract: 3 months is not 90 days. */
export interface Notice { count: number; unit: 'days' | 'months' }

export interface Money { amount: number; currency: string }

export interface ExtensionAnswers {
  /** The extension needs more money. */
  needsFunds: boolean;
  /** The agreed scope changes. */
  changesScope: boolean;
  /** The only reason is to spend what is left over. */
  onlyToSpend: boolean;
}

/** A letter the person says they sent. */
export type AgreementRequest =
  | { kind: 'cancel'; sentOn: ISODate; /** The other side confirmed it in writing. */ confirmedOn?: ISODate }
  | { kind: 'extend'; route: RouteId; newEndDate: ISODate; sentOn: ISODate };

export interface Terms {
  kind: Kind;
  /** The day it renews, or the day it ends. */
  endDate: ISODate;
  ruleId: string;
  /** Needed unless a built-in rule sets the notice. */
  notice?: Notice;
  customMaxMonths?: number;
  /** `renews` only: how long each renewal locks the team in, and what it costs. */
  renewMonths?: number;
  cost?: Money;
  /** `renews` only: how long moving to something else would take, as the team guesses it. */
  leadWeeks?: number;
  /** `renews` only: someone decided to let this renewal happen. */
  keep?: boolean;
  /** The one-time extension some grant rules allow has already been spent. */
  oneTimeUsed: boolean;
  /** The terms rule out that one-time extension. */
  oneTimeProhibited: boolean;
  request?: AgreementRequest;
}

/** One Jira issue, cut down to what the engine needs. */
export interface WorkItem {
  id: string;
  key: string;
  summary: string;
  done: boolean;
  dueDate?: ISODate;
  statusName?: string;
  assignee?: string;
  parentId?: string;
}

export type Status =
  | 'no-work'    // nothing linked, and no hurry yet
  | 'done'       // ends: everything linked is finished
  | 'on-track'   // dated work finishes in time
  | 'at-risk'    // planned in time, but past work here usually ran late by more than the room left
  | 'unclear'    // it may fit, but something has no date or cannot be seen
  | 'decide'     // renews: the answer is needed now
  | 'start-now'  // renews: no dated work yet, and it has to begin now to be ready in time
  | 'ask-now'    // work will not finish in time, and there is still time to speak up
  | 'too-late'   // the last day to speak up has passed
  | 'requested'  // a letter that covers the work has been sent
  | 'gap'        // renews: cancelled, but it stops before the work is finished
  | 'kept'       // renews: someone chose to renew
  | 'closed'     // renews: cancelled and over
  | 'ended';     // the end or renewal date has passed

/** Most urgent first. */
const STATUS_ORDER: Status[] = [
  'gap', 'ask-now', 'decide', 'at-risk', 'start-now', 'too-late', 'ended', 'requested', 'unclear', 'no-work', 'on-track', 'kept', 'done', 'closed',
];

/** Sorts the most urgent first. A plan that will probably fail is as urgent as one that already has, so the nearer date wins. */
export const byUrgency = (a: Assessment, b: Assessment): number => {
  const rank = (s: Status) => STATUS_ORDER.indexOf(s === 'at-risk' ? 'ask-now' : s);
  return rank(a.status) - rank(b.status) || a.askBy.localeCompare(b.askBy);
};

export interface Assessment {
  status: Status;
  kind: Kind;
  today: ISODate;
  endDate: ISODate;
  /** Last day to speak up under the route that applies, and the Friday before if that is a weekend. */
  askBy: ISODate;
  askByWeekday: ISODate;
  daysToAskBy: number;
  /** Last day to begin, so the work is ready by the last day to cancel. Only until the work has dates of its own. */
  startBy?: ISODate;
  route: Route;
  /** Set when an easier route exists but is closed to this agreement. */
  routeNote?: string;
  /** The date the linked work has to beat: the last day to cancel, or the end date. */
  limit: ISODate;
  projectedFinish?: ISODate;
  /** Days past `limit`. Zero or negative means it fits. */
  daysOver?: number;
  /** The unfinished issue that sets the projected finish. */
  driver?: WorkItem;
  /** The finish to expect if this work runs as late as past work did. Only when past work ran late. */
  likelyFinish?: ISODate;
  /** How past work went, when there is enough of it to say. */
  /** How many past items would have finished in time with as much room as this plan has. */
  odds?: { made: number; of: number };
  pace?: Pace;
  /** The weekday to aim for, with room for delays like past ones if there is time, and the open work due after it. */
  aimFor: ISODate;
  toMove: WorkItem[];
  late: WorkItem[];
  undated: WorkItem[];
  overdue: WorkItem[];
  openCount: number;
  doneCount: number;
  hiddenCount: number;
  headline: string;
  reasons: string[];
}
