import { describe, expect, it } from 'vitest';
import {
  addDays, addMonths, assess, daysBetween, draftProblems, endOfMonth, isISODate, lastWeekdayOnOrBefore,
  madeItWith, movesToFit, nextTermEnd, paceOf, pickRoute, roomFor, suggestedEnd, todayIn, trackRecord, whatIf, withMoves, writeDraft, type DraftInput, type Terms, type WorkItem,
} from '../src/engine';

const terms = (over: Partial<Terms> = {}): Terms => ({
  kind: 'ends', endDate: '2027-03-31', ruleId: 'us-federal', oneTimeUsed: false, oneTimeProhibited: false, ...over,
});
const item = (id: string, dueDate?: string, over: Partial<WorkItem> = {}): WorkItem => ({
  id, key: `LAB-${id}`, summary: `Task ${id}`, done: false, ...(dueDate ? { dueDate } : {}), ...over,
});
const TODAY = '2026-12-17';

describe('dates', () => {
  it('handles leap days, short months and year ends', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-01-05', -10)).toBe('2026-12-26');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-02-29', 12)).toBe('2029-02-28');
    expect(addMonths('2027-11-30', 3)).toBe('2028-02-29');
    expect(endOfMonth('2028-02-03')).toBe('2028-02-29');
    expect(daysBetween('2027-03-31', '2027-04-14')).toBe(14);
  });
  it('rejects impossible dates', () => {
    expect(isISODate('2027-02-29')).toBe(false);
    expect(isISODate('2027-2-1')).toBe(false);
    expect(isISODate(undefined)).toBe(false);
    expect(isISODate('2028-02-29')).toBe(true);
  });
  it('moves weekends back to Friday', () => {
    expect(lastWeekdayOnOrBefore('2027-03-21')).toBe('2027-03-19'); // Sunday
    expect(lastWeekdayOnOrBefore('2027-03-20')).toBe('2027-03-19'); // Saturday
    expect(lastWeekdayOnOrBefore('2027-03-19')).toBe('2027-03-19');
  });
  it('uses the reader\'s zone for today', () => {
    const now = new Date('2026-12-17T20:00:00Z');
    expect(todayIn('Asia/Kolkata', now)).toBe('2026-12-18');
    expect(todayIn('America/Los_Angeles', now)).toBe('2026-12-17');
    expect(todayIn('Not/AZone', now)).toBe('2026-12-17');
  });
});

describe('the last day to ask', () => {
  it('is 10 calendar days before a federal award ends', () => {
    const a = assess(terms(), [item('1', '2027-04-14')], TODAY);
    expect(a).toMatchObject({ status: 'ask-now', askBy: '2027-03-21', askByWeekday: '2027-03-19', daysOver: 14, projectedFinish: '2027-04-14' });
    expect(a.headline).toBe('Ask for more time by Sunday 21 March 2027.');
    expect(a.reasons).toEqual(['LAB-1 is due 14 Apr 2027, 14 days after the agreement ends.']);
  });
  it('moves 35 days sooner on an NSF award once the one-time extension is gone', () => {
    const work = [item('1', '2027-04-14')];
    expect(assess(terms({ ruleId: 'nsf' }), work, TODAY).askBy).toBe('2027-03-21');
    const a = assess(terms({ ruleId: 'nsf', oneTimeUsed: true }), work, TODAY);
    expect(a.askBy).toBe('2027-02-14');
    expect(a.routeNote).toContain('35 days sooner');
  });
  it('is still open on the day itself and closed the day after', () => {
    const work = [item('1', '2027-04-14')];
    expect(assess(terms(), work, '2027-03-21').status).toBe('ask-now');
    expect(assess(terms(), work, '2027-03-21').headline).toContain('Today is the last day');
    expect(assess(terms(), work, '2027-03-22').status).toBe('too-late');
  });
  it('switches to approval when the slip passes 12 months', () => {
    expect(pickRoute(terms(), '2028-03-31').route.id).toBe('one-time');
    expect(pickRoute(terms(), '2028-04-01').route.id).toBe('approval');
  });
  it('uses the number typed in for a custom funder', () => {
    expect(assess(terms({ ruleId: 'custom', notice: { count: 60, unit: 'days' } }), [], TODAY).askBy).toBe('2027-01-30');
  });
  it('refuses a rule it does not know', () => {
    expect(() => assess(terms({ ruleId: 'nope' }), [], TODAY)).toThrow(/Unknown rule/);
  });
});

