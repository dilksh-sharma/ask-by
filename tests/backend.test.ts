import { beforeEach, describe, expect, it } from 'vitest';
import { addIssue, agreements, reset, state } from '../dev/fake-forge';
import { alertText, daily, nextAlert, onIssueUpdated, worthChecking } from '../src/backend/alerts';
import { loadDemo, removeDemo } from '../src/backend/demo';
import { onConnectionChange } from '../src/backend/graph';
import { handler } from '../src/backend/resolver';
import { addAgreementAction, changeDatesAction, checkAgreementAction, draftAction, listAgreementsAction, readContractAction, whatIfAction } from '../src/backend/rovo';
import * as service from '../src/backend/service';
import { addDays, assess, movesToFit, sampleContract, todayIn, withMoves } from '../src/engine';
import { listAgreements } from '../src/backend/store';
import type { AgreementInput } from '../src/shared';

const today = todayIn('UTC');
const me = { accountId: 'me', today };
const day = (n: number) => addDays(today, n);
const input = (over: Partial<AgreementInput> = {}): AgreementInput => ({
  projectId: '10000', name: 'River sensors', reference: 'AB-1', party: 'NSF', noticeTo: '', kind: 'ends', endDate: day(100), ruleId: 'nsf',
  oneTimeUsed: false, oneTimeProhibited: false, shareInSearch: false, notify: true, ...over,
});
const setup = async (over: Partial<AgreementInput> = {}, due = day(90)) => {
  const issue = addIssue({ dueDate: due });
  const { agreement } = await service.saveAgreement(input(over), me);
  await service.linkIssues(agreement.id, [issue.key], me);
  return { issue, id: agreement.id };
};
const changed = (id: string, field = 'duedate') => onIssueUpdated({ issue: { id }, changelog: { items: [{ field }] } });

beforeEach(reset);

describe('who can see and change what', () => {
  it('hides agreements in projects the person cannot browse, from every entry point', async () => {
    const { id, issue } = await setup();
    state.access.browse.delete('10000');
    expect((await service.ledger(me)).agreements).toEqual([]);
    expect((await listAgreementsAction({})) as object).toMatchObject({ total: 0 });
    expect(await checkAgreementAction({ agreement: 'River' })).toHaveProperty('problem');
    expect(await checkAgreementAction({ issueKey: issue.key })).toHaveProperty('problem');
    await expect(service.deleteAgreement(id)).rejects.toThrow('not found');
    await expect(service.linkIssues(id, ['LAB-1'], me)).rejects.toThrow('not found');
  });
  it('offers a site admin only the projects they really administer, and samples only where they can be removed', async () => {
    expect((await service.ledger(me)).projects.map((p) => [p.key, p.samples])).toEqual([['LAB', true], ['OPS', true]]);
    state.access.delete.delete('10000');
    expect((await service.ledger(me)).projects.map((p) => [p.key, p.samples])).toEqual([['LAB', undefined], ['OPS', true]]);
    state.access.admin.delete('10000');
    expect((await service.ledger(me)).projects.map((p) => p.key)).toEqual(['OPS']);
  });
  it('needs project admin to change an agreement and edit rights to link work', async () => {
    const { id } = await setup();
    state.access.admin.clear();
    await expect(service.saveAgreement(input({ id }), me)).rejects.toThrow('project admin');
    await expect(service.saveAgreement(input(), me)).rejects.toThrow('project admin');
    await expect(service.recordRequest(id, { kind: 'extend', newEndDate: day(130) }, me)).rejects.toThrow('project admin');
    await service.linkIssues(id, [addIssue().key], me);
    state.access.edit.clear();
    await expect(service.linkIssues(id, [addIssue().key], me)).rejects.toThrow('permission to edit');
  });
  it('counts restricted work instead of claiming everything fits, and never names it', async () => {
    const { id, issue } = await setup();
    const child = addIssue({ parentId: issue.id, restricted: true, dueDate: day(200), summary: 'Secret' });
    const [v] = (await service.ledger(me)).agreements;
    expect(v!.assessment).toMatchObject({ status: 'unclear', hiddenCount: 1 });
    expect(JSON.stringify(v)).not.toContain('Secret');
    expect(JSON.stringify(v)).not.toContain(child.key);
    expect(v!.agreement.id).toBe(id);
  });
  it('counts a hidden child against its own agreement only', async () => {
    const a = await setup({ name: 'A' });
    await setup({ name: 'B' });
    addIssue({ parentId: a.issue.id, restricted: true });
    const views = (await service.ledger(me)).agreements;
    expect(Object.fromEntries(views.map((v) => [v.agreement.name, v.assessment.hiddenCount]))).toEqual({ A: 1, B: 0 });
  });
});

