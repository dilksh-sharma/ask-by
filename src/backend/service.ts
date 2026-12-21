import { CUSTOM_RULE, RULES, formatShort, isISODate, nextTermEnd, pickRoute, type Terms, type ISODate } from '../engine';
import type { Agreement, AgreementInput, AgreementView, Ledger, Panel } from '../shared';
import { UserError, adminProjects, getIssues, getProject, projectAccess, projectsWith, setDueDate } from './jira';
import * as store from './store';
import { publish, unpublish } from './graph';
import { markWork, unmarkWork } from './marks';
import { loadAgreement, loadAgreements } from './views';

export interface Who { accountId: string; today: ISODate }

const NOT_FOUND = 'That agreement was not found, or you don\'t have access to its project.';
const MAX_LINKS = 200;
const MAX_MOVES = 25;

/** Loads an agreement after checking the caller may do this in its project. Never says which check failed. */
async function agreementFor(id: unknown, need: 'browse' | 'edit' | 'admin'): Promise<{ agreement: Agreement; canAdmin: boolean }> {
  const agreement = typeof id === 'string' ? await store.getAgreement(id) : undefined;
  const access = agreement && (await projectAccess(agreement.projectId));
  if (!agreement || !access?.browse) throw new UserError(NOT_FOUND);
  if (!access[need]) throw new UserError(need === 'admin' ? 'Only a project admin can change this agreement.' : 'You need permission to edit work items in this project.');
  return { agreement, canAdmin: access.admin };
}

async function viewOf(agreement: Agreement, today: ISODate, canAdmin: boolean): Promise<AgreementView> {
  const { items, assessment } = await loadAgreement(agreement, today, 'user');
  return { agreement, items, assessment, canAdmin };
}

/** After a change made on screen: the person already sees the answer, so record it as told and publish it. */
async function settle(agreement: Agreement, today: ISODate): Promise<AgreementView> {
  const [view, asApp] = await Promise.all([viewOf(agreement, today, true), loadAgreement(agreement, today, 'app')]);
  await store.putAlert(agreement.id, { status: asApp.assessment.status, askBy: asApp.assessment.askBy });
  await Promise.all([publish(agreement, asApp.assessment), markWork(agreement, asApp.assessment)]);
  return view;
}

const stamp = (g: Agreement, text: string): Agreement => {
  const at = new Date().toISOString();
  return { ...g, updatedAt: at, history: [{ at, text }, ...g.history].slice(0, 50) };
};

const text = (v: unknown, label: string, max: number, required = false): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (required && !s) throw new UserError(`${label} is required.`);
  if (s.length > max) throw new UserError(`${label} can have at most ${max} characters.`);
  return s;
};
const whole = (v: unknown, label: string, min: number, max: number): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new UserError(`${label} must be a whole number from ${min} to ${max}.`);
  return v;
};

export async function ledger(who: Who): Promise<Ledger> {
  const [all, browse, admin, projects] = await Promise.all([
    store.listAgreements(), projectsWith('BROWSE_PROJECTS'), projectsWith('ADMINISTER_PROJECTS'), adminProjects(),
  ]);
  const mine = all.filter((g) => browse.has(g.projectId));
  const loaded = await loadAgreements(mine, who.today, 'user');
  return {
    agreements: mine.map((agreement) => {
      const { items, assessment } = loaded.get(agreement.id)!;
      return { agreement, items, assessment, canAdmin: admin.has(agreement.projectId) };
    }),
    projects,
  };
}

const CURRENCY = /^[A-Z]{3}$/;

export function readTerms(input: AgreementInput): Terms {
  const renews = input.kind === 'renews';
  if (!renews && input.kind !== 'ends') throw new UserError('Choose whether it renews by itself or ends.');
  if (!isISODate(input.endDate)) throw new UserError(renews ? 'Enter the date it renews.' : 'Enter the date it ends.');
  const builtIn = !renews && input.ruleId !== CUSTOM_RULE;
  if (builtIn && !Object.hasOwn(RULES, input.ruleId)) throw new UserError('Choose a notice rule.');
  const terms: Terms = {
    kind: input.kind, endDate: input.endDate, ruleId: builtIn ? input.ruleId : CUSTOM_RULE,
    oneTimeUsed: builtIn && input.oneTimeUsed === true,
    oneTimeProhibited: builtIn && input.oneTimeProhibited === true,
  };
  if (builtIn) return terms;

  const unit = input.notice?.unit;
  if (unit !== 'days' && unit !== 'months') throw new UserError('Choose days or months for the notice period.');
  terms.notice = { count: whole(input.notice?.count, 'Notice', 0, unit === 'days' ? 730 : 24), unit };
  if (!renews) return input.customMaxMonths ? { ...terms, customMaxMonths: whole(input.customMaxMonths, 'Longest extension', 1, 60) } : terms;

  terms.renewMonths = whole(input.renewMonths, 'Length of each renewal', 1, 120);
  if (input.cost) {
    if (!CURRENCY.test(String(input.cost.currency))) throw new UserError('Choose a currency.');
    terms.cost = { amount: whole(input.cost.amount, 'Cost', 1, 1_000_000_000), currency: input.cost.currency };
  }
  if (input.leadWeeks !== undefined) terms.leadWeeks = whole(input.leadWeeks, 'Weeks to switch', 1, 104);
  return terms;
}

