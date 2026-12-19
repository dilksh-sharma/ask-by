import { addMonths, endOfMonth, formatLong, formatShort, minDate, plural, type ISODate } from './dates';
import { askByFor, pickRoute } from './assess';
import type { Assessment, ExtensionAnswers, Terms } from './types';
import { CUSTOM_RULE, type Route } from './rules';

export interface DraftInput {
  /** `cancel`: do not renew. `extend`: more time, or a shorter renewal. */
  kind: 'cancel' | 'extend';
  name: string;
  reference: string;
  party: string;
  /** Where the contract says notice must go. */
  noticeTo: string;
  reason: string;
  newEndDate: ISODate;
  answers: ExtensionAnswers;
}

export interface Draft {
  route: Route;
  askBy: ISODate;
  subject: string;
  body: string;
}

/** A sensible first proposal: the end of the month the work will likely finish in, within the route's cap. */
export function suggestedEnd(terms: Terms, a: Assessment): ISODate {
  // Going by past work when it ran late: asking for too little means asking twice.
  const finish = a.likelyFinish ?? a.projectedFinish;
  const needed = finish && finish > terms.endDate ? finish : addMonths(terms.endDate, 1);
  const { route } = pickRoute(terms, needed);
  const proposal = endOfMonth(needed);
  return route.maxMonths ? minDate(proposal, addMonths(terms.endDate, route.maxMonths)) : proposal;
}

/** Problems that make a letter wrong to send. Empty means the draft can be written. */
export function draftProblems(terms: Terms, a: Assessment, input: DraftInput): string[] {
  if (input.kind === 'cancel') return terms.kind === 'renews' ? [] : ['This agreement ends by itself, so there is nothing to cancel.'];
  const out: string[] = [];
  const { route } = pickRoute(terms, input.newEndDate, input.answers);
  if (!input.reason.trim()) out.push('Say why more time is needed. The other side will expect a reason.');
  if (input.newEndDate <= terms.endDate) out.push('The new end date must be after the current one.');
  else if (a.projectedFinish && input.newEndDate < a.projectedFinish)
    out.push(`The work runs to ${formatShort(a.projectedFinish)}, so this end date is too early.`);
  if (input.answers.onlyToSpend) out.push("An extension can't be used only to spend leftover funds.");
  if (route.maxMonths && input.newEndDate > addMonths(terms.endDate, route.maxMonths))
    out.push(`This route allows at most ${route.maxMonths} months, up to ${formatShort(addMonths(terms.endDate, route.maxMonths))}.`);
  return out;
}

/**
 * The letter. Built only from stored dates, Jira issues and the user's own
 * words, so every line can be traced. No model writes any of it.
 */
export function writeDraft(terms: Terms, a: Assessment, input: DraftInput): Draft {
  const ref = input.reference ? ` (${input.reference})` : '';
  const named = `"${input.name}"${ref}`;
  const to = [`To: ${input.party || '[Who the agreement is with]'}`, ...(input.noticeTo ? [`Send to: ${input.noticeTo}`] : [])];
  const sign = ['', '[Name and role]'];
  const reason = input.reason.trim();

  if (terms.kind === 'renews') {
    const { route } = pickRoute(terms);
    const askBy = askByFor(terms, route);
    const end = formatLong(terms.endDate);
    if (input.kind === 'cancel')
      return {
        route, askBy, subject: `Notice of non-renewal: ${input.name}${ref}`,
        body: [
          ...to, '',
          `This is our notice that we will not renew ${named}.`, '',
          `It is due to renew on ${end}. Please end it on that date and do not charge us for another term.`,
          ...(reason ? ['', reason] : []), '',
          'Please confirm in writing:',
          '- that you received this notice, and on what date',
          `- that the agreement ends on ${end}`,
          '- how we can get a copy of any data you hold for us before then',
          ...sign,
        ].join('\n'),
      };
    const term = terms.renewMonths ? `another ${plural(terms.renewMonths, 'month')}` : 'another full term';
    return {
      route, askBy, subject: `Request for a shorter renewal: ${input.name}${ref}`,
      body: [
        ...to, '',
        `${named} is due to renew on ${end} for ${term}. We are asking for a shorter renewal instead.`, '',
        `Requested end date: ${formatLong(input.newEndDate)}`, '',
        'Why:', reason, '',
        `Please keep the current price and terms until then.${askBy >= a.today ? ` We need your answer before ${formatLong(askBy)}, our last day to give notice.` : ''}`,
        ...sign,
      ].join('\n'),
    };
  }

  const { route } = pickRoute(terms, input.newEndDate, input.answers);
  const work = a.late.length
    ? a.late.map((i) => `- ${i.summary} (${i.key}), ${i.dueDate && i.dueDate >= a.today ? `now due ${formatShort(i.dueDate)}` : 'still open'}`)
    : ['- [List the work that is still to be finished]'];
  const article = /^(extension|NSF)/.test(route.label) ? 'an' : 'a';
  const funded = terms.ruleId !== CUSTOM_RULE;

  return {
    route,
    askBy: askByFor(terms, route),
    subject: `${route.kind === 'notify' ? 'Notice of' : 'Request for'} ${route.label}: ${input.name}${ref}`,
    body: [
      ...to, '',
      `We are writing to ${route.kind === 'notify' ? 'notify you of' : 'request'} ${article} ${route.label} for ${named}.`, '',
      `Current end date: ${formatLong(terms.endDate)}`,
      `Revised end date: ${formatLong(input.newEndDate)}`, '',
      'Why more time is needed:', reason, '',
      'Work that finishes after the current end date:', ...work, '',
      input.answers.needsFunds ? `This needs additional ${funded ? 'funds' : 'budget'}: [state the amount and why].` : `No additional ${funded ? 'funds are' : 'budget is'} requested.`,
      input.answers.changesScope ? 'The agreed scope changes as follows: [describe the change].' : 'The agreed scope is unchanged.',
      ...(route.source ? ['', `Submitted under ${route.source.cite}.`] : []),
      ...sign,
    ].join('\n'),
  };
}
