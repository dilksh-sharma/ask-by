// How much notice each agreement needs. Most come from the contract the user has
// in hand. The few built-in ones carry the source they came from, so the UI can
// show why a date was chosen.
import { addMonths, daysBetween, plural } from './dates';
import type { Terms } from './types';

export type RouteId = 'one-time' | 'approval';

export interface Route {
  id: RouteId;
  label: string;
  /** Latest day to speak up = end date minus this many calendar days. */
  noticeDays: number;
  /** The notice period in the contract's own words, such as "3 months". */
  noticeText: string;
  /** Longest extension this route allows. */
  maxMonths?: number;
  /** Whether the letter tells the other side or asks them. */
  kind: 'notify' | 'request';
  source?: { cite: string; url: string };
}

export interface Rule {
  id: string;
  label: string;
  routes: Route[];
}

const CFR = 'https://www.ecfr.gov/current/title-2/subtitle-A/chapter-II/part-200/subpart-D/section-200.308';
const NSF = 'https://www.nsf.gov/policies/pappg/24-1/ch-6-nsf-awards';

export const RULES: Record<string, Rule> = {
  'us-federal': {
    id: 'us-federal',
    label: 'US federal grant',
    routes: [
      { id: 'one-time', label: 'one-time extension', noticeDays: 10, noticeText: '10 days', maxMonths: 12, kind: 'notify', source: { cite: '2 CFR 200.308(g)(2)', url: CFR } },
      { id: 'approval', label: 'extension with agency approval', noticeDays: 10, noticeText: '10 days', kind: 'request', source: { cite: '2 CFR 200.308(f)(10)', url: CFR } },
    ],
  },
  nsf: {
    id: 'nsf',
    label: 'US National Science Foundation grant',
    routes: [
      { id: 'one-time', label: 'grantee-approved extension', noticeDays: 10, noticeText: '10 days', maxMonths: 12, kind: 'notify', source: { cite: 'NSF PAPPG 24-1, VI.D.3.c(1)', url: NSF } },
      { id: 'approval', label: 'NSF-approved extension', noticeDays: 45, noticeText: '45 days', kind: 'request', source: { cite: 'NSF PAPPG 24-1, VI.D.3.c(2)', url: NSF } },
    ],
  },
};

export const CUSTOM_RULE = 'custom';

export function ruleFor(terms: Terms): Rule {
  if (terms.ruleId !== CUSTOM_RULE) {
    const rule = RULES[terms.ruleId];
    if (!rule) throw new Error(`Unknown rule: ${terms.ruleId}`);
    return rule;
  }
  const { count, unit } = terms.notice ?? { count: 0, unit: 'days' };
  const renews = terms.kind === 'renews';
  return {
    id: CUSTOM_RULE,
    label: 'Notice period from the contract',
    routes: [{
      id: 'approval',
      label: renews ? 'shorter renewal' : 'extension',
      noticeDays: unit === 'months' ? daysBetween(addMonths(terms.endDate, -count), terms.endDate) : count,
      noticeText: plural(count, unit.slice(0, -1)),
      kind: 'request',
      ...(terms.customMaxMonths ? { maxMonths: terms.customMaxMonths } : {}),
    }],
  };
}
