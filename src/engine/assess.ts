import { addDays, addMonths, daysBetween, formatLong, formatMoney, formatShort, lastWeekdayOnOrBefore, maxDate, plural, type ISODate } from './dates';
import { ruleFor, type Route } from './rules';
import { GOOD_ODDS, latenessText, madeItWith, roomFor, type Pace } from './pace';
import type { Assessment, ExtensionAnswers, Kind, Status, Terms, WorkItem } from './types';

/** Inside this window people are told to act or check, even when the work fits. */
export const LAST_CALL_DAYS = 14;

/** What the last day is for, in the words of each kind of agreement. */
export const lastDayTo = (kind: Kind) => (kind === 'renews' ? 'last day to cancel' : 'last day to ask');

/**
 * The route this agreement can use for an extension to `neededEnd`. A one-time
 * route is preferred; `note` says why it was ruled out, because losing it can
 * move the last day to ask weeks earlier.
 */
export function pickRoute(terms: Terms, neededEnd?: ISODate, answers?: ExtensionAnswers): { route: Route; note?: string } {
  const routes = ruleFor(terms).routes;
  const oneTime = routes.find((r) => r.id === 'one-time');
  const approval = routes.find((r) => r.id === 'approval')!;
  if (!oneTime) return { route: approval };

  let why: string | undefined;
  if (terms.oneTimeUsed) why = 'the one-time extension has already been used';
  else if (terms.oneTimeProhibited) why = 'the terms rule out the one-time extension';
  else if (neededEnd && oneTime.maxMonths && neededEnd > addMonths(terms.endDate, oneTime.maxMonths))
    why = `the work runs more than ${oneTime.maxMonths} months past the end date`;
  else if (answers?.needsFunds) why = 'more funding is needed';
  else if (answers?.changesScope) why = 'the agreed scope changes';

  if (!why) return { route: oneTime };
  const shift = approval.noticeDays - oneTime.noticeDays;
  const effect = shift > 0 ? `, so you must ask ${plural(shift, 'day')} sooner` : '';
  return { route: approval, note: `This needs the funder's approval because ${why}${effect}.` };
}

export const askByFor = (terms: Terms, route: Route): ISODate => addDays(terms.endDate, -route.noticeDays);

/** Last day to begin moving to something else, if the team has said how long that takes. */
export const startByFor = (terms: Terms, askBy: ISODate): ISODate | undefined =>
  terms.leadWeeks ? addDays(askBy, -7 * terms.leadWeeks) : undefined;

/** "12 months ($48,000)", or as much of that as is known. */
export function renewalText({ renewMonths, cost }: Terms): string {
  const length = renewMonths ? plural(renewMonths, 'month') : '';
  const price = cost ? formatMoney(cost) : '';
  return length && price ? `${length} (${price})` : length || price;
}

interface Work {
  open: WorkItem[]; undated: WorkItem[]; overdue: WorkItem[];
  finish?: ISODate; driver?: WorkItem;
  lateFor: (limit: ISODate) => WorkItem[];
  /** When it would finish if every open item ran this many days past its due date. */
  finishIfLateBy: (days: number) => ISODate | undefined;
}

/** When the linked work will be finished, going by its due dates. */
function readWork(items: WorkItem[], today: ISODate): Work {
  const byId = new Map(items.map((i) => [i.id, i]));
  const open = items.filter((i) => !i.done);
  // A child with no date of its own is covered by its parent's date.
  const dueOf = (i: WorkItem) => i.dueDate ?? (i.parentId ? byId.get(i.parentId)?.dueDate : undefined);

  // Open work cannot finish before today, whatever its due date says.
  let finish: ISODate | undefined;
  let driver: WorkItem | undefined;
  for (const i of open) {
    const due = dueOf(i);
    if (!due) continue;
    const end = maxDate(due, today);
    // On a tie prefer the item carrying its own date, so the driver is the thing to change.
    if (!finish || end > finish || (end === finish && !driver?.dueDate && i.dueDate)) {
      finish = end;
      driver = i;
    }
  }
  return {
    open,
    undated: open.filter((i) => !dueOf(i)),
    overdue: open.filter((i) => i.dueDate !== undefined && i.dueDate < today),
    ...(finish ? { finish, driver: driver! } : {}),
    lateFor: (limit) => open.filter((i) => {
      const due = dueOf(i);
      return due !== undefined && maxDate(due, today) > limit;
    }),
    finishIfLateBy: (days) => open.map(dueOf).filter((d): d is ISODate => !!d).map((d) => maxDate(addDays(d, days), today)).sort().at(-1),
  };
}