describe('status', () => {
  it('fits when work finishes on the last day', () => {
    expect(assess(terms(), [item('1', '2027-03-31')], TODAY).status).toBe('on-track');
    expect(assess(terms(), [item('1', '2027-04-01')], TODAY).status).toBe('ask-now');
  });
  it('never claims on-track when something is undated or hidden', () => {
    expect(assess(terms(), [item('1', '2027-02-01'), item('2')], TODAY).status).toBe('unclear');
    expect(assess(terms(), [item('1', '2027-02-01')], TODAY, 1).status).toBe('unclear');
    expect(assess(terms(), [item('1', '2027-02-01', { done: true })], TODAY, 1).status).toBe('unclear');
    expect(assess(terms(), [], TODAY, 1).status).toBe('unclear');
  });
  it('lets a parent\'s date cover an undated child', () => {
    const a = assess(terms(), [item('1', '2027-02-01'), item('2', undefined, { parentId: '1' })], TODAY);
    expect(a.status).toBe('on-track');
    expect(a.undated).toEqual([]);
    expect(a.driver?.id).toBe('1');
  });
  it('ignores finished work, even if it was due after the end', () => {
    expect(assess(terms(), [item('1', '2027-06-01', { done: true })], TODAY).status).toBe('done');
    expect(assess(terms(), [item('1', '2027-06-01', { done: true }), item('2', '2027-01-01')], TODAY).status).toBe('on-track');
  });
  it('treats overdue open work as finishing today at the earliest', () => {
    const a = assess(terms(), [item('1', '2026-12-01')], TODAY);
    expect(a.projectedFinish).toBe(TODAY);
    expect(a.overdue).toHaveLength(1);
    const ended = assess(terms(), [item('1', '2027-03-20')], '2027-04-05');
    expect(ended.status).toBe('ended');
    expect(ended.reasons[0]).toBe('LAB-1 is still open 5 days after the agreement ended.');
  });
  it('tracks a request until the work outgrows it', () => {
    const request = { kind: 'extend' as const, route: 'one-time' as const, newEndDate: '2027-04-30', sentOn: TODAY };
    expect(assess(terms({ request }), [item('1', '2027-04-14')], TODAY).status).toBe('requested');
    const a = assess(terms({ request }), [item('1', '2027-05-03')], TODAY);
    expect(a.status).toBe('ask-now');
    expect(a.reasons.join(' ')).toContain('no longer covers the work');
  });
  it('says nothing is linked', () => expect(assess(terms(), [], TODAY).status).toBe('no-work'));
  it('reminds the team near the cutoff even when work fits', () => {
    expect(assess(terms(), [item('1', '2027-03-25')], '2027-03-07').reasons.join(' ')).toContain('Only 14 days left');
    expect(assess(terms(), [item('1', '2027-03-25')], '2027-03-06').reasons).toEqual([]);
  });
});

it('what-if changes the answer without changing the input', () => {
  const work = [item('1', '2027-03-20')];
  expect(whatIf(terms(), work, TODAY, '1', '2027-04-14').status).toBe('ask-now');
  expect(work[0]!.dueDate).toBe('2027-03-20');
});