describe('linking', () => {
  it('follows direct children', async () => {
    const { issue } = await setup();
    addIssue({ parentId: issue.id, dueDate: day(120) });
    expect((await service.ledger(me)).agreements[0]!.assessment).toMatchObject({ status: 'ask-now', daysOver: 20 });
  });
  it('names what could not be linked', async () => {
    const { id } = await setup();
    const other = await service.saveAgreement(input({ name: 'Other' }), me);
    await expect(service.linkIssues(id, ['LAB-99'], me)).rejects.toThrow('LAB-99');
    await expect(service.linkIssues(id, ['not a key'], me)).rejects.toThrow('NOT A KEY');
    await expect(service.linkIssues(id, [addIssue({ projectId: '10001' }).key], me)).rejects.toThrow('LAB only');
    await expect(service.linkIssues(other.agreement.id, ['LAB-1'], me)).rejects.toThrow('another agreement');
  });
  it('links many issues across several transactions and frees them all on delete', async () => {
    const { id } = await setup();
    await service.linkIssues(id, Array.from({ length: 60 }, () => addIssue().key), me);
    expect([...state.store.keys()].filter((k) => k.startsWith('link:'))).toHaveLength(61);
    await service.deleteAgreement(id);
    expect([...state.store.keys()]).toEqual([]);
  });
  it('drops an issue that moved to another project', async () => {
    const { issue } = await setup();
    issue.projectId = '10001';
    expect((await service.ledger(me)).agreements[0]!.assessment).toMatchObject({ status: 'unclear', hiddenCount: 1 });
    expect((await service.panel(issue.id, me)).view).toBeNull();
  });
  it('shows the agreement on a child through its parent', async () => {
    const { issue, id } = await setup();
    const child = addIssue({ parentId: issue.id });
    const p = await service.panel(child.id, me);
    expect(p.viaParent).toBe(issue.key);
    expect(p.view!.agreement.id).toBe(id);
  });
});

describe('asking and being answered', () => {
  it('approval moves the end date and uses up the one-time extension, which moves the next cutoff to 45 days', async () => {
    const { id } = await setup({}, day(120));
    expect((await service.recordRequest(id, { kind: 'extend', newEndDate: day(130) }, me)).assessment.status).toBe('requested');
    const v = await service.resolveRequest(id, 'approved', undefined, me);
    expect(v.agreement.terms).toMatchObject({ endDate: day(130), oneTimeUsed: true });
    expect(v.agreement.terms.request).toBeUndefined();
    expect(v.assessment).toMatchObject({ status: 'on-track', askBy: day(130 - 45) });
  });
  it('a refusal brings the warning back and keeps the one-time extension', async () => {
    const { id } = await setup({}, day(120));
    await service.recordRequest(id, { kind: 'extend', newEndDate: day(130) }, me);
    const v = await service.resolveRequest(id, 'declined', undefined, me);
    expect(v.assessment.status).toBe('ask-now');
    expect(v.agreement.terms.oneTimeUsed).toBe(false);
  });
  it('editing the agreement keeps an open request', async () => {
    const { id } = await setup({}, day(120));
    await service.recordRequest(id, { kind: 'extend', newEndDate: day(130) }, me);
    expect((await service.saveAgreement(input({ id, name: 'Renamed' }), me)).assessment.status).toBe('requested');
  });
});

