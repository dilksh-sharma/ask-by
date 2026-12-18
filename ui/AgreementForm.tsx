import { useState, type ReactNode } from 'react';
import {
  CUSTOM_RULE, RULES, askByFor, formatLong, isISODate, lastDayTo, pickRoute, plural, readContract, sampleContract, startByFor, todayIn,
  type Caution, type Found, type Kind, type Notice, type Reading, type Terms,
} from '../src/engine';
import type { Agreement, AgreementInput, AgreementView, Project } from '../src/shared';
import { api } from './api';
import { Check, ErrorNote, Field, useAction } from './parts';

const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD', 'JPY', 'CHF', 'SGD'];

const KINDS: { id: Kind; label: string; hint: string }[] = [
  { id: 'renews', label: 'It renews by itself', hint: 'Software, suppliers, leases, support plans. You must cancel in time.' },
  { id: 'ends', label: 'It ends on a date', hint: 'Client projects, grants, permits. You must ask for more time in time.' },
];

/** Number boxes hold text while someone is typing. */
type Draft = Omit<AgreementInput, 'notice' | 'renewMonths' | 'cost' | 'customMaxMonths' | 'leadWeeks' | 'clause'> & {
  count: string; unit: Notice['unit']; renewMonths: string; amount: string; currency: string; customMaxMonths: string; leadWeeks: string;
};

const start = (g: Agreement | undefined, projects: Project[]): Draft => ({
  ...(g ? { id: g.id } : {}),
  projectId: g?.projectId ?? projects[0]?.id ?? '',
  name: g?.name ?? '',
  reference: g?.reference ?? '',
  party: g?.party ?? '',
  noticeTo: g?.noticeTo ?? '',
  kind: g?.terms.kind ?? 'renews',
  endDate: g?.terms.endDate ?? '',
  ruleId: g?.terms.ruleId ?? CUSTOM_RULE,
  count: String(g?.terms.notice?.count ?? ''),
  unit: g?.terms.notice?.unit ?? 'days',
  renewMonths: String(g?.terms.renewMonths ?? 12),
  amount: String(g?.terms.cost?.amount ?? ''),
  currency: g?.terms.cost?.currency ?? 'USD',
  customMaxMonths: String(g?.terms.customMaxMonths ?? ''),
  leadWeeks: String(g?.terms.leadWeeks ?? ''),
  oneTimeUsed: g?.terms.oneTimeUsed ?? false,
  oneTimeProhibited: g?.terms.oneTimeProhibited ?? false,
  shareInSearch: g?.shareInSearch ?? false,
  notify: g?.notify ?? true,
});

const toInput = ({ count, unit, renewMonths, amount, currency, customMaxMonths, leadWeeks, ...rest }: Draft): AgreementInput => {
  const renews = rest.kind === 'renews';
  return {
    ...rest,
    ...(renews ? { ruleId: CUSTOM_RULE, renewMonths: Number(renewMonths) } : {}),
    ...(count !== '' ? { notice: { count: Number(count), unit } } : {}),
    ...(renews && amount !== '' ? { cost: { amount: Number(amount), currency } } : {}),
    ...(renews && leadWeeks !== '' ? { leadWeeks: Number(leadWeeks) } : {}),
    ...(!renews && customMaxMonths !== '' ? { customMaxMonths: Number(customMaxMonths) } : {}),
  };
};

/** The answer the form is really about, shown as soon as it can be worked out. */
function lastDay(f: Draft): string | undefined {
  const { kind, endDate, leadWeeks, notice, ruleId, oneTimeUsed, oneTimeProhibited } = toInput(f);
  if (!isISODate(endDate) || (ruleId === CUSTOM_RULE && (!notice || !Number.isInteger(notice.count) || notice.count < 0 || notice.count > 730))) return undefined;
  const terms: Terms = { kind, endDate, ruleId, oneTimeUsed, oneTimeProhibited, ...(notice ? { notice } : {}), ...(leadWeeks && leadWeeks <= 104 ? { leadWeeks } : {}) };
  const day = lastDayTo(kind);
  const askBy = askByFor(terms, pickRoute(terms).route);
  const startBy = startByFor(terms, askBy);
  return `${day[0]!.toUpperCase()}${day.slice(1)}: ${formatLong(askBy)}.${!startBy ? '' : startBy < todayIn() ? ` You needed to start by ${formatLong(startBy)}.` : ` Start by ${formatLong(startBy)} to be ready.`}`;
}

type Key = Exclude<keyof Reading, 'cautions'>;
type Quotes = Partial<Record<Key, { quote: string; note?: string }>>;

