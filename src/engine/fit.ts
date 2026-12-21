import { assess } from './assess';
import { daysBetween, type ISODate } from './dates';
import type { Pace } from './pace';
import type { Assessment, Terms, WorkItem } from './types';

export interface Move { id: string; key: string; summary: string; from: ISODate; to: ISODate }

/**
 * The smallest set of date changes that makes the work finish in time, leaving room
 * for delays like the project's past ones when there are enough days left for that.
 * Whether people can really finish sooner is their call, so this only proposes.
 */
export function movesToFit(a: Assessment): Move[] {
  if (a.limit < a.today || !['ask-now', 'gap', 'at-risk'].includes(a.status)) return [];
  // A child without its own date follows its parent, so only items with a date can move.
  return a.toMove.flatMap(({ id, key, summary, dueDate }) => (dueDate ? [{ id, key, summary, from: dueDate, to: a.aimFor }] : []))
    .sort((x, y) => y.from.localeCompare(x.from) || x.key.localeCompare(y.key));
}

export const daysSooner = (m: Pick<Move, 'from' | 'to'>): number => daysBetween(m.to, m.from);

/** The same assessment with several items on new dates. Nothing is saved. */
export function withMoves(terms: Terms, items: WorkItem[], today: ISODate, moves: Pick<Move, 'id' | 'to'>[], hiddenCount = 0, pace?: Pace): Assessment {
  const to = new Map(moves.map((m) => [m.id, m.to]));
  return assess(terms, items.map((i) => (to.has(i.id) ? { ...i, dueDate: to.get(i.id)! } : i)), today, hiddenCount, pace);
}
