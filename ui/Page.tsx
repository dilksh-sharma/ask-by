import { router } from '@forge/bridge';
import { useCallback, useEffect, useRef, useState } from 'react';
import { byUrgency, formatLong, formatMoney, formatShort, plural } from '../src/engine';
import type { AgreementView, Ledger } from '../src/shared';
import { api } from './api';
import { Detail } from './Detail';
import { AgreementForm } from './AgreementForm';
import { ConfirmButton, ErrorNote, Field, StatusTag, useAction } from './parts';
import { Axis, Key, Runway, domainOf } from './Runway';

/** What will be charged if nobody says anything, for the renewals that can still be stopped. */
function atStake(list: AgreementView[]): string {
  const sums = new Map<string, number>();
  for (const { agreement: { terms }, assessment: a } of list)
    if (terms.cost && a.daysToAskBy >= 0 && !terms.keep && terms.request?.kind !== 'cancel')
      sums.set(terms.cost.currency, (sums.get(terms.cost.currency) ?? 0) + terms.cost.amount);
  return [...sums].map(([currency, amount]) => formatMoney({ amount, currency })).join(' and ');
}

/** A few plain sentences: what to do next across every agreement. Expects the list sorted by urgency. */
function summary(list: AgreementView[]): string {
  const of = (...s: string[]) => list.filter((g) => s.includes(g.assessment.status));
  const act = of('ask-now', 'decide', 'at-risk').sort((x, y) => x.assessment.askBy.localeCompare(y.assessment.askBy));
  const late = of('too-late', 'gap');
  const money = atStake(list);
  const parts: string[] = [];
  if (act[0]) parts.push(`${plural(act.length, 'agreement')} ${act.length === 1 ? 'needs' : 'need'} action. The next last day is ${formatLong(act[0].assessment.askBy)}.`);
  const start = of('start-now').length;
  if (start) parts.push(`Work on ${plural(start, 'agreement')} has to start soon.`);
  if (late.length) parts.push(`${plural(late.length, 'agreement')} ${late.length === 1 ? 'needs a call' : 'need a call'} to the other side.`);
  if (!parts.length) parts.push(of('unclear').length ? "Nothing is known to be late, but some work can't be checked." : 'Nothing needs action today.');
  if (money) parts.push(`If nobody speaks up, ${money} renews by itself.`);
  return parts.join(' ');
}

const askedFor = ({ agreement: { terms: { request } } }: AgreementView) => (request?.kind === 'extend' ? request.newEndDate : undefined);

const daysText = ({ assessment: a }: AgreementView) =>
  a.daysToAskBy > 0 ? `${plural(a.daysToAskBy, 'day')} left` : a.daysToAskBy === 0 ? 'Today' : `${plural(-a.daysToAskBy, 'day')} ago`;

const NEEDS_WORK = 'askByStatus in ("late", "likely-late", "too-late", "start-now", "decide") AND statusCategory != Done ORDER BY duedate';

/** Contracts usually live with these teams, so suggest one of theirs. */
const CONTRACT_TEAM = /legal|contract|procure|purchas|vendor|supplier|finance|operations/i;

function DemoLoader({ ledger, onDone }: { ledger: Ledger; onDone: () => Promise<void> }) {
  const projects = ledger.projects.filter((p) => p.samples);
  const business = projects.filter((p) => p.type === 'business');
  const [projectId, setProject] = useState((business.find((p) => CONTRACT_TEAM.test(p.name)) ?? business[0] ?? projects.find((p) => p.type === 'software') ?? projects[0])?.id ?? '');
  const { busy, error, run } = useAction();
  if (!projects.length) return <p className="hint">To load the samples, you need to be an admin of a project where you can also delete work items.</p>;
  return (
    <div>
      <div className="row">
        <Field label="Put sample agreements in" hint="Creates 5 made-up agreements and 19 work items, 11 of them finished. One button removes them all.">{(id) => (
          <select id={id} value={projectId} onChange={(e) => setProject(e.target.value)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.key})</option>)}
          </select>
        )}</Field>
        <div className="buttons">
          <button type="button" disabled={busy || !projectId} onClick={() => run(async () => { await api.loadDemo(projectId); await onDone(); })}>
            {busy ? 'Loading…' : 'Load sample agreements'}
          </button>
        </div>
      </div>
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}

const TOUR_CLOSED = 'ask-by-tour-closed';
const tourClosed = () => { try { return localStorage.getItem(TOUR_CLOSED) === '1'; } catch { return false; } };

/** A short walk through the samples, for someone seeing Ask By for the first time. */
function Tour({ agreements, onOpen }: { agreements: AgreementView[]; onOpen: (id: string) => void }) {
  const [closed, setClosed] = useState(tourClosed);
  const helpdesk = agreements.find((g) => g.agreement.reference === 'DEMO-2231' && g.agreement.demoIssueIds);
  if (closed || !helpdesk) return null;
  const key = helpdesk.assessment.driver?.key;
  const close = () => { setClosed(true); try { localStorage.setItem(TOUR_CLOSED, '1'); } catch { /* the box comes back next time */ } };
  return (
    <section className="tour" aria-label="Try the samples">
      <div className="tour-head">
        <h2>Try the samples in three steps</h2>
        <button type="button" className="subtle" onClick={close}>Hide</button>
      </div>
      <ol>
        <li><button type="button" className="link" onClick={() => onOpen(helpdesk.agreement.id)}>Open Helpdesk software</button>. Its Jira dates fit, but this project's past work usually ran late, and three items only look on time because their due dates were moved. Open <i>How past work went</i> to see each one.</li>
        <li>Under <i>Make it fit</i>, see which dates have to move and how likely the new plan is to hold. Nothing changes in Jira until you click.</li>
        <li>Open <b>Ask Rovo</b>, choose the <b>Ask By</b> agent and ask <i>Will the helpdesk work be done in time?</i>{key ? <> Or open {key} in Jira and choose <b>Ask By</b> from its apps button.</> : null}</li>
      </ol>
    </section>
  );
}

