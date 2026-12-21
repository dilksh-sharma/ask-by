import { CUSTOM_RULE, assess, draftProblems, formatShort, isISODate, latenessText, movesToFit, byUrgency, readContract, renewalText, suggestedEnd, todayIn, trackRecord, whatIf, writeDraft, type Assessment, type DraftInput, type Notice } from '../engine';
import type { AgreementInput, AgreementView, Project } from '../shared';
import { UserError, adminProjects, getIssues } from './jira';
import { agreementOfIssue, ledger, linkIssues, moveDates, readTerms, saveAgreement, type Who } from './service';
import { listAgreements } from './store';

// Actions shared by the Rovo agent and the MCP server. They run as the person asking
// and return finished wording, so the model has no date to work out. The two that change
// something only accept dates that another action returned first, for the person to see.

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

/** "LAB-2 to 2027-01-08; LAB-3 to 2027-01-08" */
const datesText = (moves: { key: string; to: string }[]) => moves.map((m) => `${m.key} to ${m.to}`).join('; ');

const answer = (a: Assessment) => ({
  status: a.status,
  answer: a.headline,
  [a.kind === 'renews' ? 'renewsOn' : 'endsOn']: a.endDate,
  [a.kind === 'renews' ? 'lastDayToCancel' : 'lastDayToAsk']: a.askBy,
  ...(a.askByWeekday !== a.askBy ? { lastWeekdayBefore: a.askByWeekday } : {}),
  daysLeft: a.daysToAskBy,
  ...(a.startBy ? { startWorkBy: a.startBy } : {}),
  ...(a.projectedFinish ? { workFinishes: a.projectedFinish, workMustFinishBy: a.limit, daysTooLate: Math.max(0, a.daysOver ?? 0) } : {}),
  ...(a.likelyFinish ? { likelyFinishGoingByPastWork: a.likelyFinish, pastWork: `Work in this project usually finishes ${a.pace!.typicalDays} days late. ${latenessText(a.pace!)}.`, ...checked(a) } : {}),
  ...(a.odds ? { oddsGoingByPastWork: `${a.odds.made} of the last ${a.odds.of} finished items would have made it with this much room` } : {}),
  ...(movesToFit(a).length ? { toFinishInTime: movesToFit(a).map((m) => ({ workItem: m.key, summary: m.summary, dueNow: m.from, mustFinishBy: m.to })), datesToConfirm: datesText(movesToFit(a)) } : {}),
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

const parts = (v: unknown) => str(v).split(/[;,\n]/).map((x) => x.trim().replace(/\s+/g, ' ').toUpperCase()).filter(Boolean).sort().join(';');

/** Writes the dates that make the work fit, if they are still the ones the person was shown. */
export const changeDatesAction = action(async (p, w) => {
  const view = await find(p, w);
  const moves = movesToFit(view.assessment);
  if (!moves.length) throw new UserError('No dates need to change for this agreement.');
  if (parts(p.datesToConfirm) !== parts(datesText(moves)))
    throw new UserError(`Nothing was changed. Show the person these dates and ask first: ${datesText(moves)}.`);
  const after = await moveDates(view.agreement.id, moves, w);
  return { changedInJira: moves.map((m) => ({ workItem: m.key, from: m.from, to: m.to })), ...describe(after) };
});

async function projectFor(p: RovoPayload): Promise<Project> {
  const mine = await adminProjects();
  const asked = str(p.project).toLowerCase();
  const onScreen = keyOf(p).split('-')[0]!.toLowerCase();
  const hit = asked ? mine.find((x) => [x.key, x.name].some((s) => s.toLowerCase() === asked)) : mine.find((x) => x.key.toLowerCase() === onScreen) ?? (mine.length === 1 ? mine[0] : undefined);
  if (hit) return hit;
  if (!mine.length) throw new UserError('Only a project admin can add an agreement, and this person is not an admin of any project.');
  throw new UserError(`${asked ? `This person is not an admin of a project called "${str(p.project)}". ` : ''}Ask which project it belongs to: ${mine.slice(0, 10).map((x) => `${x.name} (${x.key})`).join(', ')}${mine.length > 10 ? ', or another' : ''}.`);
}

function noticeFrom(v: string): Notice | undefined {
  const m = /^(\d{1,3}) ?(day|week|month)s?$/i.exec(v);
  if (!m) return undefined;
  const unit = m[2]!.toLowerCase();
  return unit === 'month' ? { count: Number(m[1]), unit: 'months' } : { count: Number(m[1]) * (unit === 'week' ? 7 : 1), unit: 'days' };
}

/**
 * Reads the contract with the same fixed patterns as the form. The model passes on the words; it never
 * supplies a date the text already gives. What the person says only fills a gap, and never overrules the text.
 */
async function contractFrom(p: RovoPayload, w: Who) {
  const text = str(p.contractText);
  if (!text) throw new UserError('Pass on the exact words of the contract: the parts about the term, renewal, notice and price.');
  const name = str(p.name);
  if (!name) throw new UserError('Ask what to call this agreement.');
  const project = await projectFor(p);
  const r = readContract(text, w.today);
  const kind = r.kind?.value ?? (typeof p.renewsByItself === 'boolean' ? (p.renewsByItself ? 'renews' : 'ends') : undefined);

  const said = { endDate: str(p.endDate), notice: str(p.noticePeriod) };
  if (said.endDate && !isISODate(said.endDate)) throw new UserError('Give the end date as YYYY-MM-DD.');
  const saidNotice = noticeFrom(said.notice);
  if (said.notice && !saidNotice) throw new UserError('Give the notice period as a number of days, weeks or months, such as "90 days".');
  if (r.endDate && said.endDate && said.endDate !== r.endDate.value) throw new UserError(`The contract gives ${r.endDate.value}, not ${said.endDate}: "${r.endDate.quote}" Ask the person which is right. They can correct it on the Ask By page.`);
  if (r.notice && saidNotice && (saidNotice.count !== r.notice.value.count || saidNotice.unit !== r.notice.value.unit)) throw new UserError(`The contract gives ${r.notice.value.count} ${r.notice.value.unit}, not ${said.notice}: "${r.notice.quote}" Ask the person which is right. They can correct it on the Ask By page.`);

  const endDate = r.endDate?.value ?? said.endDate;
  const notice = r.notice?.value ?? saidNotice;
  const renewMonths = r.renewMonths?.value ?? (typeof p.renewMonths === 'number' ? p.renewMonths : undefined);
  const missing = [
    ...(kind ? [] : ['whether it renews by itself']),
    ...(endDate ? [] : [kind === 'ends' ? 'the date it ends' : 'the date it renews or ends']),
    ...(notice ? [] : ['how much notice it needs']),
    ...(kind === 'renews' && !renewMonths ? ['how many months each renewal lasts'] : []),
  ];
  const cautions = r.cautions.map((c) => (c.quote ? `${c.text} "${c.quote}"` : c.text));
  if (missing.length) throw new UserError([`The text doesn't clearly say ${missing.join(', or ')}. Ask the person. Don't guess.`, ...cautions].join(' '));

  const input: AgreementInput = {
    projectId: project.id, name, reference: '', party: str(p.party), noticeTo: r.noticeTo?.value ?? '',
    kind: kind!, endDate, ruleId: CUSTOM_RULE, notice: notice!, ...(kind === 'renews' ? { renewMonths: renewMonths!, ...(r.cost ? { cost: r.cost.value } : {}) } : {}),
    ...(r.notice ? { clause: r.notice.quote } : {}),
    oneTimeUsed: false, oneTimeProhibited: false, shareInSearch: false, notify: true,
  };
  if ((await listAgreements()).some((g) => g.projectId === project.id && g.name.toLowerCase() === name.toLowerCase())) throw new UserError(`${project.name} already has an agreement called "${name}".`);
  const a = assess(readTerms(input), [], w.today);
  return { input, a, project, r, cautions };
}

export const readContractAction = action(async (p, w) => {
  const { input, a, project, r, cautions } = await contractFrom(p, w);
  const from = <T>(f: { value: T; quote: string; note?: string } | undefined) => (f ? { contractSays: f.quote, ...(f.note ? { note: f.note } : {}) } : { contractSays: null, note: 'From the person, not the text.' });
  return {
    name: input.name, project: `${project.name} (${project.key})`,
    [input.kind === 'renews' ? 'renewsOn' : 'endsOn']: { date: input.endDate, ...from(r.endDate) },
    notice: { period: `${input.notice!.count} ${input.notice!.unit}`, ...from(r.notice) },
    ...(input.renewMonths ? { eachRenewal: renewalText(readTerms(input)) } : {}),
    ...(input.noticeTo ? { noticeGoesTo: input.noticeTo } : {}),
    lastDay: a.askBy, lastDayIsFor: input.kind === 'renews' ? 'cancelling' : 'asking for more time', daysLeft: a.daysToAskBy,
    ...(cautions.length ? { check: cautions } : {}),
    note: 'Nothing is saved yet. Show this to the person, and add it only if they agree.',
  };
});

/** Saves the agreement once the person has agreed to the last day the text gives. */
export const addAgreementAction = action(async (p, w) => {
  const { input, a } = await contractFrom(p, w);
  if (str(p.lastDay) !== a.askBy) throw new UserError(`Nothing was saved. The last day works out to ${a.askBy}. Show the person what the contract says and ask first.`);
  const view = await saveAgreement(input, w);
  const keys = str(p.workItems).split(/[\s,;]+/).filter(Boolean);
  if (!keys.length) return { added: true, ...describe(view), next: 'Offer to link the Jira work that has to be finished first.' };
  try {
    return { added: true, ...describe(await linkIssues(view.agreement.id, keys, w)) };
  } catch (e) {
    if (e instanceof UserError) return { added: true, ...describe(view), problem: `The agreement was saved, but no work was linked. ${e.message}` };
    throw e;
  }
});