describe('renewals', () => {
  const contract = { kind: 'renews' as const, ruleId: 'custom', notice: { count: 30, unit: 'days' as const }, renewMonths: 12, cost: { amount: 9600, currency: 'USD' } };

  it('cancels, waits for written confirmation, and closes', async () => {
    const { id } = await setup(contract, day(40));
    let v = await service.recordRequest(id, { kind: 'cancel' }, me);
    expect(v.assessment.status).toBe('requested');
    await expect(service.resolveRequest(id, 'approved', undefined, me)).rejects.toThrow('does not fit');
    v = await service.resolveRequest(id, 'confirmed', undefined, me);
    expect(v.assessment.reasons.join(' ')).toContain('confirmed it on');
    expect((await service.ledger({ ...me, today: day(101) })).agreements[0]!.assessment.status).toBe('gap');
  });
  it('a shorter renewal moves the date and keeps the contract renewing', async () => {
    const { id } = await setup(contract, day(120));
    await service.recordRequest(id, { kind: 'extend', newEndDate: day(130) }, me);
    const v = await service.resolveRequest(id, 'approved', undefined, me);
    expect(v.agreement.terms).toMatchObject({ kind: 'renews', endDate: day(130) });
    expect(v.assessment.status).toBe('ask-now');
  });
  it('keeps, reopens, and starts the next term only after the date has passed', async () => {
    const { id } = await setup(contract);
    expect((await service.decide(id, 'keep', me)).assessment.status).toBe('kept');
    await expect(service.decide(id, 'next-term', me)).rejects.toThrow('not reached');
    const next = await service.decide(id, 'next-term', { ...me, today: day(101) });
    expect(next.agreement.terms.keep).toBeUndefined();
    expect(next.agreement.terms.endDate > day(400)).toBe(true);
    await service.decide(id, 'keep', me);
    expect((await service.decide(id, 'undo-keep', me)).agreement.terms.keep).toBeUndefined();
    await service.decide(id, 'keep', me);
    const moved = await service.saveAgreement(input({ ...contract, id, endDate: day(90) }), me);
    expect(moved.agreement.terms.keep).toBeUndefined();
  });
  it('only a project admin decides, and only for agreements that renew', async () => {
    const ends = await setup();
    await expect(service.decide(ends.id, 'keep', me)).rejects.toThrow('renews by itself');
    await expect(service.recordRequest(ends.id, { kind: 'cancel' }, me)).rejects.toThrow('renews by itself');
    const { id } = await setup({ ...contract, name: 'Lease' });
    state.access.admin.clear();
    await expect(service.decide(id, 'keep', me)).rejects.toThrow('project admin');
  });
  it('warns on the work item without showing the cost there', async () => {
    const { issue } = await setup(contract, day(60));
    issue.dueDate = day(84);
    await changed(issue.id);
    expect(state.comments).toHaveLength(1);
    expect(state.comments[0]!.text).toContain('14 days after the last day to cancel');
    expect(state.comments[0]!.text).not.toContain('9,600');
  });
  it('asks for the decision on a finished work item', async () => {
    const { issue } = await setup(contract, day(60));
    issue.done = true;
    await changed(issue.id, 'status');
    expect(state.comments[0]!.text).toContain('Decide now');
  });
  it('rejects terms it cannot work with', async () => {
    for (const bad of [{ notice: undefined }, { notice: { count: 1.5, unit: 'days' } }, { notice: { count: 1, unit: 'weeks' } }, { renewMonths: 0 }, { cost: { amount: 5, currency: 'dollars' } }, { kind: 'maybe' }])
      await expect(service.saveAgreement(input({ ...contract, ...bad } as never), me)).rejects.toThrow();
  });
  it('never publishes the cost, and tells Rovo which letter to write only when asked', async () => {
    await setup({ ...contract, shareInSearch: true }, day(84));
    await onConnectionChange({ action: 'CREATED', connectionId: 'ari:cloud:graph::connection/1' });
    expect(state.published.size).toBe(1);
    expect(JSON.stringify([...state.published.values()])).not.toContain('9,600');
    expect(await draftAction({ agreement: 'River' })).toHaveProperty('problem');
    expect(await draftAction({ agreement: 'River', cancel: true })).toMatchObject({ subject: expect.stringContaining('non-renewal') });
    expect(await checkAgreementAction({ agreement: 'River' })).toMatchObject({ lastDayToCancel: day(70), daysTooLate: 14 });
  });
});

