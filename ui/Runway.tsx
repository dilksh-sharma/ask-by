import { useState, type PointerEvent } from 'react';
import { addDays, addMonths, daysBetween, formatShort, maxDate, minDate, plural, type Assessment, type ISODate } from '../src/engine';

export interface Domain { from: ISODate; to: ISODate }

export function domainOf(list: Assessment[], requested: ISODate[] = []): Domain {
  let from = list[0]!.today;
  let to = addDays(from, 30);
  for (const a of list) {
    from = minDate(from, a.askBy);
    to = maxDate(to, maxDate(a.endDate, maxDate(a.likelyFinish ?? a.endDate, a.projectedFinish ?? a.endDate)));
  }
  for (const r of requested) to = maxDate(to, r);
  const pad = Math.max(2, Math.round(daysBetween(from, to) * 0.04));
  return { from: addDays(from, -pad), to: addDays(to, pad) };
}

const scale = (d: Domain) => (x: ISODate) => (daysBetween(d.from, x) / daysBetween(d.from, d.to)) * 100;

/** Month starts across the axis, thinned so that labels never touch. */
export function Axis({ domain, today }: { domain: Domain; today: ISODate }) {
  const at = scale(domain);
  const firsts: ISODate[] = [];
  for (let m = addMonths(`${domain.from.slice(0, 7)}-01`, 1); m < domain.to; m = addMonths(m, 1)) firsts.push(m);
  const step = Math.ceil(firsts.length / 8);
  const name = (m: ISODate) =>
    new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC', ...(m.slice(5, 7) === '01' ? { year: 'numeric' } : {}) }).format(new Date(m));
  return (
    <div className="axis" aria-hidden="true">
      {firsts
        .filter((m, i) => i % step === 0 && Math.abs(at(m) - at(today)) > 8 && at(m) < 97)
        .map((m) => <span key={m} className={Math.abs(at(m) - at(today)) < 20 ? 'near' : undefined} style={{ left: `${at(m)}%` }}>{name(m)}</span>)}
      <span className="axis-today" style={{ left: `${at(today)}%` }}>Today</span>
    </div>
  );
}

/** Which side of its mark a label sits on, so it never runs off the edge. */
const side = (p: number) => (p > 55 ? 'label-left' : 'label-right');

/**
 * The agreement as a runway. Solid: days left to speak up. Hatched: it still runs,
 * but it is too late. Wall: it ends or renews. The thin line is the work, red once
 * it passes the date it has to beat.
 */
export function Runway({ a, domain, labels = false, requested }: { a: Assessment; domain: Domain; labels?: boolean; requested?: ISODate | undefined }) {
  const [cursor, setCursor] = useState<ISODate>();
  const at = scale(domain);
  const finish = a.projectedFinish;
  const over = finish !== undefined && finish > a.limit;
  const limit = maxDate(a.limit, a.today);
  const likely = finish && a.likelyFinish && a.likelyFinish > finish && ['at-risk', 'ask-now', 'on-track', 'decide'].includes(a.status) ? a.likelyFinish : undefined;
  const likelyOver = likely !== undefined && likely > a.limit;
  const renews = a.kind === 'renews';
  const stops = a.status === 'gap' || a.status === 'closed' || (renews && a.status === 'requested' && !requested);
  const endWord = !renews ? 'ends' : stops ? 'stops' : 'renews';
  const act = renews ? 'cancel' : 'ask';
  const start = a.startBy && a.startBy >= a.today ? a.startBy : undefined;
  const span = (from: ISODate, to: ISODate) => ({ left: `${at(from)}%`, width: `${Math.max(0, at(to) - at(from))}%` });

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const share = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    setCursor(addDays(domain.from, Math.round(share * daysBetween(domain.from, domain.to))));
  };
  const zone = (d: ISODate) =>
    d > a.endDate ? `${plural(daysBetween(a.endDate, d), 'day')} after it ${endWord}`
      : d > a.askBy ? `too late to ${act}`
        : d === a.askBy ? `last day to ${act}`
          : d < a.today ? 'in the past' : `${plural(daysBetween(d, a.askBy), 'day')} left to ${act}`;

  const summary = [
    `Last day to ${act} ${formatShort(a.askBy)}.`,
    `It ${endWord} ${formatShort(a.endDate)}.`,
    ...(start ? [`Start by ${formatShort(start)}.`] : []),
    finish ? `Work finishes ${formatShort(finish)}.` : 'Open work has no dates.',
    ...(likely ? [`Going by past work, more likely ${formatShort(likely)}.`] : []),
  ].join(' ');

  return (
    <div className={labels ? 'runway with-labels' : 'runway'} role="img" aria-label={summary}>
      <div className="plot" onPointerMove={move} onPointerLeave={() => setCursor(undefined)}>
        {a.daysToAskBy > 0 && <div className="open" style={span(a.today, a.askBy)} />}
        <div className="shut" style={span(a.askBy, a.endDate)} />
        <div className="wall" style={{ left: `${at(a.endDate)}%` }} />
        {requested && <div className="wall asked" style={{ left: `${at(requested)}%` }} />}
        <div className="cut" style={{ left: `${at(a.askBy)}%` }} />
        {finish && <div className="work" style={span(a.today, over ? limit : finish)} />}
        {over && <div className="work over" style={span(limit, finish)} />}
        {finish && <div className={over ? 'finish over' : 'finish'} style={{ left: `${at(finish)}%` }} />}
        {likely && <div className={likelyOver ? 'likely over' : 'likely'} style={span(finish!, likely)} />}
        {likely && <div className={likelyOver ? 'finish maybe over' : 'finish maybe'} style={{ left: `${at(likely)}%` }} />}
        {start && <div className="start" style={{ left: `${at(start)}%` }} />}
        <div className="now" style={{ left: `${at(a.today)}%` }} />
        {cursor && (
          <div className="cursor" style={{ left: `${at(cursor)}%` }}>
            <span className={at(cursor) > 60 ? 'tip tip-left' : 'tip'}><b>{formatShort(cursor)}</b> {zone(cursor)}</span>
          </div>
        )}
        {labels && (
          <>
            <span className={`mark-label top ${side(at(a.askBy))}`} style={{ left: `${at(a.askBy)}%` }}><b>{formatShort(a.askBy)}</b> last day to {act}</span>
            <span className={`mark-label mid ${side(at(a.endDate))}`} style={{ left: `${at(a.endDate)}%` }}><b>{formatShort(a.endDate)}</b> {endWord}</span>
            {start && <span className={`mark-label low ${side(at(start))}`} style={{ left: `${at(start)}%` }}><b>{formatShort(start)}</b> start by</span>}
            {likely && <span className={`mark-label low ${side(at(likely))}`} style={{ left: `${at(likely)}%` }}><b>{formatShort(likely)}</b> likely finish</span>}
            {finish && !likely && <span className={`mark-label low ${side(at(finish))}`} style={{ left: `${at(finish)}%` }}><b>{formatShort(finish)}</b> work finishes</span>}
          </>
        )}
      </div>
    </div>
  );
}

export const Key = () => (
  <ul className="key" aria-label="How to read the chart">
    <li><i className="k-open" />Time left to speak up</li>
    <li><i className="k-start" />Start by</li>
    <li><i className="k-shut" />Too late</li>
    <li><i className="k-wall" />Ends or renews</li>
    <li><i className="k-work" />Linked work</li>
    <li><i className="k-over" />Work that finishes too late</li>
    <li><i className="k-likely" />Likely finish, going by past work</li>
  </ul>
);