describe('the letter', () => {
  const input = (over: Partial<DraftInput> = {}): DraftInput => ({
    kind: 'extend', noticeTo: '',
    name: 'River sensors', reference: 'AB-123', party: 'Program officer', reason: 'Flooding delayed the field season.',
    newEndDate: '2027-04-30', answers: { needsFunds: false, changesScope: false, onlyToSpend: false }, ...over,
  });
  const work = [item('1', '2027-04-14'), item('2', '2027-02-01')];
  const a = assess(terms(), work, TODAY);

  it('suggests the end of the month the work finishes in, inside the cap', () => {
    expect(suggestedEnd(terms(), a)).toBe('2027-04-30');
    const year = assess(terms({ endDate: '2027-03-15' }), [item('1', '2028-03-10')], TODAY);
    expect(suggestedEnd(terms({ endDate: '2027-03-15' }), year)).toBe('2028-03-15');
  });
  it('carries the dates, the reason, the late work only, and the rule', () => {
    const d = writeDraft(terms(), a, input());
    expect(d.askBy).toBe('2027-03-21');
    expect(d.body).toContain('Revised end date: Friday 30 April 2027');
    expect(d.body).toContain('Flooding delayed the field season.');
    expect(d.body).toContain('LAB-1');
    expect(d.body).not.toContain('LAB-2');
    expect(d.body).toContain('2 CFR 200.308(g)(2)');
  });
  it('changes route when money or scope changes', () => {
    const d = writeDraft(terms({ ruleId: 'nsf' }), a, input({ answers: { needsFunds: true, changesScope: false, onlyToSpend: false } }));
    expect(d.route.id).toBe('approval');
    expect(d.askBy).toBe('2027-02-14');
    expect(d.body).not.toContain('No additional funds');
  });
  it('blocks a request that would be refused', () => {
    expect(draftProblems(terms(), a, input())).toEqual([]);
    expect(draftProblems(terms(), a, input({ reason: ' ' }))).toHaveLength(1);
    expect(draftProblems(terms(), a, input({ newEndDate: '2027-04-10' }))[0]).toContain('too early');
    expect(draftProblems(terms(), a, input({ newEndDate: '2027-03-31' }))[0]).toContain('after the current one');
    expect(draftProblems(terms(), a, input({ answers: { needsFunds: false, changesScope: false, onlyToSpend: true } }))[0]).toContain('leftover');
  });
});