describe('alerts', () => {
  it('comments once when a date slips past the agreement, and not again for the same news', async () => {
    const { issue } = await setup();
    await changed(issue.id);
    expect(state.comments).toEqual([]);
    issue.dueDate = day(114);
    await changed(issue.id);
    await changed(issue.id);
    issue.dueDate = day(115);
    await changed(issue.id);
    expect(state.comments).toHaveLength(1);
    expect(state.comments[0]!.text).toContain('"River sensors" ends on');
  });
  it('says a warning once when dates are moved back and forth', async () => {
    const { issue } = await setup();
    for (const n of [114, 90, 114, 90, 114]) { issue.dueDate = day(n); await changed(issue.id); }
    expect(state.comments).toHaveLength(1);
  });
  it('speaks again when the problem comes back a week later, or on another work item', () => {
    const terms = { kind: 'ends' as const, endDate: day(100), ruleId: 'nsf', oneTimeUsed: false, oneTimeProhibited: false };
    const at = (n: number, on = today) => assess(terms, [{ id: '1', key: 'L-1', summary: '', done: false, dueDate: day(n) }], on);
    const first = nextAlert(undefined, at(114), '1');
    expect(first.speak).toBe(true);
    const fixed = nextAlert(first.state, at(90), '1');
    expect(fixed.speak).toBe(false);
    expect(nextAlert(fixed.state, at(114), '1').speak).toBe(false);
    expect(nextAlert(fixed.state, at(114), '2').speak).toBe(true);
    const later = addDays(today, 8);
    expect(nextAlert(nextAlert(first.state, at(90, later), '1').state, at(114, later), '1').speak).toBe(true);
  });
  it('stays silent when turned off, and ignores fields that move no date', async () => {
    const { issue } = await setup({ notify: false });
    issue.dueDate = day(114);
    await changed(issue.id);
    expect(state.comments).toEqual([]);
    expect(worthChecking({ changelog: { items: [{ field: 'summary' }] } })).toBe(false);
    expect(worthChecking({ changelog: { items: [{ field: 'x', fieldId: 'duedate' }] } })).toBe(true);
    expect(worthChecking({})).toBe(true);
  });
  it('speaks again when a slip past 12 months moves the last day earlier', () => {
    const terms = { kind: 'ends' as const, endDate: day(100), ruleId: 'nsf', oneTimeUsed: false, oneTimeProhibited: false };
    const at = (n: number) => assess(terms, [{ id: '1', key: 'L-1', summary: '', done: false, dueDate: day(n) }], today);
    const first = nextAlert(undefined, at(120));
    expect(first.speak).toBe(true);
    expect(nextAlert(first.state, at(121)).speak).toBe(false);
    expect(nextAlert(first.state, at(600)).speak).toBe(true);
  });
  it('reminds at 7 days and 1 day, once each, even if a daily run was missed', () => {
    const terms = { kind: 'ends' as const, endDate: '2027-03-31', ruleId: 'us-federal', oneTimeUsed: false, oneTimeProhibited: false };
    let prev: Parameters<typeof nextAlert>[0] = { status: 'ask-now', askBy: '2027-03-21' };
    const spoke: string[] = [];
    for (const d of ['2027-03-12', '2027-03-13', '2027-03-15', '2027-03-16', '2027-03-19', '2027-03-20', '2027-03-21', '2027-03-22', '2027-03-23']) {
      const a = assess(terms, [{ id: '1', key: 'L-1', summary: '', done: false, dueDate: '2027-04-14' }], d);
      const r = nextAlert(prev, a);
      if (r.speak) spoke.push(`${d} ${a.status}`);
      prev = r.state;
    }
    expect(spoke).toEqual(['2027-03-15 ask-now', '2027-03-20 ask-now', '2027-03-22 too-late']);
  });
  it('runs daily over every agreement', async () => {
    const { issue } = await setup();
    issue.dueDate = day(114);
    await daily();
    expect(state.comments).toHaveLength(1);
  });
  it('names only the issue it is posted on', async () => {
    const { issue } = await setup();
    const worse = addIssue({ parentId: issue.id, dueDate: day(150) });
    await changed(worse.id);
    expect(state.comments[0]!.issueId).toBe(worse.id);
    const v = (await service.ledger(me)).agreements[0]!;
    expect(alertText(v.agreement, v.assessment).join(' ')).not.toMatch(/LAB-\d/);
  });
});

describe('Teamwork Graph', () => {
  it('publishes shared agreements only, without naming Jira work, and takes them back', async () => {
    const { id } = await setup({ shareInSearch: true }, day(114));
    await setup({ name: 'Private agreement' });
    await onConnectionChange({ action: 'CREATED', connectionId: 'ari:cloud:graph::connection/1' });
    expect([...state.published.keys()]).toEqual([id]);
    expect(JSON.stringify([...state.published.values()])).not.toMatch(/LAB-\d/);
    await service.saveAgreement(input({ id, shareInSearch: false }), me);
    expect(state.published.size).toBe(0);
    await service.saveAgreement(input({ id, shareInSearch: true }), me);
    expect(state.published.size).toBe(1);
    await service.deleteAgreement(id);
    expect(state.published.size).toBe(0);
  });

  it('links the agreement to its work items by Jira id, never by key', async () => {
    const { id, issue } = await setup({ shareInSearch: true });
    await onConnectionChange({ action: 'CREATED', connectionId: 'ari:cloud:graph::connection/1' });
    const doc = state.published.get(id) as { associations?: { set: { associationType: string; values: string[] }[] } };
    expect(doc.associations?.set).toEqual([{ associationType: 'issueIdOrKeys', values: [issue.id] }]);
  });

  it('still shares the agreement if Teamwork Graph refuses the links to work items', async () => {
    const { id } = await setup({ shareInSearch: true });
    state.refuseAssociations = true;
    await onConnectionChange({ action: 'CREATED', connectionId: 'ari:cloud:graph::connection/1' });
    expect(state.published.get(id)).toBeDefined();
    expect(state.published.get(id)).not.toHaveProperty('associations');
  });
});

describe('Rovo actions', () => {
  it('tries a date without changing anything', async () => {
    const { issue } = await setup();
    const r = await whatIfAction({ issueKey: issue.key.toLowerCase(), newDueDate: day(114) });
    expect(r).toMatchObject({ before: { status: 'on-track' }, after: { status: 'ask-now', lastDayToAsk: day(90) } });
    expect(issue.dueDate).toBe(day(90));
  });
  it('uses the work item on screen', async () => {
    const { issue } = await setup();
    expect(await checkAgreementAction({ context: { jira: { issueKey: issue.key } } })).toMatchObject({ agreement: 'River sensors' });
  });
  it('asks which agreement when a name is ambiguous, and will not draft without a reason', async () => {
    await setup({}, day(114));
    await setup({ name: 'River sensors II' });
    expect(await checkAgreementAction({ agreement: 'river' })).toHaveProperty('problem');
    expect(await checkAgreementAction({ agreement: 'river sensors' })).toMatchObject({ agreement: 'River sensors' });
    expect(await draftAction({ agreement: 'River sensors' })).toHaveProperty('problem');
    expect(await draftAction({ agreement: 'River sensors', reason: 'Floods' })).toMatchObject({ sendBy: day(90), note: expect.stringContaining('Nothing was sent') });
  });
});

