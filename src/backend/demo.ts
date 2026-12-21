import { addDays, assess, paceOf, type Terms, type ISODate } from '../engine';
import type { Agreement } from '../shared';
import { UserError, createIssues, dayCreated, deleteIssue, finishIssue, getProject, projectAccess, setDueDate, taskTypeId } from './jira';
import { deleteAgreement, listAgreements, putAgreement, putLinks } from './store';
import { unpublish } from './graph';
import { markWork } from './marks';
import type { Who } from './service';
import { loadAgreements } from './views';

// Made-up agreements with dates counted from today, so the demo tells the same
// story whenever it is loaded.

interface DemoAgreement {
  name: string; reference: string; party: string; noticeTo?: string;
  terms: Terms;
  work: { summary: string; dueDate?: ISODate; done?: boolean }[];
}

/** First date on or after `d` whose last day to act (`notice` days earlier) is a Sunday. */
function endWithSundayCutoff(d: ISODate, notice: number): ISODate {
  while (new Date(`${addDays(d, -notice)}T00:00:00Z`).getUTCDay() !== 0) d = addDays(d, 1);
  return d;
}

/**
 * Finished work that shows a pattern: usually 12 days late. Jira records the finish as the
 * moment it is moved to Done, so each due date is set this many days before today.
 * Some are then moved to today, as teams do, which makes them look on time in Jira.
 */
const PAST_WORK: [summary: string, daysLate: number, dateMoved?: 'moved'][] = [
  ['Move payroll to the new provider', 18], ['Set up the new phone system', 16], ['Switch the expenses tool', 15, 'moved'],
  ['Replace the meeting room screens', 14], ['Move the shared calendar', 13], ['Close the old storage account', 12],
  ['Order laptops for new starters', 12, 'moved'], ['Update the onboarding guide', 11, 'moved'], ['Review the travel policy', 0], ['Tidy up supplier records', -2],
];

export function demoAgreements(today: ISODate): DemoAgreement[] {
  const day = (n: number) => addDays(today, n);
  const helpdesk = endWithSundayCutoff(day(112), 90);
  const website = endWithSundayCutoff(day(95), 30);
  const base = { ruleId: 'custom', oneTimeUsed: false, oneTimeProhibited: false };
  const renews = { ...base, kind: 'renews' as const, renewMonths: 12 };
  const ends = { ...base, kind: 'ends' as const };
  const usd = (amount: number) => ({ amount, currency: 'USD' });
  return [
    {
      name: 'Helpdesk software', reference: 'DEMO-2231', party: 'Example Desk Inc.', noticeTo: 'contracts@example.com, in writing',
      terms: { ...renews, endDate: helpdesk, notice: { count: 90, unit: 'days' }, cost: usd(48000) },
      work: [
        { summary: 'Choose the new helpdesk', dueDate: day(-6), done: true },
        { summary: 'Move tickets and macros to the new helpdesk', dueDate: addDays(helpdesk, -90 - 2) },
        { summary: 'Train the support team', dueDate: addDays(helpdesk, -90 - 9) },
      ],
    },
    {
      name: 'Office cleaning', reference: 'DEMO-0417', party: 'Example Cleaning Ltd', noticeTo: 'Recorded post to the registered office',
      terms: { ...renews, endDate: day(140), notice: { count: 3, unit: 'months' }, cost: usd(14400), leadWeeks: 6 },
      work: [{ summary: 'Get two other cleaning quotes' }],
    },
    {
      name: 'Design tool licences', reference: 'DEMO-1180', party: 'Example Design Co.',
      terms: { ...renews, endDate: day(24), notice: { count: 30, unit: 'days' }, cost: usd(9600) },
      work: [{ summary: 'Check who still uses the design tool', dueDate: day(10) }],
    },
    {
      name: 'Clinic website rebuild', reference: 'DEMO-3310', party: 'Example Clinic', noticeTo: 'The client project lead, by email',
      terms: { ...ends, endDate: website, notice: { count: 30, unit: 'days' } },
      work: [
        { summary: 'Design the booking pages', dueDate: day(30) },
        { summary: 'Move patient forms and launch', dueDate: addDays(website, -18) },
      ],
    },
    {
      name: 'Soil carbon research grant', reference: 'DEMO-1874', party: 'National Science Foundation',
      terms: { ...ends, endDate: day(76), ruleId: 'nsf', oneTimeUsed: true },
      work: [
        { summary: 'Collect winter soil cores', dueDate: day(20) },
        { summary: 'Lab analysis of carbon content', dueDate: day(97) },
      ],
    },
  ];
}