export async function saveAgreement(input: AgreementInput, who: Who): Promise<AgreementView> {
  const fields = {
    name: text(input.name, 'Name', 120, true),
    reference: text(input.reference, 'Reference', 80),
    party: text(input.party, 'Who it is with', 120),
    noticeTo: text(input.noticeTo, 'Where notice goes', 200),
    shareInSearch: input.shareInSearch === true,
    notify: input.notify === true,
  };
  const terms = readTerms(input);
  const quoted = text(input.clause, 'The sentence from the contract', 600);
  const clause = quoted && terms.notice ? { clause: quoted } : {};

  if (input.id) {
    const { agreement } = await agreementFor(input.id, 'admin');
    const was = agreement.terms;
    const moved = was.endDate !== terms.endDate;
    // A letter or a decision belongs to one end date of one kind of agreement.
    if (was.kind === terms.kind && was.request) terms.request = was.request;
    if (was.kind === terms.kind && !moved && was.keep) terms.keep = true;
    const { clause: _, ...rest } = agreement;
    const next = stamp({ ...rest, ...fields, ...clause, terms },
      moved ? `Changed the date from ${formatShort(was.endDate)} to ${formatShort(terms.endDate)}` : 'Edited the agreement');
    await store.putAgreement(next);
    return settle(next, who.today);
  }

  if (typeof input.projectId !== 'string' || !/^\d+$/.test(input.projectId)) throw new UserError('Choose a Jira project.');
  if (!(await projectAccess(input.projectId)).admin) throw new UserError('Only a project admin can add an agreement to this project.');
  const project = await getProject(input.projectId);
  const now = new Date().toISOString();
  const agreement = stamp(
    { id: crypto.randomUUID(), projectId: project.id, projectKey: project.key, ...fields, ...clause, terms, issueIds: [], createdAt: now, updatedAt: now, history: [] },
    'Added the agreement',
  );
  await store.putAgreement(agreement);
  return settle(agreement, who.today);
}

export async function deleteAgreement(id: unknown): Promise<void> {
  const { agreement } = await agreementFor(id, 'admin');
  await store.deleteAgreement(agreement);
  await Promise.all([unpublish(agreement.id), unmarkWork(agreement.issueIds)]);
}

/** Links issues by key or id. Says exactly which ones could not be linked and why. */
export async function linkIssues(id: unknown, refs: unknown, who: Who): Promise<AgreementView> {
  const { agreement, canAdmin } = await agreementFor(id, 'edit');
  const wanted = Array.isArray(refs) ? [...new Set(refs.filter((r): r is string => typeof r === 'string').map((r) => r.trim().toUpperCase()).filter(Boolean))] : [];
  if (!wanted.length) throw new UserError('Enter at least one work item key, such as LAB-12.');
  const bad = wanted.filter((r) => !/^([A-Z][A-Z0-9_]*-\d+|\d+)$/.test(r));
  if (bad.length) throw new UserError(`These don't look like work item keys: ${bad.join(', ')}.`);
  if (agreement.issueIds.length + wanted.length > MAX_LINKS) throw new UserError(`An agreement can have at most ${MAX_LINKS} linked work items. Link the parent instead.`);

  const found = await getIssues(wanted, 'user');
  const missing = wanted.filter((r) => !found.some((i) => i.key === r || i.id === r));
  if (missing.length) throw new UserError(`Not found, or you can't see: ${missing.join(', ')}.`);
  const elsewhere = found.filter((i) => i.projectId !== agreement.projectId);
  if (elsewhere.length) throw new UserError(`This agreement covers ${agreement.projectKey} only. Not in that project: ${elsewhere.map((i) => i.key).join(', ')}.`);
  const links = await Promise.all(found.map(async (i) => ({ i, to: await store.getLink(i.id) })));
  const taken = links.filter((l) => l.to && l.to !== agreement.id);
  if (taken.length) throw new UserError(`Already linked to another agreement: ${taken.map((l) => l.i.key).join(', ')}. Unlink first.`);

  const add = found.map((i) => i.id).filter((i) => !agreement.issueIds.includes(i));
  if (!add.length) return viewOf(agreement, who.today, canAdmin);
  const next = stamp({ ...agreement, issueIds: [...agreement.issueIds, ...add] }, `Linked ${found.filter((i) => add.includes(i.id)).map((i) => i.key).join(', ')}`);
  await store.putLinks(next, add, []);
  return { ...(await settle(next, who.today)), canAdmin };
}

