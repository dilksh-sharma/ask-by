import { events } from '@forge/bridge';
import { useCallback, useEffect, useState } from 'react';
import type { Assessment } from '../src/engine';
import type { AgreementView, Panel } from '../src/shared';
import { api } from './api';
import { Answer, Decide, Fit, Letter, PastWork, NEEDS_LETTER, TryDate, Waiting } from './Detail';
import { ErrorNote, Field, useAction } from './parts';

export function IssuePanel() {
  const [panel, setPanel] = useState<Panel>();
  const [trial, setTrial] = useState<Assessment>();
  const [moved, setMoved] = useState<string>();
  const [choice, setChoice] = useState('');
  const load = useAction();
  const act = useAction();

  const refresh = useCallback(async () => {
    const p = await api.panel();
    setPanel(p);
    setTrial(undefined);
    setChoice((c) => c || p.choices[0]?.id || '');
  }, []);

  useEffect(() => {
    void load.run(refresh);
    // Re-read when Jira says this work item changed, and when the person comes back to the tab.
    const again = () => void refresh().catch(() => {});
    const sub = events.on('JIRA_ISSUE_CHANGED', again);
    const visible = () => { if (!document.hidden) again(); };
    document.addEventListener('visibilitychange', visible);
    return () => {
      document.removeEventListener('visibilitychange', visible);
      void sub.then((s) => s.unsubscribe()).catch(() => {});
    };
  }, []);

  if (!panel) {
    return (
      <main className="panel">
        {load.error
          ? <><ErrorNote>{load.error}</ErrorNote><button type="button" onClick={() => load.run(refresh)}>Try again</button></>
          : <p className="loading">Checking the agreement…</p>}
      </main>
    );
  }

  const { view, canEdit, viaParent, choices } = panel;
  if (!view) {
    return (
      <main className="panel">
        {!choices.length ? <p>This project has no agreements yet. Open Ask By from the Apps menu to add one.</p>
          : !canEdit ? <p>This work item isn't linked to an agreement.</p>
            : (
              <div className="row">
                <Field label="Which agreement depends on this work?">{(id) => (
                  <select id={id} value={choice} onChange={(e) => setChoice(e.target.value)}>
                    {choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                )}</Field>
                <div className="buttons">
                  <button type="button" className="primary" disabled={act.busy}
                    onClick={() => act.run(async () => { await api.linkIssues(choice, [panel.issueId]); await refresh(); })}>{act.busy ? 'Linking…' : 'Link to agreement'}</button>
                </div>
              </div>
            )}
        <ErrorNote>{act.error}</ErrorNote>
      </main>
    );
  }

  const shown = trial ?? view.assessment;
  const request = view.agreement.terms.request;
  const change = (v: AgreementView) => { setTrial(undefined); setMoved(undefined); setPanel({ ...panel, view: v }); };
  return (
    <main className="panel">
      <p className="agreement-name">{view.agreement.name}{viaParent && <span className="hint"> (through {viaParent})</span>}</p>
      <div className={trial ? 'answer is-trial' : 'answer'}><Answer a={shown} clause={view.agreement.clause} requested={request?.kind === 'extend' ? request.newEndDate : undefined} /><PastWork a={shown} /></div>
      <TryDate key={JSON.stringify(view.items)} view={view} issueId={panel.issueId} onTry={setTrial} />
      {moved && <p className="fits moved" role="status">{moved}</p>}
      {canEdit && !trial && <Fit key={`fit ${view.agreement.updatedAt}`} view={view} onChange={change} onMoved={setMoved} />}
      {view.canAdmin && request && <Waiting view={view} onChange={change} />}
      {view.canAdmin && !request && view.agreement.terms.kind === 'renews' && <Decide view={{ ...view, assessment: shown }} onChange={change} />}
      {view.canAdmin && !request && view.agreement.terms.kind === 'ends' && NEEDS_LETTER.includes(shown.status) && (
        <details>
          <summary>Ask for more time</summary>
          <Letter kind="extend" key={shown.projectedFinish} view={{ ...view, assessment: shown }} onChange={change} />
        </details>
      )}
      {canEdit && !viaParent && (
        <button type="button" className="subtle" disabled={act.busy}
          onClick={() => act.run(async () => { await api.unlinkIssue(view.agreement.id, panel.issueId); await refresh(); })}>Unlink from this agreement</button>
      )}
      <ErrorNote>{act.error}</ErrorNote>
    </main>
  );
}