/** Labels the samples for Jira search straight away, instead of waiting for the daily check. */
async function label(made: Agreement[], today: ISODate): Promise<void> {
  // Jira search can take a moment to list new work, so fall back to the past work just created.
  const known = paceOf(PAST_WORK.map(([summary, late]) => ({ key: '', summary, due: addDays(today, -late), finished: today })));
  try {
    const loaded = await loadAgreements(made, today, 'app');
    await Promise.all(made.map((g) => {
      const { items, hidden, assessment: a } = loaded.get(g.id)!;
      return markWork(g, a.pace ? a : assess(g.terms, items, today, hidden, known));
    }));
  } catch (e) {
    console.error('Could not label the sample work', e); // the samples are loaded, and the daily check tries again
  }
}

async function requireAdmin(projectId: unknown): Promise<string> {
  if (typeof projectId !== 'string' || !/^\d+$/.test(projectId)) throw new UserError('Choose a Jira project.');
  if (!(await projectAccess(projectId)).admin) throw new UserError('Only a project admin can load or remove sample agreements.');
  return projectId;
}

/** Past work belongs to the project, not to an agreement. This one only remembers it, for "Remove". */
async function addPast(agreement: Agreement, typeId: string, today: ISODate): Promise<void> {
  // Counted from the day Jira will record as the finish, which can differ from the browser's.
  const finish = (await dayCreated(agreement.issueIds[0]!)) ?? today;
  const ids = await createIssues(agreement.projectId, typeId, PAST_WORK.map(([summary, late]) => ({ summary, dueDate: addDays(finish, -late) })));
  agreement.demoIssueIds = [...agreement.issueIds, ...ids];
  await putAgreement(agreement);
  await Promise.all(PAST_WORK.map(async ([, , moved], i) => {
    if (moved) await setDueDate(ids[i]!, finish);
    await finishIssue(ids[i]!);
  }));
}

export async function loadDemo(projectId: unknown, who: Who): Promise<void> {
  const project = await getProject(await requireAdmin(projectId));
  if ((await listAgreements()).some((g) => g.projectId === project.id && g.demoIssueIds)) throw new UserError('Sample agreements are already in this project. Remove them first.');
  const typeId = await taskTypeId(project.id);

  const loaded: Agreement[] = [];
  for (const [n, d] of demoAgreements(who.today).entries()) {
    const ids = await createIssues(project.id, typeId, d.work);
    const at = new Date().toISOString();
    const agreement: Agreement = {
      id: crypto.randomUUID(), projectId: project.id, projectKey: project.key,
      name: d.name, reference: d.reference, party: d.party, noticeTo: d.noticeTo ?? '', terms: d.terms,
      issueIds: ids, demoIssueIds: ids, shareInSearch: false, notify: true,
      createdAt: at, updatedAt: at, history: [{ at, text: 'Loaded as demo data' }],
    };
    // The agreement is saved before anything else can fail, so "Remove demo" always finds its issues.
    await putAgreement(agreement);
    await putLinks(agreement, ids, []);
    await Promise.all(d.work.map((w, i) => (w.done ? finishIssue(ids[i]!) : undefined)));
    if (n === 0) await addPast(agreement, typeId, who.today);
    loaded.push(agreement);
  }
  await label(loaded, who.today);
}

/** Deletes only the agreements and issues the loader itself made. */
export async function removeDemo(projectId: unknown): Promise<void> {
  const id = await requireAdmin(projectId);
  for (const g of (await listAgreements()).filter((x) => x.projectId === id && x.demoIssueIds)) {
    await Promise.all(g.demoIssueIds!.map(deleteIssue));
    await deleteAgreement(g);
    await unpublish(g.id);
  }
}