describe('demo data', () => {
  it('tells one story per agreement', async () => {
    await loadDemo('10000', me);
    const views = (await service.ledger(me)).agreements;
    expect(Object.fromEntries(views.map((v) => [v.agreement.reference, v.assessment.status]))).toEqual({
      'DEMO-2231': 'at-risk', 'DEMO-0417': 'start-now', 'DEMO-1180': 'too-late', 'DEMO-3310': 'on-track', 'DEMO-1874': 'ask-now',
    });
    await expect(loadDemo('10000', me)).rejects.toThrow('already');
  });
  it('shows the same past work wherever the person is, even when Jira is a day behind or ahead', async () => {
    for (const jiraDay of [day(-1), today, day(1)]) {
      reset();
      state.jiraDay = jiraDay;
      await loadDemo('10000', me);
      const helpdesk = (await service.ledger(me)).agreements.find((v) => v.agreement.reference === 'DEMO-2231')!;
      expect(helpdesk.assessment).toMatchObject({ status: 'at-risk', pace: { typicalDays: 12, count: 11, lateCount: 9, hiddenLate: 3 }, odds: { made: 2, of: 11 } });
    }
  });
  it('removes only what it made', async () => {
    const { id, issue } = await setup();
    await loadDemo('10000', me);
    await removeDemo('10000');
    expect(agreements().map((g) => g.id)).toEqual([id]);
    expect([...state.issues.keys()]).toEqual([issue.id]);
  });
  it('explains a project without due dates', async () => {
    state.dueDateOnScreen = false;
    await expect(loadDemo('10000', me)).rejects.toThrow('Due date');
  });
});

it('the resolver reports bad input plainly and hides internal errors', async () => {
  const call = (functionKey: string, payload: unknown) => handler({ call: { functionKey, payload: payload as never }, context: { accountId: 'me' } as never });
  expect(await call('saveAgreement', { agreement: input({ name: ' ' }) })).toEqual({ error: 'Name is required.' });
  expect(await call('saveAgreement', { agreement: input({ ruleId: '__proto__' }) })).toEqual({ error: 'Choose a notice rule.' });
  expect(await call('saveAgreement', { agreement: input({ ruleId: 'custom' }) })).toHaveProperty('error');
  expect(await call('saveAgreement', {})).toHaveProperty('error');
  expect(await call('ledger', { tz: 'Nope/Zone' })).toHaveProperty('data');
});

describe('what a contract adds', () => {
  const base = {
    projectId: '10000', name: 'CRM', reference: '', party: '', noticeTo: '', kind: 'renews' as const, endDate: '2099-04-10', ruleId: 'custom',
    notice: { count: 90, unit: 'days' as const }, renewMonths: 12, oneTimeUsed: false, oneTimeProhibited: false, shareInSearch: false, notify: true,
  };
  it('keeps the sentence and the weeks to switch, and drops them when they are cleared', async () => {
    const v = await service.saveAgreement({ ...base, leadWeeks: 6, clause: '  Give 90 days notice.  ' }, me);
    expect(v.agreement).toMatchObject({ clause: 'Give 90 days notice.', terms: { leadWeeks: 6 } });
    expect(v.assessment.startBy).toBe('2098-11-29');
    const again = await service.saveAgreement({ ...base, id: v.agreement.id }, me);
    expect(again.agreement.clause).toBeUndefined();
    expect(again.agreement.terms.leadWeeks).toBeUndefined();
  });
  it('refuses weeks that make no sense', async () => {
    await expect(service.saveAgreement({ ...base, leadWeeks: 0 }, me)).rejects.toThrow('Weeks to switch');
    await expect(service.saveAgreement({ ...base, clause: 'x'.repeat(601) }, me)).rejects.toThrow('at most 600');
  });
});