export async function unlinkIssue(id: unknown, issueId: unknown, who: Who): Promise<AgreementView> {
  const { agreement, canAdmin } = await agreementFor(id, 'edit');
  if (typeof issueId !== 'string' || !agreement.issueIds.includes(issueId)) throw new UserError('That work item isn\'t linked to this agreement.');
  const [issue] = await getIssues([issueId], 'user');
  const next = stamp({ ...agreement, issueIds: agreement.issueIds.filter((i) => i !== issueId) }, `Unlinked ${issue?.key ?? 'a work item'}`);
  await store.putLinks(next, [], [issueId]);
  await unmarkWork([issueId]);
  return { ...(await settle(next, who.today)), canAdmin };
}

/**
 * Writes new due dates to Jira, as the person, for work they reviewed on screen.
 * Every change is checked before the first one is made, and stops if a date moved since they looked.
 */
export async function moveDates(id: unknown, moves: unknown, who: Who): Promise<AgreementView> {
  const { agreement, canAdmin } = await agreementFor(id, 'edit');
  if (!Array.isArray(moves) || !moves.length || moves.length > MAX_MOVES) throw new UserError(`Choose from 1 to ${MAX_MOVES} work items to move.`);
  const { items } = await viewOf(agreement, who.today, canAdmin);
  const plan = moves.map((m: { id?: unknown; from?: unknown; to?: unknown } | null) => {
    const item = items.find((i) => i.id === m?.id);
    if (!item) throw new UserError('One of these work items is no longer part of this agreement. Reload and try again.');
    if (item.done || item.dueDate !== m!.from) throw new UserError(`${item.key} changed in Jira since you looked. Reload and check it again.`);
    if (!isISODate(m!.to) || m!.to < who.today) throw new UserError(`Choose a date from today on for ${item.key}.`);
    return { item, to: m!.to };
  });
  if (new Set(plan.map((p) => p.item.id)).size !== plan.length) throw new UserError('Each work item can move once.');

  const moved: string[] = [];
  const refused: string[] = [];
  for (const { item, to } of plan) {
    try {
      await setDueDate(item.id, to);
      moved.push(`${item.key} to ${formatShort(to)}`);
    } catch (e) {
      console.error(`Could not move ${item.id}`, e);
      refused.push(item.key);
    }
  }
  if (!moved.length) throw new UserError(`Jira did not allow a new due date on ${refused.join(', ')}. Check that you can edit it and that it has a Due date field.`);
  const next = stamp(agreement, `Moved ${moved.join(', ')}`);
  await store.putAgreement(next);
  const view = await settle(next, who.today);
  if (refused.length) throw new UserError(`Moved ${moved.join(', ')}. Jira did not allow a new due date on ${refused.join(', ')}. Reload to see the current dates.`);
  return { ...view, canAdmin };
}

/** The person sent the letter themselves; this records that they did. */
export async function recordRequest(id: unknown, input: { kind?: unknown; newEndDate?: unknown; needsFunds?: unknown; changesScope?: unknown }, who: Who): Promise<AgreementView> {
  const { agreement } = await agreementFor(id, 'admin');
  const { keep: _, ...terms } = agreement.terms;
  const sent = { sentOn: who.today };
  let next: Agreement;
  if (input.kind === 'cancel') {
    if (terms.kind !== 'renews') throw new UserError('Only an agreement that renews by itself can be cancelled this way.');
    next = stamp({ ...agreement, terms: { ...terms, request: { kind: 'cancel', ...sent } } }, 'Sent notice to cancel');
  } else if (input.kind === 'extend') {
    if (!isISODate(input.newEndDate) || input.newEndDate <= terms.endDate) throw new UserError('The new end date must be after the current one.');
    const { route } = pickRoute(terms, input.newEndDate, {
      needsFunds: input.needsFunds === true, changesScope: input.changesScope === true, onlyToSpend: false,
    });
    next = stamp(
      { ...agreement, terms: { ...terms, request: { kind: 'extend', route: route.id, newEndDate: input.newEndDate, ...sent } } },
      `Asked for ${terms.kind === 'renews' ? 'a shorter renewal' : 'more time'}, until ${formatShort(input.newEndDate)}`,
    );
  } else throw new UserError('Choose what you sent.');
  await store.putAgreement(next);
  return settle(next, who.today);
}

