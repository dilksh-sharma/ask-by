// Calendar dates only ("2027-03-31"). These deadlines have no time or zone, so
// everything is computed in UTC and never touches a local clock.
const DAY = 86_400_000;

export type ISODate = string;

const ms = (d: ISODate) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number): ISODate => new Date(t).toISOString().slice(0, 10);

export function isISODate(v: unknown): v is ISODate {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(ms(v)) && iso(ms(v)) === v;
}

export const addDays = (d: ISODate, n: number): ISODate => iso(ms(d) + n * DAY);

/** Whole days from a to b. Negative when b is earlier. */
export const daysBetween = (a: ISODate, b: ISODate): number => Math.round((ms(b) - ms(a)) / DAY);

/** Adds months, clamping to the end of a shorter month (31 Jan + 1 = 28/29 Feb). */
export function addMonths(d: ISODate, n: number): ISODate {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + n, Math.min(day, lastDay)));
}

export function endOfMonth(d: ISODate): ISODate {
  const [y, m] = d.split('-').map(Number) as [number, number];
  return iso(Date.UTC(y, m, 0));
}

export const maxDate = (a: ISODate, b: ISODate): ISODate => (a > b ? a : b);
export const minDate = (a: ISODate, b: ISODate): ISODate => (a < b ? a : b);

/** The date itself, or the Friday before when it falls on a weekend. */
export function lastWeekdayOnOrBefore(d: ISODate): ISODate {
  const dow = new Date(ms(d)).getUTCDay();
  return dow === 0 ? addDays(d, -2) : dow === 6 ? addDays(d, -1) : d;
}

/** Today in an IANA time zone. An unknown zone falls back to UTC. */
export function todayIn(timeZone?: string, now: Date = new Date()): ISODate {
  const fmt = (tz: string) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  try {
    return fmt(timeZone || 'UTC');
  } catch {
    return fmt('UTC');
  }
}

const long = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const short = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
export const formatLong = (d: ISODate) => long.format(ms(d)).replace(',', '');
export const formatShort = (d: ISODate) => short.format(ms(d));
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Whole currency units: "$48,000". */
export const formatMoney = ({ amount, currency }: { amount: number; currency: string }) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);
