import { describe, expect, it } from 'vitest';
import { addDays, addMonths, assess, readContract, sampleContract, sentences, type Terms, type WorkItem } from '../src/engine';

const TODAY = '2026-12-18';
const read = (t: string) => readContract(t, TODAY);

describe('the contract reader', () => {
  it('reads a whole contract, with the sentence behind each value', () => {
    const r = read(sampleContract(TODAY));
    expect(r.kind?.value).toBe('renews');
    expect(r.notice).toMatchObject({ value: { count: 90, unit: 'days' } });
    expect(r.notice!.quote).toContain("ninety (90) days' written notice of non-renewal");
    expect(r.notice!.note).toBeUndefined(); // 30 days to pay or fix a breach is not a notice period
    expect(r.renewMonths?.value).toBe(12);
    expect(r.endDate?.value).toBe(addDays(addMonths(addMonths(addDays(TODAY, 170), -24), 24), -1));
    expect(r.endDate?.note).toContain('24 months from');
    expect(r.cost?.value).toEqual({ amount: 18600, currency: 'USD' });
    expect(r.noticeTo?.value).toBe('contracts@example.com');
    expect(r.cautions.map((c) => c.text)).toEqual(['Notice may only count from the day it arrives. Send it early enough.']);
  });

  it.each([
    ['This Agreement will automatically renew for additional one-year terms unless cancelled at least 30 days prior to the end of the then-current term.', 30, 'days', 12],
    ['The term renews automatically for a further 12 months unless you give us three months\' notice before the expiry date.', 3, 'months', 12],
    ['This Order Form shall be automatically extended for successive twelve (12) month periods, unless either party notifies the other of non-renewal no later than sixty (60) days before the renewal date.', 60, 'days', 12],
    ['The Subscription will renew annually. Customer may opt out of renewal by written notice of not less than one hundred and eighty (180) days before the end of the current term.', 180, 'days', 12],
    ['The lease shall renew for successive periods of 2 years unless notice of termination is given six (6) weeks before the end of the term.', 42, 'days', 24],
    ['Unless terminated by 45 days prior written notice of non-renewal, this agreement renews for successive 6-month terms.', 45, 'days', 6],
  ])('reads: %s', (t, count, unit, months) => {
    const r = read(t);
    expect(r.kind?.value).toBe('renews');
    expect(r.notice?.value).toEqual({ count, unit });
    expect(r.renewMonths?.value).toBe(months);
  });

  it('joins lines a PDF broke in the middle of a sentence', () => {
    const r = read('4.2 This Agreement shall automatically\nrenew for successive terms of one (1)\nyear unless either party gives ninety\n(90) days notice before the end of the term.\n4.3 Other things.');
    expect(r.notice?.value).toEqual({ count: 90, unit: 'days' });
    expect(r.renewMonths?.value).toBe(12);
  });
  it('keeps "Label: value" lines apart', () => {
    const r = read('Start date: 1 April 2025\nRenewal date: 1 April 2027\nAnnual fee: £9,600\nNotice period: 60 days before renewal date');
    expect(r.endDate?.value).toBe('2027-04-01');
    expect(r.cost?.value).toEqual({ amount: 9600, currency: 'GBP' });
    expect(r.notice?.value).toEqual({ count: 60, unit: 'days' });
  });
  it('does not end a sentence at "Inc." or a clause number', () => {
    expect(sentences('12. The supplier is Example Inc. The Customer pays. Done.')).toEqual(['12. The supplier is Example Inc. The Customer pays.', 'Done.']);
  });

  it('reads the date formats contracts use', () => {
    for (const d of ['31 March 2027', '31st day of March 2027', 'March 31, 2027', '2027-03-31', '31/03/2027', '3/31/2027', '31 Mar 2027'])
      expect(read(`This Agreement expires on ${d}.`).endDate?.value, d).toBe('2027-03-31');
  });
  it('rolls a term that has passed forward, and says so', () => {
    const r = read('The initial term ends on 31 March 2024. It shall automatically renew for successive periods of twelve months.');
    expect(r.endDate?.value).toBe('2027-03-31');
    expect(r.endDate?.note).toContain('31 Mar 2024');
  });

  it('leaves out what could be read two ways, and says why', () => {
    const day = read('This Agreement expires on 03/04/2027.');
    expect(day.endDate).toBeUndefined();
    expect(day.cautions[0]!.text).toContain('two different days');
    const clash = read('It renews unless you give ninety (60) days notice before the end of the term.');
    expect(clash.notice).toBeUndefined();
    expect(clash.cautions[0]!.text).toContain("don't match");
    const working = read('It renews unless you give 20 business days notice before the renewal date.');
    expect(working.notice).toBeUndefined();
    expect(working.cautions[0]!.text).toContain('not calendar days');
    const two = read('The service ends on 31 March 2027. Support ends on 30 June 2027.');
    expect(two.endDate).toBeUndefined();
    expect(two.cautions[0]!.text).toContain('31 Mar 2027, 30 Jun 2027');
  });
  it('uses the longest of two notice periods and shows the other', () => {
    const r = read('Either party may give 30 days notice of non-renewal. For enterprise plans, notice of non-renewal must be given at least 90 days before renewal.');
    expect(r.notice).toMatchObject({ value: { count: 90, unit: 'days' }, note: expect.stringContaining('longest') });
    expect(r.cautions[0]!.text).toContain('30 days');
  });
  it('ignores notice that has nothing to do with renewing', () => {
    for (const t of [
      'Either party may terminate on 30 days notice if the other fails to cure a breach before the end of the term.',
      'The Supplier may increase fees at renewal by giving 60 days prior notice.',
      'Invoices are payable within 30 days of notice.',
    ]) expect(read(t).notice, t).toBeUndefined();
  });
  it('does not mistake a contract that stops for one that renews', () => {
    const r = read('This Agreement ends on 30 June 2027 and shall not automatically renew.');
    expect(r.kind?.value).toBe('ends');
    expect(r.endDate?.value).toBe('2027-06-30');
  });
  it('works out a yearly cost from a monthly one, and skips amounts that are not the price', () => {
    const r = read('It renews for successive periods of 12 months. The subscription fee is $1,250.50 per month.');
    expect(r.cost).toMatchObject({ value: { amount: 15006, currency: 'USD' }, note: expect.stringContaining('12-month') });
    expect(read('Total liability shall not exceed the fees of $100,000.').cost).toBeUndefined();
    expect(read('The price is $40 per user per month.').cost).toBeUndefined();
  });
  it('reads amounts as each country writes them', () => {
    const cost = (t: string) => read(`The annual fee is ${t}.`).cost?.value;
    expect(cost('EUR 24.000')).toEqual({ amount: 24000, currency: 'EUR' });
    expect(cost('€24.000,00')).toEqual({ amount: 24000, currency: 'EUR' });
    expect(cost('$24,000.00')).toEqual({ amount: 24000, currency: 'USD' });
    expect(cost('INR 4,50,000')).toEqual({ amount: 450000, currency: 'INR' });
    expect(cost('950 GBP')).toEqual({ amount: 950, currency: 'GBP' });
  });
  it('reads short order forms and plain end dates', () => {
    const r = read('Initial Term: 12 months from 1 February 2026. Renewal: automatic, 12 months. Notice: 90 days prior to renewal.');
    expect([r.kind?.value, r.endDate?.value, r.renewMonths?.value, r.notice?.value.count]).toEqual(['renews', '2027-01-31', 12, 90]);
    expect(read('The agreement will terminate on December 31, 2026 unless renewed by mutual written agreement.')).toMatchObject({ endDate: { value: '2026-12-31' } });
  });
  it('does not treat a right to leave at any time as a renewal deadline', () => {
    expect(read('Either party can terminate for convenience at any time on 30 days written notice.')).toEqual({ cautions: [] });
  });
  it('finds nothing in text that is not a contract, however long', () => {
    expect(read('Hello. This is a recipe for soup. Simmer for 30 days? No, 30 minutes.')).toEqual({ cautions: [] });
    const t0 = Date.now();
    read('one hundred and twenty renew notice '.repeat(20_000));
    read('a'.repeat(300_000));
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});

describe('the day to start', () => {
  const terms = (over: Partial<Terms> = {}): Terms => ({
    kind: 'renews', endDate: '2027-04-10', ruleId: 'custom', notice: { count: 90, unit: 'days' }, renewMonths: 12, leadWeeks: 6, oneTimeUsed: false, oneTimeProhibited: false, ...over,
  });
  const item = (id: string, dueDate?: string, done = false): WorkItem => ({ id, key: `LAB-${id}`, summary: 'x', done, ...(dueDate ? { dueDate } : {}) });
  // Last day to cancel: 10 Jan 2027. Six weeks before that: 29 Nov 2026.

  it('counts back from the last day to cancel', () => {
    const a = assess(terms(), [], '2026-10-01');
    expect(a).toMatchObject({ askBy: '2027-01-10', startBy: '2026-11-29', status: 'no-work', headline: 'Start by Sunday 29 November 2026 to be ready in time.' });
    expect(assess(terms(), [], '2026-11-15').status).toBe('start-now');
    expect(assess(terms(), [], '2026-11-14').status).toBe('no-work');
  });
  it('says how late you would be once the day has passed', () => {
    const a = assess(terms(), [item('1')], '2026-12-18');
    expect(a.status).toBe('start-now');
    expect(a.headline).toBe('Start now. The day to begin was Sunday 29 November 2026.');
    expect(a.reasons.join(' ')).toContain('ready about 29 Jan 2027, 19 days too late');
  });
  it('gives way to real dates, finished work, a decision and the last call', () => {
    expect(assess(terms(), [item('1', '2027-01-05')], '2026-12-18')).toMatchObject({ status: 'on-track' });
    expect(assess(terms(), [item('1', '2027-01-05')], '2026-12-18').startBy).toBeUndefined();
    expect(assess(terms(), [item('1', undefined, true)], '2026-12-18').status).toBe('decide');
    expect(assess(terms({ keep: true }), [], '2026-12-18').status).toBe('kept');
    expect(assess(terms(), [], '2026-12-28').status).toBe('decide');
    expect(assess(terms(), [], '2027-01-11').status).toBe('too-late');
  });
  it('changes nothing when nobody gave a length', () => {
    const { leadWeeks: _, ...t } = terms();
    expect(assess(t, [], '2026-12-18')).toMatchObject({ status: 'no-work' });
  });
});