export function assess(terms: Terms, items: WorkItem[], today: ISODate, hiddenCount = 0, pace?: Pace): Assessment {
  const { kind, endDate, request } = terms;
  const renews = kind === 'renews';
  const work = readWork(items, today);
  const { open, undated, overdue, finish, driver } = work;

  const { route, note: routeNote } = pickRoute(terms, finish && finish > endDate ? finish : undefined);
  const askBy = askByFor(terms, route);
  const daysToAskBy = daysBetween(today, askBy);

  // Before notice is given, work has to beat the last day to cancel: that is when the team
  // must know its answer. Once it is given, work has to beat the day the service stops.
  const limit = renews && request?.kind !== 'cancel' ? askBy : endDate;
  const daysOver = finish ? daysBetween(limit, finish) : undefined;
  const overruns = daysOver !== undefined && daysOver > 0;
  const late = work.lateFor(limit);

  // Plans are hopeful. If finished work here usually ran late, expect the same of this.
  const delay = Math.max(0, pace?.typicalDays ?? 0);
  const likelyFinish = delay ? work.finishIfLateBy(delay) : undefined;
  const likelyOver = likelyFinish ? daysBetween(limit, likelyFinish) : 0;
  const slips = !overruns && likelyOver > 0;
  const lastGoodDay = maxDate(lastWeekdayOnOrBefore(limit), today);
  // Leave enough room for good odds. Without the days for that, at least cover the usual delay.
  const roomy = (pace ? [roomFor(pace), delay] : [0]).map((days) => lastWeekdayOnOrBefore(addDays(limit, -days))).find((d) => d >= today);
  const aimFor = roomy ?? (lastGoodDay <= limit ? lastGoodDay : limit);
  const covered = request?.kind === 'extend' && (!finish || request.newEndDate >= finish);

  // Once open work has dates, those dates say whether it fits. Until then the team's own guess has to do.
  const planned = !!finish || (items.length > 0 && !open.length);
  const startBy = renews && !planned && !request && !terms.keep && today <= askBy ? startByFor(terms, askBy) : undefined;

  const x: Facts = { terms, today, ...(startBy ? { startBy } : {}), askBy, daysToAskBy, open, items, hiddenCount, undated, overruns, slips, covered, limit };
  const status = renews ? renewalStatus(x) : endingStatus(x);

  const reasons: string[] = [];
  const past = today > endDate;
  const goal = !renews ? `the agreement ${past ? 'ended' : 'ends'}` : limit === askBy ? 'the last day to cancel' : past ? 'it stopped' : 'it stops';
  if (overruns && driver && !['kept', 'closed'].includes(status)) {
    const stillOpen = driver.dueDate === undefined || driver.dueDate < today;
    reasons.push(stillOpen
      ? `${driver.key} is still open ${plural(daysOver, 'day')} after ${goal}.`
      : `${driver.key} is due ${formatShort(finish!)}, ${plural(daysOver, 'day')} after ${goal}.`);
    if (late.length > 1) reasons.push(`${plural(late.length, 'work item')} finish after ${goal}.`);
  }
  if (finish && likelyFinish && pace && !['kept', 'closed', 'ended'].includes(status)) {
    const usual = `Past work in this project usually finished ${plural(delay, 'day')} late (${latenessText(pace)})`;
    if (slips) {
      const spare = daysBetween(finish, limit);
      const made = madeItWith(pace, spare);
      reasons.push(`The plan finishes on ${formatShort(finish)}, ${spare ? `${plural(spare, 'day')} before ${goal}` : `on the day ${goal === 'the last day to cancel' ? 'you must decide' : goal}`}. ${made ? `Only ${made}` : 'None'} of the last ${pace.count} finished items would have made it with that much room.`);
      reasons.push(`${usual}. That would make it ${formatShort(likelyFinish)}, ${plural(likelyOver, 'day')} too late.`);
    } else reasons.push(overruns ? `${usual}, so it could be ${formatShort(likelyFinish)}.` : `${usual}. Even then, this would finish in time.`);
  }
  // Dates can fit and still be a gamble, so say how often this much room was enough.
  const odds = pace && finish && !overruns ? { made: madeItWith(pace, daysBetween(finish, limit)), of: pace.count } : undefined;
  if (odds && !slips && odds.made < odds.of * GOOD_ODDS && !['kept', 'closed', 'ended'].includes(status))
    reasons.push(`Only ${odds.made} of the last ${odds.of} finished items would have made it with this much room.`);
  if (renews) reasons.push(...renewalReasons(status, x));
  if (request?.kind === 'extend' && !covered)
    reasons.push(`The date you asked for, ${formatShort(request.newEndDate)}, no longer covers the work.`);
  if (routeNote) reasons.push(routeNote);
  if (!renews && !overruns && open.length && !request && daysToAskBy >= 0 && daysToAskBy <= LAST_CALL_DAYS)
    reasons.push(`${daysToAskBy === 0 ? 'Today is the last day to ask' : `Only ${plural(daysToAskBy, 'day')} left to ask`}. Check these dates with the team.`);
  if (overdue.length) reasons.push(`${plural(overdue.length, 'work item')} ${overdue.length === 1 ? 'is' : 'are'} past the due date and still open.`);
  if (undated.length) reasons.push(`${plural(undated.length, 'work item')} ${undated.length === 1 ? 'has' : 'have'} no due date, so the finish could be later.`);
  if (hiddenCount) reasons.push(`${plural(hiddenCount, 'linked work item')} can't be seen by you, or left this project, and ${hiddenCount === 1 ? "isn't" : "aren't"} counted.`);

  return {
    status, kind, today, endDate, askBy, askByWeekday: lastWeekdayOnOrBefore(askBy), daysToAskBy, route, limit,
    ...(routeNote ? { routeNote } : {}),
    ...(startBy ? { startBy } : {}),
    ...(finish ? { projectedFinish: finish, daysOver: daysOver!, driver: driver! } : {}),
    ...(likelyFinish ? { likelyFinish } : {}),
    ...(pace ? { pace } : {}),
    ...(odds ? { odds } : {}),
    aimFor, toMove: work.lateFor(aimFor),
    late, undated, overdue, openCount: open.length, doneCount: items.length - open.length, hiddenCount,
    headline: renews ? renewalHeadline(status, x) : endingHeadline(status, x),
    reasons,
  };
}

