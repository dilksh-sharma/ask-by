import { daysBetween, type ISODate } from './dates';

/** A finished work item that had a due date. */
export interface PastItem {
  key: string; summary: string;
  /** The date it was planned for. If the date was later pushed back, this is still the first one. */
  due: ISODate;
  finished: ISODate;
  /** The later date Jira shows now, if the due date was pushed back. */
  movedTo?: ISODate;
}

/** How finished work in this project compared with its due dates. About the project, never about a person. */
export interface Pace {
  count: number;
  lateCount: number;
  /** Late items that look on time in Jira, only because their due date was pushed back. */
  hiddenLate: number;
  /** The middle value, so one very late item can't change the answer. Zero or negative means on time. */
  typicalDays: number;
  /** Most recent first. */
  items: PastItem[];
}

/** Below this, a pattern could be luck, so nothing is said. */
export const MIN_PAST = 8;

export const daysLate = (p: PastItem): number => daysBetween(p.due, p.finished);

/** Late against its first date, but on time against the date Jira shows now. */
export const looksOnTime = (p: PastItem): boolean => p.movedTo !== undefined && p.finished > p.due && p.finished <= p.movedTo;

export function paceOf(past: PastItem[]): Pace | undefined {
  if (past.length < MIN_PAST) return undefined;
  const days = past.map(daysLate).sort((a, b) => a - b);
  const mid = days.length >> 1;
  // With an even count, take the smaller middle value: never overstate how late a team is.
  const typicalDays = days.length % 2 ? days[mid]! : days[mid - 1]!;
  return { count: past.length, lateCount: days.filter((d) => d > 0).length, hiddenLate: past.filter(looksOnTime).length, typicalDays, items: past };
}

/** "9 of the last 11 items were late, and 3 of those look on time in Jira because their due date was moved" */
export const latenessText = ({ count, lateCount, hiddenLate }: Pace): string =>
  `${lateCount} of the last ${count} items were late${hiddenLate ? `, and ${hiddenLate} of those ${hiddenLate === 1 ? 'looks' : 'look'} on time in Jira because the due date was moved` : ''}`;

/** How many finished items would have made it with this many days to spare. A count, not a promise. */
export const madeItWith = (pace: Pace, spareDays: number): number => pace.items.filter((p) => daysLate(p) <= spareDays).length;

/** A plan is called a gamble below this share of past items, and new dates aim to reach it. */
export const GOOD_ODDS = 0.75;

/** Days to leave spare so that at least three in four past items would have made it. */
export function roomFor(pace: Pace): number {
  const days = pace.items.map(daysLate).sort((a, b) => a - b);
  return Math.max(0, days[Math.ceil(days.length * GOOD_ODDS) - 1]!);
}

export interface TrackRecord { planOff: number; estimateOff: number }

/**
 * Tests the estimate on the team's own finished work. Each item is estimated from the others only,
 * never from itself, then compared with the day it really finished. Average days off, either way.
 */
export function trackRecord(pace: Pace): TrackRecord | undefined {
  const days = pace.items.map(daysLate);
  const off = days.map((d, i) => {
    const rest = days.filter((_, j) => j !== i).sort((a, b) => a - b);
    const typical = rest[Math.floor((rest.length - 1) / 2)]!;
    return Math.abs(d - Math.max(0, typical));
  });
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const planOff = Math.round(mean(days.map(Math.abs)));
  const estimateOff = Math.round(mean(off));
  return planOff > estimateOff ? { planOff, estimateOff } : undefined;
}
