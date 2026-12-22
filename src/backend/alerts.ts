import { daysBetween, formatShort, plural, todayIn, type Assessment, type Status } from '../engine';
import type { Agreement } from '../shared';
import { addComment, getIssues } from './jira';
import { agreementOfIssue } from './service';
import { getAlert, listAgreements, putAlert, type AlertState } from './store';
import { publish, publishAll } from './graph';
import { markWork } from './marks';
import { loadAgreement, loadAgreements, type Loaded } from './views';

/** Remind again when this many days are left. */
const REMIND_AT = [7, 1];

/** The same warning on the same work item is not repeated within this many days, so dates moved back and forth don't fill it with comments. */
const QUIET_DAYS = 7;

const BAD: Status[] = ['start-now', 'at-risk', 'decide', 'ask-now', 'too-late', 'gap'];


/**
 * Decides whether to speak. Speaks when the answer turns bad, when the last day
 * moves earlier while it is already bad, and at 7 days and 1 day left. A warning
 * already given on the same work item in the last week is not given again.
 */
export function nextAlert(prev: AlertState | undefined, a: Assessment, issueId?: string) {
  const bad = BAD.includes(a.status);
  const turned = bad && (prev?.status !== a.status || a.askBy < prev.askBy);
  const said = prev?.said;
  const repeat = !!said && said.status === a.status && said.askBy === a.askBy && said.issueId === issueId && daysBetween(said.on, a.today) < QUIET_DAYS;
  const canAct = a.status === 'ask-now' || a.status === 'decide';
  const step = canAct ? REMIND_AT.filter((d) => a.daysToAskBy <= d).at(-1) : undefined;
  const reminded = prev?.askBy === a.askBy ? prev.remindedAt : undefined;
  const due = step !== undefined && (reminded === undefined || step < reminded);
  const remindedAt = step ?? reminded;
  const speak = (turned && !repeat) || due;
  const nowSaid = speak ? { status: a.status, askBy: a.askBy, on: a.today, ...(issueId ? { issueId } : {}) } : said;
  return { speak, state: { status: a.status, askBy: a.askBy, ...(remindedAt !== undefined ? { remindedAt } : {}), ...(nowSaid ? { said: nowSaid } : {}) } };
}

export function alertText(g: Agreement, a: Assessment): string[] {
  const { kind, endDate } = g.terms;
  const left = (a.status === 'ask-now' || a.status === 'decide' || a.status === 'at-risk') && a.daysToAskBy > 0 ? ` ${plural(a.daysToAskBy, 'day')} left.` : '';
  // Cost is left out: people who can read this work item may not be meant to see it.
  const what = `"${g.name}" ${kind === 'renews' ? (a.status === 'gap' ? 'was cancelled and stops' : 'renews by itself') : 'ends'} on ${formatShort(endDate)}.`;
  const over = a.daysOver && a.daysOver > 0
    ? ` This work finishes ${plural(a.daysOver, 'day')} after ${kind === 'ends' || a.status === 'gap' ? 'that' : 'the last day to cancel'}.` : '';
  const usual = a.status === 'at-risk' ? a.reasons.filter((r) => r.startsWith('The plan finishes') || r.startsWith('Past work')).join(' ') : '';
  return [what + over, a.headline + left, usual, a.routeNote ?? ''].filter(Boolean);
}

/** Compares with what people were last told and comments on the issue that sets the finish date. */
async function tell(g: Agreement, { assessment: a, items }: Loaded): Promise<boolean> {
  const prev = await getAlert(g.id);
  // With no dated work open, say it on the linked item people are most likely to be watching.
  const where = a.driver ?? items.find((i) => !i.done) ?? items[0];
  const { speak, state } = nextAlert(prev, a, where?.id);
  if (JSON.stringify(prev) === JSON.stringify(state)) return false;
  // Saved first: if the comment fails, silence is better than repeating it on every change.
  await putAlert(g.id, state);
  await markWork(g, a);
  if (speak && g.notify && where) await addComment(where.id, alertText(g, a));
  return true;
}

interface IssueEvent { issue?: { id?: string | number }; changelog?: { items?: { field?: string; fieldId?: string }[] } }
const MATTERS = new Set(['duedate', 'status', 'resolution', 'parent', 'issueparentassociation', 'project']);

/** Skips a change only when the event clearly lists fields that can't move a date. */
export function worthChecking(e: IssueEvent): boolean {
  const items = e.changelog?.items;
  if (!Array.isArray(items) || !items.length) return true;
  return items.some((i) => MATTERS.has((i.fieldId ?? '').toLowerCase()) || MATTERS.has((i.field ?? '').toLowerCase()));
}

export async function onIssueUpdated(e: IssueEvent): Promise<void> {
  const id = e.issue?.id;
  if (id === undefined || !worthChecking(e)) return;
  const [issue] = await getIssues([String(id)], 'app');
  const hit = issue && (await agreementOfIssue(issue));
  if (!hit) return;
  const loaded = await loadAgreement(hit.agreement, todayIn('UTC'), 'app');
  if (await tell(hit.agreement, loaded)) await publish(hit.agreement, loaded.assessment);
}

/** Time passing changes answers too, even when nobody touches Jira. */
export async function daily(): Promise<void> {
  const today = todayIn('UTC');
  const agreements = await listAgreements();
  const loaded = await loadAgreements(agreements, today, 'app');
  for (const g of agreements) {
    try {
      const now = loaded.get(g.id)!;
      // Labels are repeated daily, so one that could not be saved is put right.
      if (!(await tell(g, now))) await markWork(g, now.assessment);
    } catch (e) {
      console.error(`Daily check failed for agreement ${g.id}`, e);
    }
  }
  await publishAll(today);
  console.log(`Daily check done: ${agreements.length} agreements`);
}
