import { daysBetween, type ISODate } from './dates';

/** A finished work item that had a due date. */
export interface PastItem { key: string; summary: string; due: ISODate; finished: ISODate }

/** How finished work in this project compared with its due dates. About the project, never about a person. */
export interface Pace {
  count: number;
  lateCount: number;
  /** The middle value, so one very late item can't change the answer. Zero or negative means on time. */
  typicalDays: number;
  /** Most recent first. */
  items: PastItem[];
}

/** Below this, a pattern could be luck, so nothing is said. */
export const MIN_PAST = 8;

export const daysLate = (p: PastItem): number => daysBetween(p.due, p.finished);

export function paceOf(past: PastItem[]): Pace | undefined {
  if (past.length < MIN_PAST) return undefined;
  const days = past.map(daysLate).sort((a, b) => a - b);
  const mid = days.length >> 1;
  // With an even count, take the smaller middle value: never overstate how late a team is.
  const typicalDays = days.length % 2 ? days[mid]! : days[mid - 1]!;
  return { count: past.length, lateCount: days.filter((d) => d > 0).length, typicalDays, items: past };
}

/** How many finished items would have made it with this many days to spare. A count, not a promise. */
export const madeItWith = (pace: Pace, spareDays: number): number => pace.items.filter((p) => daysLate(p) <= spareDays).length;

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