describe('making the work fit', () => {
  const contract = { kind: 'renews' as const, ruleId: 'custom', notice: { count: 30, unit: 'days' as const }, renewMonths: 12 };
  const late = async () => {
    const { id, issue } = await setup(contract, day(90));
    const early = addIssue({ dueDate: day(20) });
    await service.linkIssues(id, [early.key], me);
    return { id, issue, early, moves: movesToFit((await service.ledger(me)).agreements[0]!.assessment) };
  };

  it('proposes only the late work, on a weekday that is in time, and proposes nothing once it fits', async () => {
    const { issue, moves } = await late();
    expect(moves.map((m) => m.key)).toEqual([issue.key]);
    expect(moves[0]!.from).toBe(day(90));
    expect(moves[0]!.to <= day(70)).toBe(true);
    expect([0, 6]).not.toContain(new Date(`${moves[0]!.to}T00:00:00Z`).getUTCDay());
    const g = (await service.ledger(me)).agreements[0]!;
    const after = withMoves(g.agreement.terms, g.items, today, moves);
    expect(after.status).toBe('on-track');
    expect(movesToFit(after)).toEqual([]);
  });
  it('writes the dates to Jira, records it, and does not warn about what the person just fixed', async () => {
    const { id, issue, early, moves } = await late();
    const v = await service.moveDates(id, moves, me);
    expect(v.assessment.status).toBe('on-track');
    expect(issue.dueDate).toBe(moves[0]!.to);
    expect(early.dueDate).toBe(day(20));
    expect(v.agreement.history[0]!.text).toContain(`Moved ${issue.key} to`);
    await changed(issue.id);
    expect(state.comments).toEqual([]);
  });
  it('changes nothing when a date moved in Jira since the person looked, or the request is not valid', async () => {
    const { id, issue, early, moves } = await late();
    const both = [{ id: early.id, from: day(20), to: day(10) }, ...moves];
    issue.dueDate = day(95);
    await expect(service.moveDates(id, both, me)).rejects.toThrow('changed in Jira');
    expect(early.dueDate).toBe(day(20));
    const good = { id: early.id, from: day(20) };
    await expect(service.moveDates(id, [{ ...good, to: day(-1) }], me)).rejects.toThrow('from today on');
    await expect(service.moveDates(id, [{ ...good, to: 'soon' }], me)).rejects.toThrow('from today on');
    await expect(service.moveDates(id, [{ ...good, to: day(5) }, { ...good, to: day(6) }], me)).rejects.toThrow('once');
    await expect(service.moveDates(id, [null], me)).rejects.toThrow('no longer part');
    await expect(service.moveDates(id, [{ id: addIssue().id, to: day(5) }], me)).rejects.toThrow('no longer part');
    await expect(service.moveDates(id, [], me)).rejects.toThrow('from 1 to');
    expect(early.dueDate).toBe(day(20));
  });
  it('needs edit rights, and says which work item Jira refused', async () => {
    const { id, issue, early, moves } = await late();
    issue.locked = true;
    await expect(service.moveDates(id, moves, me)).rejects.toThrow(`did not allow a new due date on ${issue.key}`);
    await expect(service.moveDates(id, [...moves, { id: early.id, from: day(20), to: day(15) }], me)).rejects.toThrow(`Moved ${early.key}`);
    state.access.edit.clear();
    await expect(service.moveDates(id, moves, me)).rejects.toThrow('permission to edit');
  });
  it('stays quiet when it is too late, and tells Rovo what must finish by when', async () => {
    const { issue } = await late();
    expect(await checkAgreementAction({ agreement: 'River' })).toMatchObject({ toFinishInTime: [{ workItem: issue.key, dueNow: day(90) }] });
    const g = (await service.ledger({ ...me, today: day(75) })).agreements[0]!;
    expect(g.assessment.status).toBe('too-late');
    expect(movesToFit(g.assessment)).toEqual([]);
  });
});