/** Moves what the reader found into the form. A value from an earlier reading never survives a new one. */
function fill(f: Draft, r: Reading, old: Quotes): Draft {
  const pick = <T,>(k: Key, found: Found<T> | undefined, set: (v: T) => Partial<Draft>, blank: Partial<Draft>) =>
    found ? set(found.value) : old[k] ? blank : {};
  return {
    ...f,
    ...(r.kind ? { kind: r.kind.value } : {}),
    ruleId: CUSTOM_RULE,
    ...pick('endDate', r.endDate, (v) => ({ endDate: v }), { endDate: '' }),
    ...pick('notice', r.notice, (v) => ({ count: String(v.count), unit: v.unit }), { count: '' }),
    renewMonths: r.renewMonths ? String(r.renewMonths.value) : '',
    ...pick('cost', r.cost, (v) => ({ amount: String(v.amount), currency: v.currency }), { amount: '' }),
    ...pick('noticeTo', r.noticeTo, (v) => ({ noticeTo: v }), { noticeTo: '' }),
  };
}

function Reader({ onRead }: { onRead: (r: Reading) => void }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<{ count: number; cautions: Caution[] }>();
  const today = todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const read = (t: string) => {
    const { cautions, ...values } = readContract(t, today);
    setFound({ count: Object.keys(values).length, cautions });
    onRead({ cautions, ...values });
  };
  return (
    <section className="reader">
      <Field label="Paste the contract, or just its renewal section (optional)" hint="It is read here in your browser. Ask By saves the form below and the sentence about notice, not the rest of the text.">{(id) => (
        <textarea id={id} rows={6} value={text} onChange={(e) => { setText(e.target.value); setFound(undefined); }} />
      )}</Field>
      <div className="buttons">
        <button type="button" className="primary" disabled={!text.trim()} onClick={() => read(text)}>Find the dates</button>
        {!text && <button type="button" className="subtle" onClick={() => { const t = sampleContract(today); setText(t); read(t); }}>Try a sample contract</button>}
      </div>
      <div aria-live="polite">
        {found && <p className="found">{found.count ? `Found ${plural(found.count, 'answer')}. Check each one against its sentence below, then save.` : 'No renewal terms found in this text. Enter them below.'}</p>}
      </div>
      {found && found.cautions.length > 0 && (
        <ul className="cautions">{found.cautions.map((c) => <li key={c.text + c.quote}><b>{c.text}</b>{c.quote && <span className="hint">“{c.quote}”</span>}</li>)}</ul>
      )}
    </section>
  );
}

