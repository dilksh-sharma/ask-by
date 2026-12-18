// Reads the renewal terms out of pasted contract text. Fixed patterns only, no AI:
// every value comes with the sentence it was read from, and anything that could be
// read two ways is left blank with a caution instead of guessed.
import { addDays, addMonths, formatShort, isISODate, type ISODate } from './dates';
import { nextTermEnd } from './assess';
import type { Kind, Money, Notice } from './types';

/** A value and the words in the contract that say so. */
export interface Found<T> { value: T; quote: string; note?: string }
export interface Caution { text: string; quote?: string }

export interface Reading {
  kind?: Found<Kind>;
  endDate?: Found<ISODate>;
  notice?: Found<Notice>;
  renewMonths?: Found<number>;
  cost?: Found<Money>;
  noticeTo?: Found<string>;
  cautions: Caution[];
}

export const MAX_CONTRACT = 200_000;

// ---- Sentences ----

const ABBREVIATION = /\b(?:Inc|Ltd|Co|Corp|No|Nos|Mr|Mrs|Ms|Dr|St|vs|Sec|Art|Cl|approx|e\.g|i\.e|U\.S|U\.K)\.$/i;

/** Splits into sentences. Undoes the line breaks PDFs put mid-sentence, but keeps "Label: value" lines apart. */
export function sentences(text: string): string[] {
  const blocks: string[] = [];
  for (const para of text.replace(/\r\n?/g, '\n').replace(/[\u00a0\t]+/g, ' ').replace(/[\u2018\u2019]/g, "'").split(/\n\s*\n/)) {
    let current = '';
    for (const line of para.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const starts = /^(?:\(?\d+(?:\.\d+)*[.)]?\s+[A-Z]|\([a-z]+\)\s|[•*-]\s|[A-Z][^.:]{1,40}:(?:\s|$))/.test(line);
      if (starts && current) { blocks.push(current); current = ''; }
      current = current ? `${current} ${line}` : line;
    }
    if (current) blocks.push(current);
  }
  const out: string[] = [];
  for (const block of blocks) {
    let current = '';
    for (const part of block.replace(/\s+/g, ' ').split(/(?<=[.!?]["”)]?)\s+(?=["“(]?[A-Z0-9])/)) {
      current = current ? `${current} ${part}` : part;
      // A bare clause number ("12.") or an abbreviation doesn't end a sentence.
      if (ABBREVIATION.test(current) || /^\(?\d+(?:\.\d+)*[.)]?$/.test(current)) continue;
      out.push(current);
      current = '';
    }
    if (current) out.push(current);
  }
  return out;
}

// ---- Lengths of time ----

const ONES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const UNDER_100 = `(?:(?:${TENS.join('|')})(?:[- ](?:${ONES.slice(0, 9).join('|')}))?|${[...ONES].reverse().join('|')})`;
const WORDS = `(?:(?:one|two|three) hundred(?:(?: and)? ${UNDER_100})?|${UNDER_100})`;

function wordsToNumber(s: string): number {
  let n = 0;
  for (const w of s.toLowerCase().split(/[\s-]+/)) {
    if (w === 'hundred') n *= 100;
    else if (ONES.includes(w)) n += ONES.indexOf(w) + 1;
    else if (TENS.includes(w)) n += (TENS.indexOf(w) + 2) * 10;
  }
  return n;
}

interface Span { count: number; unit: 'day' | 'week' | 'month' | 'year'; working: boolean; clash: boolean; start: number; end: number; text: string }

const SPAN = new RegExp(`\\b(?:(${WORDS})\\b(?:\\s*\\(\\s*(\\d{1,3})\\s*\\))?|(\\d{1,3})(?:\\s*\\(\\s*(${WORDS})\\s*\\))?)[\\s-]*(?:(calendar|consecutive|business|working)[\\s-]+)?(day|week|month|year)s?\\b`, 'gi');

function spans(s: string): Span[] {
  return [...s.matchAll(SPAN)].map((m) => {
    const word = m[1] ?? m[4];
    const digit = m[2] ?? m[3];
    return {
      count: digit ? Number(digit) : wordsToNumber(word!),
      unit: m[6]!.toLowerCase() as Span['unit'],
      working: /business|working/i.test(m[5] ?? ''),
      clash: !!word && !!digit && wordsToNumber(word) !== Number(digit),
      start: m.index, end: m.index + m[0].length, text: m[0],
    };
  });
}

const toMonths = (s: Span) => (s.unit === 'year' ? s.count * 12 : s.unit === 'month' ? s.count : undefined);
const toNotice = (s: Span): Notice =>
  s.unit === 'day' ? { count: s.count, unit: 'days' } : s.unit === 'week' ? { count: s.count * 7, unit: 'days' } : { count: toMonths(s)!, unit: 'months' };
const roughDays = (n: Notice) => (n.unit === 'days' ? n.count : n.count * 30.4);

// ---- Dates ----

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DATE = new RegExp(
  `\\b(\\d{4})-(\\d{2})-(\\d{2})\\b|\\b(\\d{1,2})(?:st|nd|rd|th)?(?: day)?(?: of)?[ -]${MONTH},?[ -](\\d{4})\\b|\\b${MONTH} (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})\\b|\\b(\\d{1,2})[/.](\\d{1,2})[/.](\\d{4})\\b`, 'gi');

interface DateHit { date?: ISODate; text: string; start: number }

function dates(s: string): DateHit[] {
  const iso = (y: string, m: number, d: string | number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const month = (name: string) => MONTHS.findIndex((m) => m.startsWith(name.toLowerCase().slice(0, 3))) + 1;
  return [...s.matchAll(DATE)].flatMap((m): DateHit[] => {
    const at = { text: m[0], start: m.index };
    let date: string;
    if (m[1]) date = iso(m[1], Number(m[2]), m[3]!);
    else if (m[4]) date = iso(m[6]!, month(m[5]!), m[4]);
    else if (m[7]) date = iso(m[9]!, month(m[7]), m[8]!);
    else {
      const [a, b] = [Number(m[10]), Number(m[11])];
      if (a <= 12 && b <= 12 && a !== b) return [at]; // 03/04/2027 is two different days
      date = a > 12 ? iso(m[12]!, b, a) : iso(m[12]!, a, b);
    }
    return isISODate(date) ? [{ ...at, date }] : [];
  });
}

const END_WORD = /\b(?:renew(?:s|al)?(?: date)?|expir\w+|end(?:s|ing)?(?: date)?|terminat(?:es?|ion date)|until|through)\b/gi;
const START_WORD = /\b(?:commenc\w+|effective|start(?:s|ing)?|begin(?:s|ning)?|from|dated?(?! of))\b/gi;
const lastIndex = (re: RegExp, s: string) => [...s.matchAll(re)].at(-1)?.index ?? -1;

/** Whether the words just before a date make it the end of a term or the start of one. */
function roleOf(s: string, d: DateHit): 'end' | 'start' | undefined {
  // "Renewal date: ..." contains the bare word "date", so start words are only looked for after the end word.
  const before = s.slice(Math.max(0, d.start - 80), d.start);
  const end = lastIndex(END_WORD, before);
  const start = lastIndex(START_WORD, before);
  if (end < 0 && start < 0) return undefined;
  if (end >= 0 && start > end && /^dated?$/i.test(before.slice(start).match(/^\w+/)![0]) && start - end < 12) return 'end';
  return end > start ? 'end' : 'start';
}

// ---- What each sentence is about ----

const RENEW_WORD = /\b(?:renew\w*|extend\w*|successive|rolls? over|evergreen)\b/i;
const RENEWS = /\b(?:automatic(?:ally)?|auto)[ -](?:be )?(?:renew|extend|roll)\w*|\b(?:renew|extend)(?:s|ed)? automatically\b|\b(?:shall|will) (?:then |thereafter )?(?:be )?(?:renew|extend)(?:ed)?\b|\brenews? (?:for|each|every|on)\b|\bsuccessive\b.{0,40}\b(?:terms?|periods?)\b|\bautomatic renewal\b|\brenewal(?: is|:) automatic\b|\bdeemed (?:to be )?renewed\b/i;
const NOT_RENEWS = /\b(?:shall|will|does|do|may|is|are) not (?:be )?(?:automatically )?(?:renew|extend)(?:ed)?\b|\bno automatic renewal\b|\bnot renew automatically\b/i;
/** Notice that has nothing to do with renewing: breaches, invoices, price changes, access, insurance. */
const OTHER_NOTICE = /\b(?:breach|cure[sd]?|remed(?:y|ied)|invoices?|payable|overdue|insolven\w+|increase\w*|price change|maintenance|audit|inspect\w*|confidential\w*|insurance|delivery of goods|support request)\b/i;
const NOTICE_BEFORE = /(?:at least|not less than|no less than|no later than|not later than|no fewer than|not fewer than|minimum(?: of)?|notice(?: period)?(?: of| is|:)?|giv(?:e|es|ing)|provid(?:e|es|ing)|within)\s*(?:a |the )?(?:minimum (?:of )?)?$/i;
const NOTICE_AFTER = /^'?s?'?\s*(?:or more\s*)?(?:,?\s*(?:prior|before|advance|in advance|written|notice|of notice))\b/i;
const END_OF_TERM = /\b(?:(?:end|expir\w+|anniversary|conclusion|completion) of|then[- ]current|renewal date|expiry date|expiration date|end date|non-?renewal|not (?:to )?renew|renew\w*|extension|current term|initial term|minimum term)\b/i;

const clip = (s: string, max = 600) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

export function readContract(text: string, today: ISODate): Reading {
  const all = sentences(text.slice(0, MAX_CONTRACT));
  const cautions: Caution[] = [];
  const caution = (t: string, quote?: string) => {
    if (!cautions.some((c) => c.text === t && c.quote === quote)) cautions.push({ text: t, ...(quote ? { quote: clip(quote) } : {}) });
  };
  if (text.length > MAX_CONTRACT) caution('This text is very long, so only the first part was read.');
  const out: Reading = { cautions };

  // Does it renew by itself?
  const stops = all.find((s) => NOT_RENEWS.test(s));
  const renews = all.find((s) => RENEWS.test(s) && !NOT_RENEWS.test(s));
  if (renews && stops) caution('One sentence says it renews and another says it does not. Check which applies.', stops);
  else if (renews) out.kind = { value: 'renews', quote: clip(renews) };
  else if (stops) out.kind = { value: 'ends', quote: clip(stops) };

  // How long is each renewal, and the first term?
  let firstTerm: { months: number; quote: string } | undefined;
  for (const s of all) {
    for (const x of spans(s)) {
      const months = toMonths(x);
      if (months === undefined || x.clash) continue;
      const before = s.slice(Math.max(0, x.start - 90), x.start);
      const after = s.slice(x.end, x.end + 30);
      if (NOTICE_AFTER.test(after)) continue;
      // Only the words since "renews for" count: "unless" or "notice" after it means a notice period.
      const tail = before.split(/(?<!non-?)\b(?:renew|extend|successive|additional|further)\w*\b/i);
      const about = tail.at(-1)!;
      if (/\b(?:notice|unless)\b/i.test(about) || (tail.length > 1 && /(?:at least|less than|later than|fewer than)\s*$/i.test(about))) continue;
      if (tail.length > 1) out.renewMonths ??= { value: months, quote: clip(s) };
      else if (/\b(?:initial|minimum|first|fixed) (?:term|period)|\bterm (?:of|is)|period of|continues? (?:in force )?for|\bterm:/i.test(before)
        || /^\s*(?:initial|minimum|fixed)?\s*(?:subscription )?(?:term|period)\b/i.test(after)) firstTerm ??= { months, quote: s };
    }
    if (!out.renewMonths && RENEW_WORD.test(s)) {
      const yearly = /\b(?:renew\w*|extend\w*) (?:automatically )?(?:annually|yearly|each year|every year)\b|\byear[- ]to[- ]year\b|\bannual (?:renewal|terms?|periods?)\b/i.test(s);
      const monthly = /\bmonth[- ]to[- ]month\b|\b(?:renew\w*|extend\w*) (?:automatically )?(?:monthly|each month|every month)\b/i.test(s);
      if (yearly !== monthly) out.renewMonths = { value: yearly ? 12 : 1, quote: clip(s) };
    }
  }

  // How much notice?
  const notices: { value: Notice; quote: string }[] = [];
  for (const s of all) {
    if (!/\b(?:notice|notif\w+|cancel\w*|terminat\w+|non-?renewal|opt[- ]out)\b/i.test(s)) continue;
    if (!END_OF_TERM.test(s)) continue;
    for (const x of spans(s)) {
      const near = s.slice(Math.max(0, x.start - 60), x.start);
      const after = s.slice(x.end, x.end + 40);
      if (!NOTICE_BEFORE.test(near) && !NOTICE_AFTER.test(after)) continue;
      // Judge the clause around the number, so "renews unless 90 days' notice; fees may increase" still counts.
      const clause = s.slice(s.lastIndexOf(';', x.start) + 1, (s.indexOf(';', x.end) + 1 || s.length + 1) - 1);
      if (OTHER_NOTICE.test(clause)) continue;
      if (x.working) { caution(`It asks for ${x.text}, not calendar days. Count them on a calendar and enter the result.`, s); continue; }
      if (x.clash) { caution(`The words and the number in "${x.text}" don't match. Ask the other side which is right.`, s); continue; }
      notices.push({ value: toNotice(x), quote: clip(s) });
    }
  }
  notices.sort((a, b) => roughDays(b.value) - roughDays(a.value));
  const longest = notices[0];
  if (longest) {
    const others = notices.filter((n) => roughDays(n.value) !== roughDays(longest.value));
    out.notice = { ...longest, ...(others.length ? { note: 'The text gives more than one notice period. This is the longest, which gives the earliest last day.' } : {}) };
    if (others[0]) caution(`Another notice period appears: ${others[0].value.count} ${others[0].value.unit}. Check which one applies to you.`, others[0].quote);
  }

  // When does the term end?
  let begins: { date: ISODate; quote: string } | undefined;
  const ends: { date: ISODate; quote: string }[] = [];
  for (const s of all) {
    for (const d of dates(s)) {
      const role = roleOf(s, d);
      if (!role) continue;
      if (!d.date) caution(`"${d.text}" could be two different days, depending on the country. Enter the date yourself.`, s);
      else if (role === 'end') ends.push({ date: d.date, quote: s });
      else begins ??= { date: d.date, quote: s };
    }
  }
  const distinct = [...new Set(ends.map((e) => e.date))];
  let end: Found<ISODate> | undefined;
  if (distinct.length === 1) end = { value: distinct[0]!, quote: clip(ends[0]!.quote) };
  else if (distinct.length > 1) caution(`The text gives more than one end date: ${distinct.map(formatShort).join(', ')}. Enter the one that applies.`, ends[0]!.quote);
  else if (begins && firstTerm) {
    end = {
      value: addDays(addMonths(begins.date, firstTerm.months), -1),
      quote: clip(begins.quote === firstTerm.quote ? begins.quote : `${begins.quote} … ${firstTerm.quote}`),
      note: `Worked out: ${firstTerm.months} months from ${formatShort(begins.date)}.`,
    };
  }
  if (end && end.value < today && out.kind?.value === 'renews' && out.renewMonths) {
    const was = end.value;
    end = { ...end, value: nextTermEnd({ kind: 'renews', endDate: was, ruleId: 'custom', renewMonths: out.renewMonths.value, oneTimeUsed: false, oneTimeProhibited: false }, today),
      note: `${end.note ? `${end.note} ` : ''}That term ended ${formatShort(was)}. If it has kept renewing, this is the next date.` };
  }
  if (end) out.endDate = end;

  const cost = readCost(all, out.renewMonths?.value ?? 12);
  if (cost) out.cost = cost;

  // Where must notice go?
  const to = all.find((s) => /\bnotices?\b/i.test(s) && /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.test(s));
  if (to) out.noticeTo = { value: to.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)![0], quote: clip(to) };

  const receipt = all.find((s) => /\bnotices?\b/i.test(s) && /\b(?:deemed (?:to (?:have been|be) )?(?:received|given|delivered|served)|effective (?:up)?on receipt)\b/i.test(s));
  if (receipt) caution('Notice may only count from the day it arrives. Send it early enough.', receipt);
  return out;
}

// ---- Cost ----

const CODE = 'USD|EUR|GBP|INR|AUD|CAD|JPY|CHF|SGD';
const SIGNS: Record<string, string> = { $: 'USD', 'US$': 'USD', '£': 'GBP', '€': 'EUR', '₹': 'INR', 'A$': 'AUD', 'C$': 'CAD', 'S$': 'SGD', '¥': 'JPY' };
const MONEY = new RegExp(`(?:\\b(${CODE})\\s?|(US\\$|A\\$|C\\$|S\\$|[$£€₹¥])\\s?)(\\d(?:[\\d.,]*\\d)?)|\\b(\\d(?:[\\d.,]*\\d)?)\\s?(${CODE})\\b`, 'g');
/** "24,000.50", "24.000,50" and "4,50,000". One or two digits after the last mark are cents; any other mark groups thousands. */
function toAmount(s: string): number {
  const [, whole, cents] = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(s)!;
  return Number(`${whole!.replace(/[.,]/g, '')}.${cents ?? 0}`);
}

const PRICE = /\b(?:fees?|price|charges?|cost|subscription|rent|payable|pay|total)\b/i;
const NOT_PRICE = /\b(?:liab\w+|insur\w+|penalt\w+|interest|damages|indemni\w+|deposit|late|expenses|set-?up|one-?(?:time|off))\b/i;

function readCost(all: string[], termMonths: number): Found<Money> | undefined {
  for (const s of all) {
    if (!PRICE.test(s) || NOT_PRICE.test(s)) continue;
    const m = [...s.matchAll(MONEY)];
    if (m.length !== 1) continue; // Two amounts in one sentence: can't tell which is the price.
    const hit = m[0]!;
    const currency = hit[1] ?? hit[5] ?? SIGNS[hit[2]!]!;
    const each = toAmount((hit[3] ?? hit[4])!);
    const after = s.slice(hit.index + hit[0].length, hit.index + hit[0].length + 40);
    if (/\bper (?:user|seat|agent|licen[cs]e|unit|hour|head)\b/i.test(after)) continue;
    const per = /^\s*(?:per|a|each|\/)\s*(?:calendar )?(month|quarter|year|annum)|^\s*(monthly|quarterly|annually|yearly)/i.exec(after);
    const word = (per?.[1] ?? per?.[2] ?? s.match(/\b(monthly|quarterly|annual|yearly)\b/i)?.[1] ?? '').toLowerCase();
    const months = word.startsWith('month') ? 1 : word.startsWith('quarter') ? 3 : word ? 12 : termMonths;
    const amount = Math.round((each * termMonths) / months);
    if (amount < 1) continue;
    return { value: { amount, currency }, quote: clip(s), ...(months !== termMonths ? { note: `Worked out for a ${termMonths}-month renewal.` } : {}) };
  }
  return undefined;
}

/** A made-up contract, so anyone can try the reader without one of their own. */
export function sampleContract(today: ISODate): string {
  const start = addMonths(addDays(today, 170), -24);
  const word = (d: ISODate) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(d));
  return `SOFTWARE SERVICES AGREEMENT (made-up sample)

1. Fees. The Customer shall pay an annual subscription fee of $18,600. Invoices are payable within thirty (30) days of receipt.

2. Term. This Agreement commences on ${word(start)} and continues for an initial term of twenty-four (24) months. Thereafter it shall automatically renew for successive periods of twelve (12) months, unless either party gives the other not less than ninety (90) days' written notice of non-renewal before the end of the then-current term.

3. Termination for breach. Either party may terminate this Agreement if the other commits a material breach and fails to remedy it within thirty (30) days of written notice.

4. Notices. Notices under this Agreement must be sent to contracts@example.com and are deemed received on the next business day.`;
}