describe('past work in Jira', () => {
  const contract = { kind: 'renews' as const, ruleId: 'custom', notice: { count: 30, unit: 'days' as const }, renewMonths: 12 };
  const history = (n: number, late: number, over = {}) => Array.from({ length: n }, () => addIssue({ done: true, dueDate: day(-late - 3), finished: day(-3), ...over }));

  it('warns on the work item when the plan fits but past work ran late', async () => {
    const { id, issue } = await setup(contract, day(30));
    history(10, 12);
    await changed(issue.id);
    expect(state.comments).toEqual([]);
    issue.dueDate = day(65);
    await changed(issue.id);
    expect(state.comments).toHaveLength(1);
    expect(state.comments[0]!.issueId).toBe(issue.id);
    expect(state.comments[0]!.text).toContain("past work says you won't");
    expect(state.comments[0]!.text).toContain('usually finished 12 days late');
    await changed(issue.id);
    await daily();
    expect(state.comments).toHaveLength(1);
    const v = (await service.ledger(me)).agreements[0]!;
    expect(v.assessment).toMatchObject({ status: 'at-risk', likelyFinish: day(77), pace: { count: 10, lateCount: 10 } });
    expect((await service.moveDates(id, movesToFit(v.assessment), me)).assessment.status).toBe('on-track');
  });
  it('sees through due dates that were pushed back', async () => {
    await setup(contract, day(65));
    const old = history(10, 12);
    // Six were given a new date once they were running late, so Jira shows them on time.
    for (const i of old.slice(0, 6)) { i.dateChanges = [{ from: i.dueDate!, to: day(-8) }, { from: day(-8), to: day(-3) }]; i.dueDate = day(-3); }
    const look = async () => (await service.ledger(me)).agreements[0]!.assessment;
    expect(await look()).toMatchObject({ status: 'at-risk', pace: { typicalDays: 12, lateCount: 10, hiddenLate: 6 } });
    expect((await look()).pace!.items[0]).toMatchObject({ due: day(-15), movedTo: day(-3) });
    state.changelogFails = true; // then the dates Jira shows now have to do
    expect(await look()).toMatchObject({ status: 'on-track', pace: { typicalDays: 0, lateCount: 4, hiddenLate: 0 } });
  });
  it('takes a date that was added later as the first one, and one pulled forward as the new plan', async () => {
    await setup(contract, day(65));
    const [a, b] = history(8, 0);
    a!.dateChanges = [{ from: null, to: day(-20) }, { from: day(-20), to: null }, { from: null, to: day(-3) }];
    b!.dateChanges = [{ from: day(-1), to: day(-3) }];
    const items = (await service.ledger(me)).agreements[0]!.assessment.pace!.items;
    expect(items.find((i) => i.key === a!.key)).toMatchObject({ due: day(-20), movedTo: day(-3) });
    expect(items.find((i) => i.key === b!.key)).toEqual({ key: b!.key, summary: b!.summary, due: day(-3), finished: day(-3) });
  });
  it('ignores other projects and work the person cannot see', async () => {
    await setup(contract, day(65));
    history(10, 12, { projectId: '10001' });
    history(7, 12);
    history(5, 12, { restricted: true });
    expect((await service.ledger(me)).agreements[0]!.assessment.pace).toBeUndefined();
    expect((await service.ledger(me)).agreements[0]!.assessment.status).toBe('on-track');
  });
  it('goes by the plan alone when Jira cannot answer', async () => {
    await setup(contract, day(65));
    history(10, 12);
    state.searchFails = true;
    expect((await service.ledger(me)).agreements[0]!.assessment.status).toBe('on-track');
  });
  it('tells Rovo the likely finish, and keeps it in a what-if', async () => {
    const { issue } = await setup(contract, day(65));
    history(10, 12);
    expect(await checkAgreementAction({ agreement: 'River' })).toMatchObject({ status: 'at-risk', likelyFinishGoingByPastWork: day(77) });
    expect(await whatIfAction({ issueKey: issue.key, newDueDate: day(40) })).toMatchObject({ after: { status: 'on-track' } });
  });
});

describe('personal data', () => {
  it('never stores who made a change', async () => {
    const who = { accountId: 'account-123', today };
    await loadDemo('10000', who);
    const g = (await service.ledger(who)).agreements.find((v) => v.assessment.kind === 'renews')!.agreement;
    await service.recordRequest(g.id, { kind: 'cancel' }, who);
    expect(JSON.stringify(await listAgreements())).not.toContain('account-123');
  });
});

describe('the answer in Jira search', () => {
  const contract = { kind: 'renews' as const, ruleId: 'custom', notice: { count: 30, unit: 'days' as const }, renewMonths: 12 };
  it('labels linked work, keeps it current, and never includes the cost', async () => {
    const { id, issue } = await setup({ ...contract, cost: { amount: 48000, currency: 'USD' } }, day(30));
    expect(state.marks.get(issue.id)).toEqual({ status: 'ok', lastDay: day(70), agreement: 'River sensors' });
    issue.dueDate = day(90);
    await changed(issue.id);
    expect(state.marks.get(issue.id)).toMatchObject({ status: 'late' });
    const v = await service.unlinkIssue(id, issue.id, me);
    expect(v.items).toEqual([]);
    expect(state.marks.size).toBe(0);
  });
  it('clears the label when the agreement is deleted', async () => {
    const { id } = await setup(contract, day(30));
    expect(state.marks.size).toBe(1);
    await service.deleteAgreement(id);
    expect(state.marks.size).toBe(0);
  });
  it('puts back a missing label in the daily check', async () => {
    const { issue } = await setup(contract, day(30));
    state.marks.clear();
    await daily();
    expect(state.marks.get(issue.id)).toMatchObject({ status: 'ok' });
  });
  it.each([false, true])('labels the samples as soon as they load (Jira search lagging: %s)', async (lagging) => {
    state.searchFails = lagging;
    await loadDemo('10000', me);
    const of = (name: string) => [...state.marks.values()].filter((m) => m.agreement === name).map((m) => m.status);
    expect(of('Helpdesk software')).toEqual(['likely-late', 'likely-late', 'likely-late']);
    expect(of('Office cleaning')).toEqual(['start-now']);
    expect(of('Design tool licences')).toEqual(['too-late']);
    expect(of('Clinic website rebuild')).toEqual(['ok', 'ok']);
    expect(of('Soil carbon research grant')).toEqual(['late', 'late']);
  });
  it('never blocks a change when the label cannot be saved', async () => {
    state.propertyFails = true;
    const { issue } = await setup(contract, day(30));
    issue.dueDate = day(90);
    await changed(issue.id);
    expect(state.comments).toHaveLength(1);
  });
});