interface Facts {
  terms: Terms; today: ISODate; startBy?: ISODate; askBy: ISODate; daysToAskBy: number; limit: ISODate;
  items: WorkItem[]; open: WorkItem[]; undated: WorkItem[]; hiddenCount: number;
  /** Dated work finishes after `limit`. */
  overruns: boolean;
  /** Planned in time, but going by past work it won't be. */
  slips: boolean;
  /** The other side was asked for a date that still covers the work. */
  covered: boolean;
}

// ---- It ends unless someone asks for more time ----

function endingStatus({ terms, today, askBy, items, open, undated, hiddenCount, overruns, slips, covered }: Facts): Status {
  if (!items.length && !hiddenCount) return 'no-work';
  if (!open.length && !hiddenCount) return 'done';
  if (covered) return 'requested';
  if (today > terms.endDate) return 'ended';
  if (overruns) return today <= askBy ? 'ask-now' : 'too-late';
  if (slips && today <= askBy) return 'at-risk';
  return undated.length || hiddenCount ? 'unclear' : 'on-track';
}

function endingHeadline(status: Status, { terms, askBy, daysToAskBy }: Facts): string {
  switch (status) {
    case 'no-work': return 'No Jira work is linked to this agreement yet.';
    case 'done': return 'All linked work is finished.';
    case 'on-track': return `Work finishes in time. If that changes, ask for more time by ${formatLong(askBy)}.`;
    case 'at-risk': return `Your plan says you'll make it, but your past work says you won't. The last day to ask for more time is ${formatLong(askBy)}.`;
    case 'unclear': return `The dated work fits, but some work can't be checked. Last day to ask for more time is ${formatLong(askBy)}.`;
    case 'ask-now': return daysToAskBy === 0 ? 'Today is the last day to ask for more time.' : `Ask for more time by ${formatLong(askBy)}.`;
    case 'too-late': return `The last day to ask was ${formatLong(askBy)}. Contact the other side now.`;
    case 'requested': return `More time asked for, until ${terms.request?.kind === 'extend' ? formatLong(terms.request.newEndDate) : 'a later date'}. Waiting for an answer.`;
    default: return `It ended on ${formatLong(terms.endDate)} with work still open.`;
  }
}

// ---- It renews unless someone gives notice ----

function renewalStatus({ terms, today, startBy, askBy, daysToAskBy, items, open, undated, hiddenCount, overruns, slips, covered }: Facts): Status {
  if (terms.request?.kind === 'cancel') {
    if (overruns || (today > terms.endDate && open.length)) return 'gap';
    return today > terms.endDate ? 'closed' : 'requested';
  }
  if (today > terms.endDate) return 'ended';
  if (terms.keep) return 'kept';
  if (today > askBy) return 'too-late';
  // A request nobody has answered does not stop the renewal, so it only counts while there is time left.
  if (covered && daysToAskBy > LAST_CALL_DAYS) return 'requested';
  if (overruns && !covered) return 'ask-now';
  if (daysToAskBy <= LAST_CALL_DAYS || (items.length && !open.length && !hiddenCount)) return 'decide';
  if (slips) return 'at-risk';
  if (startBy && daysBetween(today, startBy) <= LAST_CALL_DAYS) return 'start-now';
  if (!items.length && !hiddenCount) return 'no-work';
  return undated.length || hiddenCount ? 'unclear' : 'on-track';
}