export function Page() {
  const [ledger, setLedger] = useState<Ledger>();
  const [openId, setOpenId] = useState<string>();
  const [form, setForm] = useState<string>(); // 'new', or the id of the agreement being edited
  const load = useAction();
  const demo = useAction();

  // Counts what was shown, so an answer that was on its way when the person changed something is dropped.
  const shown = useRef(0);
  const show = useCallback((l: Ledger | ((l?: Ledger) => Ledger | undefined)) => { shown.current++; setLedger(l); }, []);
  const refresh = useCallback(async () => show(await api.ledger()), []);
  useEffect(() => {
    void load.run(refresh);
    // The Rovo chat sits beside this page and can change the same work, so read again when the person comes back from it.
    let last = Date.now();
    const again = async () => {
      if (document.hidden || Date.now() - last < 5000) return;
      last = Date.now();
      const before = shown.current;
      const l = await api.ledger();
      if (before && before === shown.current) show(l);
    };
    const back = () => void again().catch(() => {});
    const root = document.documentElement;
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    root.addEventListener('mouseenter', back);
    return () => {
      window.removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', back);
      root.removeEventListener('mouseenter', back);
    };
  }, []);

  if (!ledger) {
    return (
      <main>
        {load.error
          ? <><ErrorNote>{load.error}</ErrorNote><button type="button" onClick={() => load.run(refresh)}>Try again</button></>
          : <p className="loading">Reading agreements and Jira dates…</p>}
      </main>
    );
  }

  const agreements = [...ledger.agreements].sort((x, y) => byUrgency(x.assessment, y.assessment));
  const first = agreements[0];
  const domain = first && domainOf(agreements.map((g) => g.assessment), agreements.flatMap((g) => askedFor(g) ?? []));
  const demoProjects = [...new Set(agreements.filter((g) => g.agreement.demoIssueIds && g.canAdmin).map((g) => g.agreement.projectId))];
  const put = (v: AgreementView) => show((l) => l && { ...l, agreements: [...l.agreements.filter((g) => g.agreement.id !== v.agreement.id), v] });
  const toggle = (id: string) => setOpenId(openId === id ? undefined : id);

  return (
    <main>
      <header>
        <div>
          <h1>Your agreements</h1>
          <p className="lede">{first ? summary(agreements) : 'Contracts renew and projects end on a date. The last day you can do something about it comes earlier. See that day, and whether your Jira work will be done by then.'}</p>
        </div>
        {ledger.projects.length > 0 && !form && <button type="button" className={first ? undefined : 'primary'} onClick={() => setForm('new')}>Add an agreement</button>}
      </header>

      {form && (
        <AgreementForm key={form} agreement={agreements.find((g) => g.agreement.id === form)?.agreement} projects={ledger.projects} onCancel={() => setForm(undefined)}
          onSaved={(v) => { put(v); setForm(undefined); setOpenId(v.agreement.id); }} />
      )}

      {!first && !form && (
        <div className="empty">
          <p>No agreements yet. Add your next contract renewal, or load sample agreements to see how it works.</p>
          {ledger.projects.length ? <DemoLoader ledger={ledger} onDone={refresh} /> : <p className="hint">You need to be a project admin to add an agreement.</p>}
        </div>
      )}

      {first && !form && <Tour agreements={agreements} onOpen={(id) => setOpenId(id)} />}

      {first && domain && (
        <div className="board">
          <Key />
          <div className="board-head"><span /><Axis domain={domain} today={first.assessment.today} /><span>Last day to act</span></div>
          <ul className="agreements">
            {agreements.map((v) => {
              const { agreement, assessment: a } = v;
              const open = openId === agreement.id;
              return (
                <li key={agreement.id}>
                  <div className="agreement-row" onClick={() => toggle(agreement.id)}>
                    <div className="who">
                      <button type="button" className="name" aria-expanded={open} onClick={(e) => { e.stopPropagation(); toggle(agreement.id); }}>{agreement.name}</button>
                      <StatusTag a={a} />
                    </div>
                    <Runway a={a} domain={domain} requested={askedFor(v)} />
                    <div className="when"><b>{formatShort(a.askBy)}</b><span>{daysText(v)}</span></div>
                  </div>
                  {open && (
                    <Detail view={v} onChange={put} onEdit={() => { setForm(agreement.id); window.scrollTo({ top: 0 }); }}
                      onDeleted={() => { setOpenId(undefined); void load.run(refresh); }} />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <ErrorNote>{load.error}</ErrorNote>

      {first && (
        <footer>
          <button type="button" className="subtle" onClick={() => void router.open(`/issues/?jql=${encodeURIComponent(NEEDS_WORK)}`)}>Show the work that needs action in Jira</button>
          {demoProjects.length > 0 && <>
          <ConfirmButton label="Remove sample agreements" confirm="Delete sample agreements and their work items" busy={demo.busy}
            onConfirm={() => demo.run(async () => {
              for (const p of demoProjects) await api.removeDemo(p);
              setOpenId(undefined);
              await refresh();
            })} />
          <ErrorNote>{demo.error}</ErrorNote></>}
        </footer>
      )}
    </main>
  );
}