describe('an agreement that renews by itself', () => {
  const lease = (over: Partial<Terms> = {}): Terms => terms({
    kind: 'renews', ruleId: 'custom', notice: { count: 90, unit: 'days' }, renewMonths: 12, cost: { amount: 48000, currency: 'USD' }, ...over,
  });
  const sent = { sentOn: TODAY };

  it('compares work with the last day to cancel, not with the renewal date', () => {
    const a = assess(lease(), [item('1', '2027-01-23')], TODAY);
    expect(a).toMatchObject({ status: 'ask-now', askBy: '2026-12-31', limit: '2026-12-31', daysOver: 23 });
    expect(a.headline).toBe("The work won't be finished by Thursday 31 December 2026, the last day to cancel.");
    expect(a.reasons).toEqual([
      'LAB-1 is due 23 Jan 2027, 23 days after the last day to cancel.',
      'If nobody gives notice, it renews on 31 Mar 2027 for another 12 months ($48,000).',
    ]);
  });
  it('counts months as months, not as 30 days each', () => {
    expect(assess(lease({ notice: { count: 3, unit: 'months' } }), [], TODAY).askBy).toBe('2026-12-31');
    expect(assess(lease({ endDate: '2027-05-31', notice: { count: 3, unit: 'months' } }), [], TODAY).askBy).toBe('2027-02-28');
    expect(assess(lease({ endDate: '2027-05-31' }), [], TODAY).askBy).toBe('2027-03-02');
  });
  it('asks for a decision when the work is done or the last day is near, and is quiet before that', () => {
    const far = lease({ endDate: '2027-06-30' });
    expect(assess(far, [], TODAY).status).toBe('no-work');
    expect(assess(far, [item('1', '2027-02-01')], TODAY).status).toBe('on-track');
    expect(assess(far, [item('1')], TODAY).status).toBe('unclear');
    expect(assess(far, [item('1', '2027-02-01', { done: true })], TODAY).status).toBe('decide');
    expect(assess(lease(), [], TODAY).status).toBe('decide');
    expect(assess(lease(), [], '2026-12-31').headline).toBe('Today is the last day to cancel.');
    expect(assess(lease(), [], '2027-01-01').status).toBe('too-late');
    expect(assess(lease(), [], '2027-04-01').status).toBe('ended');
  });
  it('goes quiet once someone chose to keep it', () => {
    expect(assess(lease({ keep: true }), [item('1', '2027-06-01')], '2027-01-05').status).toBe('kept');
  });
  it('after notice, warns if the service stops before the work is finished', () => {
    const cancelled = lease({ request: { kind: 'cancel', ...sent } });
    expect(assess(cancelled, [item('1', '2027-03-20')], TODAY)).toMatchObject({ status: 'requested', limit: '2027-03-31' });
    const gap = assess(cancelled, [item('1', '2027-04-10')], TODAY);
    expect(gap.status).toBe('gap');
    expect(gap.reasons[0]).toBe('LAB-1 is due 10 Apr 2027, 10 days after it stops.');
    expect(assess(cancelled, [], '2027-04-01').status).toBe('closed');
    expect(gap.reasons.join(' ')).toContain("hasn't confirmed");
  });
  it('does not let an unanswered request hide the last day', () => {
    const t = lease({ endDate: '2027-06-30', request: { kind: 'extend', route: 'approval', newEndDate: '2027-08-31', ...sent } });
    const work = [item('1', '2027-08-10')];
    expect(assess(t, work, TODAY).status).toBe('requested');
    const near = assess(t, work, '2027-03-25');
    expect(near.status).toBe('decide');
    expect(near.reasons.join(' ')).toContain('Without a yes');
    expect(assess(t, work, '2027-04-02').status).toBe('too-late');
  });
  it('moves to the next term, skipping any that went by unnoticed', () => {
    expect(nextTermEnd(lease(), '2027-04-01')).toBe('2028-03-31');
    expect(nextTermEnd(lease(), '2029-01-01')).toBe('2029-03-31');
    expect(nextTermEnd(lease({ endDate: '2027-01-31', renewMonths: 1 }), '2027-03-05')).toBe('2027-03-31');
  });
  it('writes a cancellation that needs no reason, and a request for a shorter renewal that does', () => {
    const a = assess(lease(), [item('1', '2027-04-23')], TODAY);
    const input: DraftInput = {
      kind: 'cancel', name: 'Helpdesk', reference: 'C-9', party: 'Example Desk', noticeTo: 'contracts@example.com', reason: '',
      newEndDate: '2027-04-30', answers: { needsFunds: false, changesScope: false, onlyToSpend: false },
    };
    expect(draftProblems(lease(), a, input)).toEqual([]);
    const cancel = writeDraft(lease(), a, input);
    expect(cancel.subject).toBe('Notice of non-renewal: Helpdesk (C-9)');
    expect(cancel.body).toContain('we will not renew "Helpdesk" (C-9)');
    expect(cancel.body).toContain('Send to: contracts@example.com');
    expect(cancel.body).not.toContain('LAB-1');
    expect(draftProblems(lease(), a, { ...input, kind: 'extend' })).toHaveLength(1);
    const short = writeDraft(lease(), a, { ...input, kind: 'extend', reason: 'We are moving.' });
    expect(short.body).toContain('Requested end date: Friday 30 April 2027');
    expect(short.body).toContain('before Thursday 31 December 2026');
    expect(draftProblems(terms(), a, input)[0]).toContain('nothing to cancel');
  });
});

