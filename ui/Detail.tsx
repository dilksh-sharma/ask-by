import { useRef, useState } from 'react';
import {
  CUSTOM_RULE, addDays, daysLate, daysSooner, draftProblems, formatLong, formatShort, isISODate, latenessText, movesToFit, pickRoute, plural, renewalText, ruleFor, suggestedEnd, trackRecord, whatIf, withMoves, writeDraft,
  type Assessment, type ISODate, type Status,
} from '../src/engine';
import type { AgreementView, Decision, Outcome } from '../src/shared';
import { api } from './api';
import { Check, ConfirmButton, ErrorNote, Field, StatusTag, useAction } from './parts';
import { Runway, domainOf } from './Runway';

type Change = (v: AgreementView) => void;

/** For agreements that end: statuses where asking for more time is the next step. */
export const NEEDS_LETTER: Status[] = ['ask-now', 'too-late', 'ended'];

export function Answer({ a, requested, noticeTo, clause }: { a: Assessment; requested?: ISODate | undefined; noticeTo?: string | undefined; clause?: string | undefined }) {
  const weekend = a.askByWeekday !== a.askBy && a.askByWeekday >= a.today && ['ask-now', 'decide', 'at-risk', 'on-track', 'unclear', 'no-work'].includes(a.status);
  return (
    <>
      <StatusTag a={a} />
      <p className="headline">{a.headline}</p>
      {weekend && <p className="weekday">That is a weekend. The last weekday before it is {formatLong(a.askByWeekday)}.</p>}
      <Runway a={a} domain={domainOf([a], requested ? [requested] : [])} labels requested={requested} />
      {a.reasons.length > 0 && <ul className="reasons">{a.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      <p className="rule">
        {a.kind === 'renews' ? 'Notice must be given' : 'You must ask'} at least {a.route.noticeText} before it {a.kind === 'renews' ? 'renews' : 'ends'}
        {a.route.source
          ? <> (<a href={a.route.source.url} target="_blank" rel="noreferrer">{a.route.source.cite}</a>). If your award letter says otherwise, follow the letter.</>
          : ', from your contract.'}
        {noticeTo && <> Send it to: {noticeTo}.</>}
      </p>
      {clause && <blockquote className="clause">The contract says: “{clause}”</blockquote>}
    </>
  );
}

/** Pick a work item and a date and watch the answer move. Nothing is saved. */
export function TryDate({ view, issueId, onTry }: { view: AgreementView; issueId?: string | undefined; onTry: (a: Assessment | undefined) => void }) {
  const open = view.items.filter((i) => !i.done);
  const [id, setId] = useState(issueId ?? view.assessment.driver?.id ?? open[0]?.id ?? '');
  const [date, setDate] = useState('');
  const item = open.find((i) => i.id === id);
  if (!item) return null;

  const apply = (nextId: string, nextDate: string) => {
    setId(nextId);
    setDate(nextDate);
    onTry(isISODate(nextDate) ? whatIf(view.agreement.terms, view.items, view.assessment.today, nextId, nextDate, view.assessment.hiddenCount, view.assessment.pace) : undefined);
  };
  const shift = (days: number) => apply(id, addDays(isISODate(date) ? date : item.dueDate ?? view.assessment.today, days));

  return (
    <section className="try">
      <h3>What if it slips?</h3>
      <div className="row">
        {!issueId && (
          <Field label="Work item">{(f) => (
            <select id={f} value={id} onChange={(e) => apply(e.target.value, '')}>
              {open.map((i) => <option key={i.id} value={i.id}>{i.key} {i.summary}</option>)}
            </select>
          )}</Field>
        )}
        <Field label="Finishes on">{(f) => <input id={f} type="date" value={date || item.dueDate || ''} onChange={(e) => apply(id, e.target.value)} />}</Field>
        <div className="buttons">
          <button type="button" onClick={() => shift(7)}>1 week later</button>
          <button type="button" onClick={() => shift(21)}>3 weeks later</button>
          {date && <button type="button" className="subtle" onClick={() => apply(id, '')}>Back to the Jira date</button>}
        </div>
      </div>
      <p className="hint">{date ? 'This is a trial. Jira has not changed.' : 'Try a date without changing Jira.'}</p>
    </section>
  );
}

/** The finished work behind "usually 12 days late", so anyone can check the number. */
export function PastWork({ a }: { a: Assessment }) {
  const { pace } = a;
  if (!pace || !a.projectedFinish) return null;
  const { count, typicalDays: n, items } = pace;
  const record = n > 0 ? trackRecord(pace) : undefined;
  const result = (d: number) => (d > 0 ? `${plural(d, 'day')} late` : d < 0 ? `${plural(-d, 'day')} early` : 'On time');
  return (
    <details className="past">
      <summary>How past work went: {n > 0 ? `usually ${plural(n, 'day')} late` : 'usually on time'}</summary>
      <p className="hint">{latenessText(pace)}. The middle one sets the number, so one very late item can't change it. It is about the project, not any person.</p>
      {record && <p><b>Does this work? Tested on your own finished work:</b> due dates were off by {plural(record.planOff, 'day')} on average. Ask By's estimate was off by {record.estimateOff}, using only the other items each time.</p>}
      <div className="scroll">
        <table>
          <thead><tr><th>Finished work</th><th>First due date</th><th>Finished</th><th>Result</th></tr></thead>
          <tbody>
            {items.slice(0, 12).map((p) => (
              <tr key={p.key}><td><b>{p.key}</b> {p.summary}</td><td className="num">{formatShort(p.due)}{p.movedTo && <span className="hint">Moved to {formatShort(p.movedTo)}</span>}</td><td className="num">{formatShort(p.finished)}</td><td>{result(daysLate(p))}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {count > 12 && <p className="hint">Showing the latest 12 of {count}.</p>}
    </details>
  );
}

/** The other way out: the late work, how much sooner it must finish, and a button that writes the dates to Jira once checked. */
export function Fit({ view, onChange, onMoved }: { view: AgreementView; onChange: Change; onMoved: (text: string) => void }) {
  const { agreement, assessment: a, items } = view;
  const { busy, error, run } = useAction();
  const proposed = movesToFit(a);
  const [dates, setDates] = useState<Record<string, string>>({});
  if (!proposed.length) return null;

  const moves = proposed.map((m) => ({ ...m, to: dates[m.id] ?? m.to }));
  const bad = moves.some((m) => !isISODate(m.to) || m.to < a.today);
  const changed = moves.filter((m) => m.to !== m.from);
  const after = bad ? undefined : withMoves(agreement.terms, items, a.today, moves, a.hiddenCount, a.pace);
  const over = after?.daysOver ?? 0;
  const stillSlips = after?.status === 'at-risk';
  const odds = after?.odds;
  const goal = a.limit === a.askBy ? 'the last day to cancel' : `it ${a.kind === 'renews' ? 'stops' : 'ends'}`;

  return (
    <section className="fit">
      <h3>Make it fit</h3>
      <p>{moves.length === 1 ? 'This work item has' : `These ${moves.length} work items have`} to finish sooner. Check with the people doing the work, then change the dates here.</p>
      <div className="scroll">
        <table>
          <thead><tr><th>Work item</th><th>Due now</th><th>Finish by</th></tr></thead>
          <tbody>
            {moves.map((m) => {
              const n = isISODate(m.to) ? daysSooner(m) : 0;
              return (
                <tr key={m.id}>
                  <td><b>{m.key}</b> {m.summary}</td>
                  <td className="num">{formatShort(m.from)}</td>
                  <td><input type="date" aria-label={`New due date for ${m.key}`} value={m.to} min={a.today} onChange={(e) => setDates({ ...dates, [m.id]: e.target.value })} />
                    <span className="hint">{n === 0 ? 'No change' : `${plural(Math.abs(n), 'day')} ${n > 0 ? 'sooner' : 'later'}`}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className={over > 0 || bad || stillSlips ? 'careful' : 'fits'} aria-live="polite">
        {bad ? 'Choose a date from today on for each work item.'
          : over > 0 ? `With these dates the work still finishes ${plural(over, 'day')} after ${goal}.`
            : stillSlips ? `This plan fits, but going by past work it would finish about ${formatShort(after!.likelyFinish!)}, after ${goal}.`
              : `With these dates the work finishes on ${formatShort(after!.projectedFinish!)}, before ${goal}.${odds ? ` ${odds.made} of the last ${odds.of} finished items would have made it with this much room.` : ''}`}
      </p>
      <div className="buttons">
        <ConfirmButton main label="Change these dates in Jira" confirm={`Change ${plural(changed.length, 'due date')} in Jira`} busy={busy || bad || !changed.length}
          onConfirm={() => run(async () => {
            onChange(await api.moveDates(agreement.id, changed.map(({ id, from, to }) => ({ id, from, to }))));
            onMoved(`Changed in Jira: ${changed.map((m) => `${m.key} to ${formatShort(m.to)}`).join(', ')}.`);
          })} />
      </div>
      <p className="hint">{a.kind === 'renews' && a.limit === a.askBy ? "If it can't be done sooner, ask for a shorter renewal below." : a.kind === 'ends' ? "If it can't be done sooner, ask for more time." : "If it can't be done sooner, ask the supplier for a few more weeks."}</p>
      <ErrorNote>{error}</ErrorNote>
    </section>
  );
}

export function Work({ view, canEdit, onChange }: { view: AgreementView; canEdit: boolean; onChange: Change }) {
  const { busy, error, run } = useAction();
  const [keys, setKeys] = useState('');
  const { agreement, items, assessment: a } = view;
  const linked = new Set(agreement.issueIds);
  const has = (list: { id: string }[], id: string) => list.some((l) => l.id === id);
  const sorted = [...items].sort((x, y) => Number(x.done) - Number(y.done) || (y.dueDate ?? '9').localeCompare(x.dueDate ?? '9'));
  const result = (i: (typeof items)[number]) =>
    i.done ? 'Finished' : has(a.late, i.id) ? (a.limit === a.askBy ? 'After the last day to cancel' : `After it ${a.kind === 'renews' ? 'stops' : 'ends'}`) : has(a.overdue, i.id) ? 'Past its date' : has(a.undated, i.id) ? 'No date' : a.status === 'at-risk' && has(a.toMove, i.id) ? 'Likely late' : 'Fits';

  return (
    <section>
      <h3>Linked work</h3>
      {sorted.length > 0 && (
        <div className="scroll">
          <table>
            <thead><tr><th>Work item</th><th>Due</th><th>Result</th>{canEdit && <th><span className="sr">Actions</span></th>}</tr></thead>
            <tbody>
              {sorted.map((i) => (
                <tr key={i.id} className={i.done ? 'is-done' : has(a.late, i.id) ? 'is-late' : undefined}>
                  <td><b>{i.key}</b> {i.summary}</td>
                  <td className="num">{i.dueDate ? formatShort(i.dueDate) : 'None'}</td>
                  <td>{result(i)}</td>
                  {canEdit && (
                    <td className="end">
                      {linked.has(i.id) && (
                        <button type="button" className="subtle" disabled={busy} aria-label={`Unlink ${i.key}`}
                          onClick={() => run(async () => onChange(await api.unlinkIssue(agreement.id, i.id)))}>Unlink</button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canEdit && (
        <form className="row" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => { onChange(await api.linkIssues(agreement.id, keys.split(/[\s,]+/).filter(Boolean))); setKeys(''); });
        }}>
          <Field label="Link work items" hint="Work items directly inside them count too.">{(f) => (
            <input id={f} value={keys} placeholder={`${agreement.projectKey}-12, ${agreement.projectKey}-15`} onChange={(e) => setKeys(e.target.value)} />
          )}</Field>
          <div className="buttons"><button disabled={busy || !keys.trim()}>{busy ? 'Saving…' : 'Link'}</button></div>
        </form>
      )}
      <ErrorNote>{error}</ErrorNote>
    </section>
  );
}

async function copyText(text: string, box: HTMLTextAreaElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    box?.select(); // Jira can block the clipboard. The old command still works on a selection.
    return document.execCommand('copy');
  }
}

export function Letter({ view, kind, onChange }: { view: AgreementView; kind: 'cancel' | 'extend'; onChange: Change }) {
  const { agreement, assessment: a } = view;
  const { terms } = agreement;
  const cancel = kind === 'cancel';
  const renews = terms.kind === 'renews';
  const { busy, error, run, setError } = useAction();
  const [reason, setReason] = useState('');
  const [newEndDate, setEnd] = useState(() => suggestedEnd(terms, a));
  const [answers, setAnswers] = useState({ needsFunds: false, changesScope: false, onlyToSpend: false });
  const [copied, setCopied] = useState<string>();
  const [box, setBox] = useState<HTMLTextAreaElement | null>(null);

  const { name, reference, party, noticeTo } = agreement;
  const input = { kind, name, reference, party, noticeTo, reason, newEndDate, answers };
  const problems = cancel || isISODate(newEndDate) ? draftProblems(terms, a, input) : ['Enter the new end date.'];
  const draft = problems.length ? undefined : writeDraft(terms, a, input);
  const full = draft && `Subject: ${draft.subject}\n\n${draft.body}`;
  const { route, note } = pickRoute(terms, isISODate(newEndDate) ? newEndDate : undefined, answers);
  const sendBy = addDays(terms.endDate, -route.noticeDays);
  const answer = (k: keyof typeof answers) => (v: boolean) => setAnswers({ ...answers, [k]: v });

  return (
    <section className="letter">
      {!renews && <h3>Ask for more time</h3>}
      <div className="letter-grid">
        <div>
          <Field label={cancel ? 'Anything to add? (optional)' : 'Why do you need more time?'} hint="Your words go into the letter as they are.">{(f) => (
            <textarea id={f} rows={cancel ? 3 : 4} value={reason} onChange={(e) => setReason(e.target.value)} />
          )}</Field>
          {!cancel && (
            <Field label={renews ? 'Keep it only until' : 'New end date'} hint={a.likelyFinish && a.likelyFinish > terms.endDate ? `Going by past work, it would finish about ${formatShort(a.likelyFinish)}.` : undefined}>{(f) => (
              <input id={f} type="date" value={newEndDate} min={addDays(terms.endDate, 1)} onChange={(e) => setEnd(e.target.value)} />
            )}</Field>
          )}
          {!renews && (
            <div>
              <Check checked={answers.needsFunds} onChange={answer('needsFunds')}>We need more money</Check>
              <Check checked={answers.changesScope} onChange={answer('changesScope')}>The agreed scope changes</Check>
              {terms.ruleId !== CUSTOM_RULE && <Check checked={answers.onlyToSpend} onChange={answer('onlyToSpend')}>The only reason is to spend what is left</Check>}
            </div>
          )}
          <p>
            {note && `${note} `}
            {sendBy >= a.today ? `Send it by ${formatLong(sendBy)}.` : `The last day to send it was ${formatLong(sendBy)}, so call them before you send it.`}
          </p>
          {cancel && a.projectedFinish && a.projectedFinish > terms.endDate && (
            <p className="careful">It would stop on {formatShort(terms.endDate)}, before the work is finished on {formatShort(a.projectedFinish)}.</p>
          )}
        </div>
        <div>
          {full ? (
            <>
              <Field label="Letter">{(f) => <textarea id={f} ref={setBox} className="paper" readOnly rows={18} value={full} />}</Field>
              <div className="buttons">
                <button type="button" onClick={async () => {
                  if (await copyText(full, box)) setCopied(full);
                  else setError('Copying is blocked here. The letter is selected, so press Ctrl+C or Cmd+C.');
                }}>{copied === full ? 'Copied' : 'Copy letter'}</button>
                <button type="button" className="primary" disabled={busy}
                  onClick={() => run(async () => onChange(await api.recordRequest(agreement.id, cancel
                    ? { kind } : { kind, newEndDate, needsFunds: answers.needsFunds, changesScope: answers.changesScope })))}>
                  {busy ? 'Saving…' : 'I sent it'}
                </button>
              </div>
              <p className="hint">Ask By never contacts anyone outside Jira. You send the letter yourself.</p>
            </>
          ) : (
            <ul className="todo" aria-live="polite">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
          )}
          <ErrorNote>{error}</ErrorNote>
        </div>
      </div>
    </section>
  );
}

const CHOICES = [
  { id: 'cancel', label: 'Cancel it' },
  { id: 'extend', label: 'Ask for a shorter renewal' },
  { id: 'keep', label: 'Keep it' },
] as const;

/** For agreements that renew: the decision nobody makes until it is too late. */
export function Decide({ view, onChange }: { view: AgreementView; onChange: Change }) {
  const { agreement: { id, terms }, assessment: a } = view;
  const { busy, error, run } = useAction();
  const [choice, setChoice] = useState<(typeof CHOICES)[number]['id']>();
  const price = renewalText(terms);
  const send = (d: Decision) => run(async () => onChange(await api.decide(id, d)));

  if (a.status === 'ended' || terms.keep)
    return (
      <section>
        <div className="buttons">
          {a.status === 'ended'
            ? <button type="button" className="primary" disabled={busy} onClick={() => send('next-term')}>It renewed, start the next term</button>
            : <button type="button" disabled={busy} onClick={() => send('undo-keep')}>Change this decision</button>}
        </div>
        <ErrorNote>{error}</ErrorNote>
      </section>
    );

  return (
    <section>
      <h3>What do you want to do?</h3>
      <div className="choices">
        {CHOICES.map((c) => (
          <button key={c.id} type="button" aria-pressed={choice === c.id} onClick={() => setChoice(choice === c.id ? undefined : c.id)}>{c.label}</button>
        ))}
      </div>
      {choice === 'keep' && (
        <div className="keep">
          <p>It will renew on {formatLong(terms.endDate)}{price && ` for another ${price}`}. Warnings stop until then.</p>
          <button type="button" className="primary" disabled={busy} onClick={() => send('keep')}>{busy ? 'Saving…' : 'Let it renew'}</button>
        </div>
      )}
      {(choice === 'cancel' || choice === 'extend') && <Letter key={choice} kind={choice} view={view} onChange={onChange} />}
      <ErrorNote>{error}</ErrorNote>
    </section>
  );
}

export function Waiting({ view, onChange }: { view: AgreementView; onChange: Change }) {
  const { id, terms } = view.agreement;
  const request = terms.request!;
  const { busy, error, run } = useAction();
  const [end, setEnd] = useState(request.kind === 'extend' ? request.newEndDate : '');
  const answer = (o: Outcome) => run(async () => onChange(await api.resolveRequest(id, o, o === 'approved' ? end : undefined)));
  const withdraw = <button type="button" className="subtle" disabled={busy} onClick={() => answer('withdrawn')}>Undo: I didn't send it, or took it back</button>;

  if (request.kind === 'cancel')
    return (
      <section>
        <h3>{request.confirmedOn ? 'Cancellation confirmed' : 'Has the supplier confirmed it in writing?'}</h3>
        <div className="buttons">
          {!request.confirmedOn && <button type="button" className="primary" disabled={busy} onClick={() => answer('confirmed')}>Yes, confirmed</button>}
          {withdraw}
        </div>
        <ErrorNote>{error}</ErrorNote>
      </section>
    );
  return (
    <section>
      <h3>What did they say?</h3>
      <p className="hint">You asked on {formatShort(request.sentOn)} for it to run until {formatShort(request.newEndDate)}.</p>
      <div className="row">
        <Field label="Agreed end date">{(f) => <input id={f} type="date" value={end} onChange={(e) => setEnd(e.target.value)} />}</Field>
        <div className="buttons">
          <button type="button" className="primary" disabled={busy} onClick={() => answer('approved')}>They agreed</button>
          <button type="button" disabled={busy} onClick={() => answer('declined')}>They said no</button>
          {withdraw}
        </div>
      </div>
      <ErrorNote>{error}</ErrorNote>
    </section>
  );
}

export function Detail({ view, onChange, onEdit, onDeleted }: { view: AgreementView; onChange: Change; onEdit: () => void; onDeleted: () => void }) {
  const [trial, setTrial] = useState<Assessment>();
  const [moved, setMoved] = useState<string>();
  const top = useRef<HTMLDivElement>(null);
  const { busy, error, run } = useAction();
  const { agreement } = view;
  const { terms } = agreement;
  const shown = trial ?? view.assessment;
  const change: Change = (v) => { setTrial(undefined); setMoved(undefined); onChange(v); };
  const { request } = terms;
  const renews = terms.kind === 'renews';
  const oneTime = terms.oneTimeUsed ? 'Already used' : terms.oneTimeProhibited ? 'Not allowed by the award' : 'Still available';
  const facts: [string, string][] = [
    ['With', agreement.party || 'Not set'],
    ['Reference', agreement.reference || 'Not set'],
    [renews ? 'Each renewal' : 'Rule', renews ? renewalText(terms) : ruleFor(terms).label],
    ...(terms.leadWeeks ? [['Time to switch', `About ${plural(terms.leadWeeks, 'week')}`] as [string, string]] : []),
    ...(terms.ruleId === CUSTOM_RULE ? [] : [['One-time extension', oneTime] as [string, string]]),
  ];

  return (
    <div className="detail" ref={top}>
      {moved && <p className="fits moved" role="status">{moved}</p>}
      <div className={trial ? 'answer is-trial' : 'answer'}><Answer a={shown} noticeTo={agreement.noticeTo} clause={agreement.clause} requested={request?.kind === 'extend' ? request.newEndDate : undefined} /><PastWork a={shown} /></div>
      <TryDate key={agreement.updatedAt} view={view} onTry={setTrial} />
      {view.canAdmin && !trial && <Fit key={`fit ${agreement.updatedAt}`} view={view} onChange={change}
        onMoved={(text) => { setMoved(text); requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })); }} />}
      {view.canAdmin && request && <Waiting key={request.kind + request.sentOn} view={view} onChange={change} />}
      {view.canAdmin && !request && renews && <Decide key={`decide ${agreement.updatedAt}`} view={{ ...view, assessment: shown }} onChange={change} />}
      {view.canAdmin && !request && !renews && NEEDS_LETTER.includes(shown.status) && (
        <Letter kind="extend" key={shown.projectedFinish} view={{ ...view, assessment: shown }} onChange={change} />
      )}
      <Work view={view} canEdit={view.canAdmin} onChange={change} />
      <section>
        <h3>Details</h3>
        <dl className="facts">
          {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
        <details>
          <summary>History</summary>
          <ol className="history">{agreement.history.map((h) => <li key={h.at + h.text}><time dateTime={h.at}>{formatShort(h.at.slice(0, 10))}</time> {h.text}</li>)}</ol>
        </details>
        {view.canAdmin && (
          <div className="buttons">
            <button type="button" onClick={onEdit}>Edit agreement</button>
            <ConfirmButton label="Delete agreement" confirm="Delete agreement, keep work items" busy={busy}
              onConfirm={() => run(async () => { await api.deleteAgreement(agreement.id); onDeleted(); })} />
          </div>
        )}
        <ErrorNote>{error}</ErrorNote>
      </section>
    </div>
  );
}