export function AgreementForm({ agreement, projects, onSaved, onCancel }: { agreement?: Agreement | undefined; projects: Project[]; onSaved: (v: AgreementView) => void; onCancel: () => void }) {
  const { busy, error, run } = useAction();
  const [f, setF] = useState(() => start(agreement, projects));
  const [quotes, setQuotes] = useState<Quotes>(() => (agreement?.clause ? { notice: { quote: agreement.clause } } : {}));
  const [wasRead, setRead] = useState(false);
  /** Typing over a value drops its sentence, because the sentence no longer backs it up. */
  const set = <K extends keyof Draft>(k: K, v: Draft[K], from?: Key) => {
    setF((x) => ({ ...x, [k]: v }));
    if (from) setQuotes(({ [from]: _, ...rest }) => rest);
  };
  const source = (k: Key, needed = true): ReactNode => {
    const q = quotes[k];
    if (q) return <p className="from-text">{q.note && <b>{q.note}</b>}“{q.quote}”</p>;
    const empty = { kind: false, endDate: !f.endDate, notice: f.count === '', renewMonths: f.renewMonths === '', cost: f.amount === '', noticeTo: !f.noticeTo }[k];
    return wasRead && needed && empty ? <p className="not-found">Not found in the text. Enter it from the contract.</p> : null;
  };
  const renews = f.kind === 'renews';
  const custom = renews || f.ruleId === CUSTOM_RULE;
  const day = lastDay(f);

  return (
    <form className="agreement-form" onSubmit={(e) => { e.preventDefault(); void run(async () => onSaved(await api.saveAgreement({ ...toInput(f), ...(custom && quotes.notice ? { clause: quotes.notice.quote } : {}) }))); }}>
      <h2>{agreement ? 'Edit agreement' : 'Add an agreement'}</h2>
      <Reader onRead={(r) => {
        const { cautions: _, ...values } = r;
        setF((x) => fill(x, r, quotes));
        setQuotes(values);
        setRead(true);
      }} />
      <fieldset className="kinds">
        <legend>What happens if nobody does anything?</legend>
        {KINDS.map((k) => (
          <label key={k.id}>
            <input type="radio" name="kind" checked={f.kind === k.id} onChange={() => set('kind', k.id, 'kind')} />
            <b>{k.label}</b>
            <span className="hint">{k.hint}</span>
          </label>
        ))}
      </fieldset>
      {source('kind')}
      <div className="form-grid">
        <Field label="Name">{(id) => <input id={id} required maxLength={120} placeholder={renews ? 'Helpdesk software' : 'Clinic website rebuild'} value={f.name} onChange={(e) => set('name', e.target.value)} />}</Field>
        {!agreement && (
          <Field label="Jira project" hint="Only work in this project can be linked. People who can open it see this agreement.">{(id) => (
            <select id={id} required value={f.projectId} onChange={(e) => set('projectId', e.target.value)}>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.key})</option>)}
            </select>
          )}</Field>
        )}
        <Field label={renews ? 'Renews on' : 'Ends on'}>{(id) => <><input id={id} type="date" required value={f.endDate} onChange={(e) => set('endDate', e.target.value, 'endDate')} />{source('endDate')}</>}</Field>
        {!renews && (
          <Field label="How much notice?" hint={custom ? undefined : 'Check it against your award letter.'}>{(id) => (
            <select id={id} value={f.ruleId} onChange={(e) => set('ruleId', e.target.value)}>
              <option value={CUSTOM_RULE}>I'll enter it from the contract</option>
              {Object.values(RULES).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          )}</Field>
        )}
        {custom && (
          <Field label={renews ? 'Notice needed to cancel' : 'Notice needed to ask for more time'} hint="As written in the contract. 3 months is not the same as 90 days.">{(id) => <>
            <div className="pair">
              <input id={id} type="number" required min={0} max={f.unit === 'days' ? 730 : 24} value={f.count} onChange={(e) => set('count', e.target.value, 'notice')} />
              <select aria-label="Days or months" value={f.unit} onChange={(e) => set('unit', e.target.value as Notice['unit'], 'notice')}>
                <option value="days">days before</option>
                <option value="months">months before</option>
              </select>
            </div>
            {source('notice')}
          </>}</Field>
        )}
        {renews && (
          <Field label="Each renewal lasts, in months">{(id) => <>
            <input id={id} type="number" required min={1} max={120} value={f.renewMonths} onChange={(e) => set('renewMonths', e.target.value, 'renewMonths')} />
            {source('renewMonths')}
          </>}</Field>
        )}
        {renews && (
          <Field label="How long would switching take, in weeks? (optional)" hint="A guess is fine. Ask By counts back from the last day to cancel and tells you when to start.">{(id) => (
            <input id={id} type="number" min={1} max={104} value={f.leadWeeks} onChange={(e) => set('leadWeeks', e.target.value)} />
          )}</Field>
        )}
        {renews && (
          <Field label="Cost of one renewal (optional)">{(id) => <>
            <div className="pair">
              <input id={id} type="number" min={1} step={1} value={f.amount} onChange={(e) => set('amount', e.target.value, 'cost')} />
              <select aria-label="Currency" value={f.currency} onChange={(e) => set('currency', e.target.value, 'cost')}>
                {[...new Set([...CURRENCIES, f.currency])].map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
            {source('cost', false)}
          </>}</Field>
        )}
        {!renews && custom && (
          <Field label="Longest extension, in months (optional)">{(id) => (
            <input id={id} type="number" min={1} max={60} value={f.customMaxMonths} onChange={(e) => set('customMaxMonths', e.target.value)} />
          )}</Field>
        )}
        <Field label="Who is it with? (optional)">{(id) => <input id={id} maxLength={120} value={f.party} onChange={(e) => set('party', e.target.value)} />}</Field>
        <Field label="Where must notice go? (optional)">{(id) => <><input id={id} maxLength={200} placeholder="Email or address from the contract" value={f.noticeTo} onChange={(e) => set('noticeTo', e.target.value, 'noticeTo')} />{source('noticeTo', false)}</>}</Field>
        <Field label="Contract reference (optional)">{(id) => <input id={id} maxLength={80} value={f.reference} onChange={(e) => set('reference', e.target.value)} />}</Field>
      </div>
      <p className="preview" aria-live="polite">{day ?? ''}</p>
      <div>
        {!custom && <Check checked={f.oneTimeUsed} onChange={(v) => set('oneTimeUsed', v)}>The one-time extension has already been used</Check>}
        {!custom && <Check checked={f.oneTimeProhibited} onChange={(v) => set('oneTimeProhibited', v)}>The award does not allow a one-time extension</Check>}
        <Check checked={f.notify} onChange={(v) => set('notify', v)}>Warn in a comment on the linked work item when this needs action, and again 7 days and 1 day before the last day</Check>
        <Check checked={f.shareInSearch} onChange={(v) => set('shareInSearch', v)}>Let everyone on this site find it in Rovo and Search: name, who it is with, dates and status, never the cost</Check>
      </div>
      <ErrorNote>{error}</ErrorNote>
      <div className="buttons">
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save agreement'}</button>
        <button type="button" className="subtle" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
