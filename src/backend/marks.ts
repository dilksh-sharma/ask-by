import type { Assessment, Status } from '../engine';
import type { Agreement } from '../shared';
import { clearProperty, setProperty } from './jira';

/** Plain words for Jira search. Anything not listed needs nothing from anyone. */
const WORD: Partial<Record<Status, string>> = {
  'ask-now': 'late', gap: 'late', 'too-late': 'too-late', 'at-risk': 'likely-late', 'start-now': 'start-now', decide: 'decide',
};

export const markOf = (g: Agreement, a: Assessment) => ({ status: WORD[a.status] ?? 'ok', lastDay: a.askBy, agreement: g.name });

async function each(ids: string[], run: (id: string) => Promise<void>): Promise<void> {
  for (let i = 0; i < ids.length; i += 20) {
    const done = await Promise.allSettled(ids.slice(i, i + 20).map(run));
    const failed = done.filter((d) => d.status === 'rejected');
    if (failed.length) console.error(`Could not update the search label on ${failed.length} work items`, failed[0]!.reason);
  }
}

/**
 * Puts the answer on the linked work items, so Jira filters, boards and automation can use it.
 * A failure here never blocks the change that caused it. Cost is left out, as in comments.
 */
export const markWork = (g: Agreement, a: Assessment): Promise<void> => {
  const value = markOf(g, a);
  return each(g.issueIds, (id) => setProperty(id, value));
};

export const unmarkWork = (issueIds: string[]): Promise<void> => each(issueIds, clearProperty);