/** The other side answered. A yes to more time moves the end date and uses up a one-time extension. */
export async function resolveRequest(id: unknown, outcome: unknown, newEndDate: unknown, who: Who): Promise<AgreementView> {
  const { agreement } = await agreementFor(id, 'admin');
  const { request, ...terms } = agreement.terms;
  if (!request) throw new UserError('There is no open letter on this agreement.');
  let next: Agreement;
  if (outcome === 'withdrawn') next = stamp({ ...agreement, terms }, 'Letter withdrawn');
  else if (request.kind === 'cancel' && outcome === 'confirmed')
    next = stamp({ ...agreement, terms: { ...terms, request: { ...request, confirmedOn: who.today } } }, 'The other side confirmed the cancellation');
  else if (request.kind === 'extend' && outcome === 'declined') next = stamp({ ...agreement, terms }, 'More time was declined');
  else if (request.kind === 'extend' && outcome === 'approved') {
    const end = newEndDate === undefined ? request.newEndDate : newEndDate;
    if (!isISODate(end) || end <= terms.endDate) throw new UserError('The agreed end date must be after the current one.');
    next = stamp(
      { ...agreement, terms: { ...terms, endDate: end, oneTimeUsed: terms.oneTimeUsed || request.route === 'one-time' } },
      `More time agreed. New end date ${formatShort(end)}`,
    );
  } else throw new UserError('That answer does not fit the letter you sent.');
  await store.putAgreement(next);
  return settle(next, who.today);
}

/** Choose to renew, take that back, or move on to the next term after it renewed. */
export async function decide(id: unknown, decision: unknown, who: Who): Promise<AgreementView> {
  const { agreement } = await agreementFor(id, 'admin');
  const { keep: _, request, ...terms } = agreement.terms;
  if (terms.kind !== 'renews') throw new UserError('Only an agreement that renews by itself needs this decision.');
  let next: Agreement;
  if (decision === 'keep') {
    if (request) throw new UserError('Withdraw the letter before you choose to keep it.');
    next = stamp({ ...agreement, terms: { ...terms, keep: true } }, 'Chose to keep it');
  } else if (decision === 'undo-keep') {
    next = stamp({ ...agreement, terms: { ...terms, ...(request ? { request } : {}) } }, 'Reopened the decision');
  } else if (decision === 'next-term') {
    if (who.today <= terms.endDate) throw new UserError('It has not reached its renewal date yet.');
    const end = nextTermEnd(terms, who.today);
    next = stamp({ ...agreement, terms: { ...terms, endDate: end } }, `Started the next term, which renews on ${formatShort(end)}`);
  } else throw new UserError('Choose keep or cancel.');
  await store.putAgreement(next);
  return settle(next, who.today);
}

/** The agreement an issue counts towards: its own link, or its parent's. */
export async function agreementOfIssue(issue: { id: string; parentId?: string }): Promise<{ agreement: Agreement; viaParent: boolean } | undefined> {
  const own = await store.getLink(issue.id);
  const id = own ?? (issue.parentId ? await store.getLink(issue.parentId) : undefined);
  const agreement = id ? await store.getAgreement(id) : undefined;
  return agreement && { agreement, viaParent: !own };
}

export async function panel(issueRef: string, who: Who): Promise<Panel> {
  const [issue] = await getIssues([issueRef], 'user');
  if (!issue) throw new UserError('This work item can\'t be read.');
  const [hit, access] = await Promise.all([agreementOfIssue(issue), projectAccess(issue.projectId)]);
  // A work item moved to another project no longer counts towards the old project's agreement.
  const agreement = hit && hit.agreement.projectId === issue.projectId ? hit.agreement : undefined;
  const base = { issueId: issue.id, issueKey: issue.key, canEdit: access.edit };
  if (!agreement) {
    const choices = (await store.listAgreements()).filter((g) => g.projectId === issue.projectId).map(({ id, name }) => ({ id, name }));
    return { ...base, view: null, choices };
  }
  const view = await viewOf(agreement, who.today, access.admin);
  const parent = hit!.viaParent ? view.items.find((i) => i.id === issue.parentId)?.key ?? 'its parent' : undefined;
  return { ...base, view, choices: [], ...(parent ? { viaParent: parent } : {}) };
}