function renewalHeadline(status: Status, { terms, today, startBy, askBy, daysToAskBy }: Facts): string {
  const last = formatLong(askBy);
  const end = formatLong(terms.endDate);
  switch (status) {
    case 'start-now': return startBy! < today ? `Start now. The day to begin was ${formatLong(startBy!)}.` : startBy === today ? 'Start today to be ready in time.' : `Start by ${formatLong(startBy!)} to be ready in time.`;
    case 'no-work': return startBy ? `Start by ${formatLong(startBy)} to be ready in time.` : `It renews by itself unless you cancel by ${last}.`;
    case 'on-track': return `Work finishes in time. Keep it or cancel by ${last}.`;
    case 'at-risk': return `Your plan says you'll make it, but your past work says you won't. The last day to cancel is ${last}.`;
    case 'unclear': return `Some work can't be checked. The last day to cancel is ${last}.`;
    case 'decide': return daysToAskBy === 0 ? 'Today is the last day to cancel.' : `Decide now. The last day to cancel is ${last}.`;
    case 'ask-now': return daysToAskBy === 0 ? "Today is the last day to cancel, and the work isn't finished." : `The work won't be finished by ${last}, the last day to cancel.`;
    case 'too-late': return `The last day to cancel was ${last}. Contact the supplier now.`;
    case 'requested': return terms.request?.kind === 'extend' ? `Shorter renewal asked for, until ${formatLong(terms.request.newEndDate)}.` : `Notice sent. It stops on ${end}.`;
    case 'gap': return `It stops on ${end}, before the work is finished.`;
    case 'kept': return `You chose to keep it. It renews on ${end}.`;
    case 'closed': return `It stopped on ${end}.`;
    default: return `It reached its renewal date on ${end}.`;
  }
}

function renewalReasons(status: Status, { terms, today, startBy, askBy, items }: Facts): string[] {
  const { request } = terms;
  const out: string[] = [];
  const price = renewalText(terms);
  if (startBy) {
    const ready = addDays(today, 7 * terms.leadWeeks!);
    out.push(`Switching takes about ${plural(terms.leadWeeks!, 'week')}, and the last day to cancel is ${formatShort(askBy)}.`);
    if (ready > askBy) out.push(`Starting today, you would be ready about ${formatShort(ready)}, ${plural(daysBetween(askBy, ready), 'day')} too late. A shorter renewal could cover the difference.`);
  }
  if (['start-now', 'no-work', 'on-track', 'at-risk', 'unclear', 'decide', 'ask-now', 'too-late'].includes(status))
    out.push(status === 'too-late'
      ? `It is set to renew on ${formatShort(terms.endDate)}${price ? ` for another ${price}` : ''}. The supplier may still agree to change it.`
      : `If nobody gives notice, it renews on ${formatShort(terms.endDate)}${price ? ` for another ${price}` : ''}.`);
  if (status === 'no-work' || (status === 'start-now' && !items.length)) out.push('Link a work item so the team is warned in Jira.');
  if (request?.kind === 'extend' && ['requested', 'decide', 'ask-now', 'too-late'].includes(status))
    out.push(`You asked for a shorter renewal on ${formatShort(request.sentOn)}. Without a yes, it still renews unless you cancel by ${formatShort(askBy)}.`);
  if (request?.kind === 'cancel')
    out.push(request.confirmedOn ? `The supplier confirmed it on ${formatShort(request.confirmedOn)}.` : `Notice was sent on ${formatShort(request.sentOn)}, but the supplier hasn't confirmed it. Get that in writing.`);
  if (status === 'gap') out.push('Ask the supplier for a few more weeks, or bring the work forward.');
  if (status === 'ended') out.push('If it renewed, start the next term so the new last day is tracked.');
  return out;
}

/** The same assessment with one issue finishing on a different day. Nothing is saved. */
export function whatIf(terms: Terms, items: WorkItem[], today: ISODate, issueId: string, dueDate: ISODate, hiddenCount = 0, pace?: Pace): Assessment {
  return assess(terms, items.map((i) => (i.id === issueId ? { ...i, dueDate } : i)), today, hiddenCount, pace);
}

/** The renewal date after this one. Skips terms that have already gone by. */
export function nextTermEnd(terms: Terms, today: ISODate): ISODate {
  const months = terms.renewMonths || 12;
  let n = 1;
  while (addMonths(terms.endDate, n * months) <= today) n++;
  return addMonths(terms.endDate, n * months);
}