describe('how past work went', () => {
  const past = (...late: number[]) => late.map((n, i) => ({ key: `OLD-${i}`, summary: 'Old', due: '2026-11-01', finished: addDays('2026-11-01', n) }));
  const twelve = paceOf(past(18, 16, 15, 14, 13, 12, 12, 11, 0, -2, 6))!;
  // Renews 10 April 2027 with 90 days' notice, so the last day to cancel is Sunday 10 January.
  const renewal = terms({ kind: 'renews', endDate: '2027-04-10', ruleId: 'custom', notice: { count: 90, unit: 'days' }, renewMonths: 12 });
  const on = (due: string, pace = twelve as ReturnType<typeof paceOf>, t = renewal, today = TODAY) => assess(t, [item('1', due)], today, 0, pace);

  it('says nothing without enough finished work, and uses the middle value so an outlier cannot move it', () => {
    expect(paceOf(past(9, 9, 9, 9, 9, 9, 9))).toBeUndefined();
    expect(paceOf(past(1, 1, 1, 1, 1, 1, 1, 500))).toMatchObject({ typicalDays: 1, count: 8, lateCount: 8 });
    expect(paceOf(past(0, 0, 0, 0, 10, 10, 10, 10))).toMatchObject({ typicalDays: 0, lateCount: 4 });
    expect(twelve).toMatchObject({ typicalDays: 12, count: 11, lateCount: 9 });
  });
  it('warns when the plan fits but past work says it will not', () => {
    const a = on('2027-01-08');
    expect(a).toMatchObject({ status: 'at-risk', projectedFinish: '2027-01-08', likelyFinish: '2027-01-20', daysOver: -2 });
    expect(a.headline).toContain("past work says you won't");
    expect(a.reasons.slice(0, 2)).toEqual([
      'The plan finishes on 8 Jan 2027, 2 days before the last day to cancel. Only 2 of the last 11 finished items would have made it with that much room.',
      'Past work in this project usually finished 12 days late (9 of the last 11 items were late). That would make it 20 Jan 2027, 10 days too late.',
    ]);
    expect(on('2027-01-10').reasons[0]).toBe('The plan finishes on 10 Jan 2027, on the day you must decide. Only 2 of the last 11 finished items would have made it with that much room.');
  });
  it('changes nothing for a team that is on time, early, or leaves enough room', () => {
    const plain = assess(renewal, [item('1', '2027-01-08')], TODAY);
    expect(plain.status).toBe('on-track');
    for (const p of [paceOf(past(0, 0, 0, 0, 0, 0, 0, 0)), paceOf(past(-5, -5, -5, -5, -5, -5, -5, 3))]) {
      expect(on('2027-01-08', p)).toMatchObject({ status: 'on-track', reasons: plain.reasons });
      expect(on('2027-01-08', p).likelyFinish).toBeUndefined();
    }
    expect(on('2026-12-29').status).toBe('on-track');
    expect(on('2026-12-29').reasons[0]).toContain('Even then, this would finish in time.');
    expect(on('2026-12-30').status).toBe('at-risk');
  });
  it('tests the estimate on finished work, never using an item to predict itself', () => {
    // Due dates: 119 days off over 11 items. Estimate: 6+4+3+2+1+0+0+1+12+14+6 = 49.
    expect(trackRecord(twelve)).toEqual({ planOff: 11, estimateOff: 4 });
    expect(trackRecord(paceOf(past(5, 5, 5, 5, 5, 5, 5, 5))!)).toEqual({ planOff: 5, estimateOff: 0 });
    // Says nothing when the estimate is no better than the due dates.
    expect(trackRecord(paceOf(past(0, 0, 0, 0, 0, 0, 0, 0))!)).toBeUndefined();
    expect(trackRecord(paceOf(past(-9, -9, -9, -9, -9, -9, -9, -9))!)).toBeUndefined();
  });
  it('judges work by its first date and says when Jira hides the delay', () => {
    const moved = past(12, 12, 12, 12, 12, 0, 0, 0).map((p, i) => (i < 3 ? { ...p, movedTo: p.finished } : p));
    expect(paceOf(moved)).toMatchObject({ typicalDays: 12, lateCount: 5, hiddenLate: 3 });
    expect(on('2027-01-10', paceOf(moved)).reasons.join(' ')).toContain('5 of the last 8 items were late, and 3 of those look on time in Jira because the due date was moved');
    // Pushed back, and late even then: no secret.
    expect(paceOf(moved.map((p) => ('movedTo' in p ? { ...p, movedTo: addDays(p.finished, -1) } : p)))!.hiddenLate).toBe(0);
    expect(on('2027-01-10').reasons.join(' ')).not.toContain('look on time');
  });
  it('gives the odds when the plan fits but is a gamble', () => {
    const mixed = paceOf(past(0, 0, 0, 0, 0, 30, 30, 30))!;
    const a = on('2027-01-10', mixed);
    expect(a.status).toBe('on-track');
    expect(a.odds).toEqual({ made: 5, of: 8 });
    expect(a.reasons).toContain('Only 5 of the last 8 finished items would have made it with this much room.');
    // Good odds are kept for whoever asks, not added to the page.
    const safe = on('2027-01-10', paceOf(past(0, 0, 0, 0, 0, 0, 0, 30)));
    expect(safe.odds).toEqual({ made: 7, of: 8 });
    expect(safe.reasons.join(' ')).not.toContain('made it');
    expect(on('2027-06-30', mixed).odds).toBeUndefined();
  });
  it('counts how many past items would have made it', () => {
    expect([-3, 0, 2, 6, 12, 18].map((n) => madeItWith(twelve, n))).toEqual([0, 2, 2, 3, 6, 11]);
    expect(on('2027-01-10', paceOf(past(9, 9, 9, 9, 9, 9, 9, 9))).reasons[0]).toContain('None of the last 8 finished items');
  });
  it('never softens a worse answer, and works for agreements that end', () => {
    expect(on('2027-02-02').status).toBe('ask-now');
    expect(on('2027-02-02').reasons.join(' ')).toContain('so it could be 14 Feb 2027');
    expect(on('2027-01-08', twelve, renewal, '2026-12-30').status).toBe('decide');
    expect(on('2027-01-08', twelve, { ...renewal, keep: true }).status).toBe('kept');
    expect(on('2027-01-08', twelve, { ...renewal, request: { kind: 'cancel', sentOn: TODAY } }).status).toBe('requested');
    const ends = on('2027-03-25', twelve, terms());
    expect(ends).toMatchObject({ status: 'at-risk', likelyFinish: '2027-04-06' });
    expect(ends.headline).toContain('last day to ask for more time is Sunday 21 March 2027');
    expect(assess(renewal, [], TODAY, 0, twelve).status).toBe('no-work');
  });
  it('leaves enough room for three in four past items, or for the usual delay when that is all there is', () => {
    expect(roomFor(twelve)).toBe(15); // 9 of 11
    expect(roomFor(paceOf(past(-3, -3, -3, -3, -3, -3, -3, 9))!)).toBe(0);
    const fixed = (t: string) => { const a = on('2027-01-08', twelve, renewal, t); return withMoves(renewal, [item('1', '2027-01-08')], t, movesToFit(a), 0, twelve); };
    expect(fixed(TODAY).odds).toEqual({ made: 10, of: 11 }); // moved back to a Friday, so one day more
    // Usually 20 days late, and 40 days of room is needed for good odds. With 30 days left, cover the 20.
    const slow = paceOf(past(20, 20, 20, 20, 20, 40, 40, 40))!;
    expect(on('2027-01-08', slow, renewal, '2026-12-11')).toMatchObject({ status: 'at-risk', aimFor: '2026-12-21' });
  });
  it('aims for a weekday with room for the delay, and for the last day itself when there is no room', () => {
    const a = on('2027-01-08');
    expect(movesToFit(a)).toMatchObject([{ key: 'LAB-1', from: '2027-01-08', to: '2026-12-25' }]);
    expect(withMoves(renewal, [item('1', '2027-01-08')], TODAY, movesToFit(a), 0, twelve).status).toBe('on-track');
    const tight = paceOf(past(60, 60, 60, 60, 60, 60, 60, 60));
    expect(movesToFit(on('2027-02-02', tight))).toMatchObject([{ to: '2027-01-08' }]);
    expect(movesToFit(on('2027-01-08', tight))).toEqual([]);
  });
  it('asks for enough time to cover the usual delay', () => {
    const late = (pace?: typeof twelve) => suggestedEnd(terms(), assess(terms(), [item('1', '2027-04-25')], TODAY, 0, pace));
    expect(late()).toBe('2027-04-30');
    expect(late(twelve)).toBe('2027-05-31');
  });
  it('adds the delay to the due date, not to today, for work that is already overdue', () => {
    expect(on('2026-12-10').likelyFinish).toBe('2026-12-22');
    expect(on('2026-11-01').likelyFinish).toBe(TODAY);
  });
});
