import { CUSTOM_RULE, draftProblems, formatShort, isISODate, movesToFit, byUrgency, renewalText, suggestedEnd, todayIn, trackRecord, whatIf, writeDraft, type Assessment, type DraftInput } from '../engine';
import type { AgreementView } from '../shared';
import { UserError, getIssues } from './jira';
import { agreementOfIssue, ledger, type Who } from './service';

// Read-only actions shared by the Rovo agent and the MCP server. They run as the
// person asking and return finished wording, so the model has no date to work out.

interface RovoPayload { [k: string]: unknown; context?: { jira?: { issueKey?: string } } }
interface RovoContext { principal?: { accountId?: string }; accountId?: string }

const checked = ({ pace }: Assessment) => {
  const r = pace && trackRecord(pace);
  return r ? { howGoodTheEstimateIs: `Tested on this project's own finished work: due dates were off by ${r.planOff} days on average, this estimate by ${r.estimateOff}` } : {};
};

const who = (c?: RovoContext): Who => ({ accountId: c?.principal?.accountId ?? c?.accountId ?? 'unknown', today: todayIn('UTC') });
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** The work item they named, else the one on screen. */
const keyOf = (p: RovoPayload) => (str(p.issueKey) || str(p.context?.jira?.issueKey)).toUpperCase();

const answer = (a: Assessment) => ({
  status: a.status,
  answer: a.headline,
  [a.kind === 'renews' ? 'renewsOn' : 'endsOn']: a.endDate,
  [a.kind === 'renews' ? 'lastDayToCancel' : 'lastDayToAsk']: a.askBy,
  ...(a.askByWeekday !== a.askBy ? { lastWeekdayBefore: a.askByWeekday } : {}),
  daysLeft: a.daysToAskBy,
  ...(a.startBy ? { startWorkBy: a.startBy } : {}),
  ...(a.projectedFinish ? { workFinishes: a.projectedFinish, workMustFinishBy: a.limit, daysTooLate: Math.max(0, a.daysOver ?? 0) } : {}),
  ...(a.likelyFinish ? { likelyFinishGoingByPastWork: a.likelyFinish, pastWork: `${a.pace!.lateCount} of the last ${a.pace!.count} finished items in this project were late, usually by ${a.pace!.typicalDays} days`, ...checked(a) } : {}),
  ...(movesToFit(a).length ? { toFinishInTime: movesToFit(a).map((m) => ({ workItem: m.key, summary: m.summary, dueNow: m.from, mustFinishBy: m.to })) } : {}),
  why: a.reasons,
  rule: `Notice is due ${a.route.noticeText} before${a.route.source ? ` (${a.route.source.cite})` : ', from the contract'}`,
});

const describe = ({ agreement: g, assessment }: AgreementView) => ({
  agreement: g.name,
  ...(g.reference ? { reference: g.reference } : {}),
  ...(g.party ? { with: g.party } : {}),
  ...(g.noticeTo ? { noticeGoesTo: g.noticeTo } : {}),
  ...(renewalText(g.terms) ? { eachRenewal: renewalText(g.terms) } : {}),
  ...(g.clause ? { contractSays: g.clause } : {}),
  project: g.projectKey,
  ...answer(assessment),
});

/** Finds one agreement by name, reference or work item key, else from the issue the person is looking at. */
async function find(p: RovoPayload, w: Who): Promise<AgreementView> {
  const { agreements } = await ledger(w);
  const q = str(p.agreement).toLowerCase();
  if (q) {
    const exact = agreements.filter((v) => [v.agreement.name, v.agreement.reference].some((s) => s.toLowerCase() === q));
    const hits = exact.length ? exact : agreements.filter((v) => `${v.agreement.name} ${v.agreement.reference}`.toLowerCase().includes(q));
    if (hits.length === 1) return hits[0]!;
    if (hits.length > 1) throw new UserError(`Several agreements match: ${hits.map((v) => v.agreement.name).join('; ')}. Ask which one.`);
  }
  const key = keyOf(p);
  if (key) {
    const [issue] = await getIssues([key], 'user');
    const hit = issue && (await agreementOfIssue(issue));
    const view = hit && agreements.find((v) => v.agreement.id === hit.agreement.id);
    if (view) return view;
    if (!q) throw new UserError(`${key} isn't linked to an agreement you can see.`);
  }
  throw new UserError(q ? `No agreement you can see matches "${str(p.agreement)}".` : 'Say which agreement or work item you mean.');
}

/** Turns expected problems into an answer the agent can pass on. Real faults still fail. */
const action = <T>(run: (p: RovoPayload, w: Who) => Promise<T>) => async (p: RovoPayload, c?: RovoContext) => {
  try {
    return await run(p ?? {}, who(c));
  } catch (e) {
    if (e instanceof UserError) return { problem: e.message };
    throw e;
  }
};

export const listAgreementsAction = action(async (_p, w) => {
  const { agreements } = await ledger(w);
  return {
    today: w.today,
    agreements: agreements
      .sort((a, b) => byUrgency(a.assessment, b.assessment))
      .slice(0, 25).map(describe),
    total: agreements.length,
  };
});

export const checkAgreementAction = action(async (p, w) => describe(await find(p, w)));

export const whatIfAction = action(async (p, w) => {
  const date = str(p.newDueDate);
  if (!isISODate(date)) throw new UserError('Give the new date as YYYY-MM-DD.');
  const view = await find(p, w);
  const key = keyOf(p);
  const item = view.items.find((i) => i.key === key);
  if (!item) throw new UserError('Say which linked work item would move.');
  const after = whatIf(view.agreement.terms, view.items, w.today, item.id, date, view.assessment.hiddenCount, view.assessment.pace);
  return {
    question: `${item.key} due ${item.dueDate ? `${formatShort(date)} instead of ${formatShort(item.dueDate)}` : formatShort(date)}`,
    before: answer(view.assessment), after: answer(after), note: 'Nothing was changed in Jira.',
  };
});

export const draftAction = action(async (p, w) => {
  const { agreement: g, assessment } = await find(p, w);
  const wanted = str(p.newEndDate);
  if (wanted && !isISODate(wanted)) throw new UserError('Give the new end date as YYYY-MM-DD.');
  const cancel = p.cancel === true;
  if (g.terms.kind === 'renews' && typeof p.cancel !== 'boolean') throw new UserError('Ask whether they want to cancel it or ask for a shorter renewal.');
  const input: DraftInput = {
    kind: cancel ? 'cancel' : 'extend',
    name: g.name, reference: g.reference, party: g.party, noticeTo: g.noticeTo, reason: str(p.reason),
    newEndDate: wanted || suggestedEnd(g.terms, assessment),
    answers: { needsFunds: p.needsMoreFunds === true, changesScope: p.changesScope === true, onlyToSpend: false },
  };
  const problems = draftProblems(g.terms, assessment, input);
  if (problems.length) return { problem: problems.join(' ') };
  const d = writeDraft(g.terms, assessment, input);
  return {
    subject: d.subject, letter: d.body, sendBy: d.askBy,
    confirmBeforeSending: g.terms.kind === 'renews'
      ? ['The contract accepts notice sent this way, to this address.', 'The renewal date and notice period match the contract.']
      : [
        ...(input.answers.needsFunds ? [] : ['No more money is needed.']),
        ...(input.answers.changesScope ? [] : ['The agreed scope stays the same.']),
        ...(g.terms.ruleId === CUSTOM_RULE ? [] : ['This is not only to spend leftover funds.']),
        'The agreement allows more time.',
      ],
    note: 'This is a draft. Nothing was sent.',
  };
});