describe('what the agent can change', () => {
  const contract = { name: 'Ticket tool', project: 'LAB', contractText: sampleContract(today) };
  type Read = { lastDay: string; notice: { period: string; contractSays: string }; problem?: string };
  const read = async (over = {}) => (await readContractAction({ ...contract, ...over })) as Read;

  it('adds a contract only with the last day the text gives', async () => {
    const r = await read();
    expect(r.notice).toMatchObject({ period: '90 days', contractSays: expect.stringContaining('ninety (90) days') });
    expect(agreements()).toEqual([]);
    for (const lastDay of [undefined, addDays(r.lastDay, 1), 'yes']) expect(await addAgreementAction({ ...contract, lastDay })).toHaveProperty('problem', expect.stringContaining('Nothing was saved'));
    expect(agreements()).toEqual([]);
    const issue = addIssue({ dueDate: day(10) });
    expect(await addAgreementAction({ ...contract, lastDay: r.lastDay, workItems: issue.key })).toMatchObject({ added: true, lastDayToCancel: r.lastDay, workFinishes: day(10) });
    expect(agreements()[0]).toMatchObject({ projectId: '10000', shareInSearch: false, clause: expect.stringContaining('ninety'), terms: { cost: { amount: 18600 }, renewMonths: 12 }, issueIds: [issue.id] });
    expect(await read()).toHaveProperty('problem', expect.stringContaining('already has'));
  });
  it('says so when the agreement is saved but the work cannot be linked', async () => {
    const { lastDay } = await read();
    expect(await addAgreementAction({ ...contract, lastDay, workItems: 'LAB-999' })).toMatchObject({ added: true, problem: expect.stringContaining('LAB-999') });
    expect(agreements()).toHaveLength(1);
  });
  it('never lets the model overrule the contract or fill a gap by guessing', async () => {
    expect((await read({ noticePeriod: '30 days' })).problem).toContain('The contract gives 90 days, not 30 days');
    expect((await read({ endDate: day(400) })).problem).toContain('The contract gives');
    expect((await read({ contractText: 'This agreement renews automatically each year.' })).problem).toMatch(/date it renews or ends, or how much notice.*Don't guess/);
    const filled = await read({ contractText: 'This agreement renews automatically each year.', endDate: day(200), noticePeriod: '8 weeks' });
    expect(filled).toMatchObject({ lastDay: day(144), notice: { period: '56 days', contractSays: null } });
    expect((await read({ contractText: '' })).problem).toContain('exact words');
  });
  it('asks which project, and needs an admin', async () => {
    expect((await read({ project: undefined })).problem).toContain('Ask which project');
    expect((await read({ project: 'Nope' })).problem).toContain('not an admin of a project called "Nope"');
    const issue = addIssue();
    expect(await read({ project: undefined, context: { jira: { issueKey: issue.key } } })).toHaveProperty('lastDay');
    const { lastDay } = await read();
    state.access.admin.clear();
    expect(await addAgreementAction({ ...contract, lastDay })).toHaveProperty('problem', expect.stringContaining('Only a project admin'));
    expect(agreements()).toEqual([]);
  });
  it('changes dates only to the ones the person was shown', async () => {
    const { issue } = await setup({ kind: 'renews', ruleId: 'custom', notice: { count: 30, unit: 'days' }, renewMonths: 12 });
    const { datesToConfirm } = (await checkAgreementAction({ agreement: 'River' })) as { datesToConfirm: string };
    expect(datesToConfirm).toMatch(new RegExp(`^${issue.key} to \\d{4}-\\d{2}-\\d{2}$`));
    for (const wrong of [undefined, 'yes', `${issue.key} to ${day(5)}`]) expect(await changeDatesAction({ agreement: 'River', datesToConfirm: wrong })).toHaveProperty('problem', expect.stringContaining('Nothing was changed'));
    expect(issue.dueDate).toBe(day(90));
    state.access.edit.clear();
    expect(await changeDatesAction({ agreement: 'River', datesToConfirm })).toHaveProperty('problem', expect.stringContaining('permission'));
    state.access.edit.add('10000');
    expect(await changeDatesAction({ agreement: 'River', datesToConfirm })).toMatchObject({ status: 'on-track', changedInJira: [{ workItem: issue.key, from: day(90) }] });
    expect(`${issue.key} to ${issue.dueDate}`).toBe(datesToConfirm);
    expect(await changeDatesAction({ agreement: 'River', datesToConfirm })).toHaveProperty('problem', expect.stringContaining('No dates need to change'));
  });
});
