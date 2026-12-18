import { useId, useState, type ReactNode } from 'react';
import type { Assessment, Status } from '../src/engine';

const ICON = {
  cross: 'M7 7l6 6M13 7l-6 6', alert: 'M10 5.5v5.5M10 14v.01', tick: 'M6.5 10.5l2.4 2.4 4.8-5.4',
  ask: 'M7.8 8a2.2 2.2 0 1 1 3.2 2c-.7.4-1 .8-1 1.5M10 14v.01', clock: 'M10 6v4l3 2', dash: 'M6.5 10h7',
};
type Look = { label: string; tone: 'bad' | 'warn' | 'good' | 'info' | 'quiet'; icon: keyof typeof ICON };

const STATUS: Record<Status, Look> = {
  gap: { label: 'Stops too early', tone: 'bad', icon: 'cross' },
  'too-late': { label: 'Too late to ask', tone: 'bad', icon: 'cross' },
  ended: { label: 'Ended', tone: 'bad', icon: 'cross' },
  'ask-now': { label: 'Ask for more time', tone: 'warn', icon: 'alert' },
  decide: { label: 'Decide now', tone: 'warn', icon: 'alert' },
  'start-now': { label: 'Time to start', tone: 'warn', icon: 'clock' },
  unclear: { label: "Can't tell yet", tone: 'quiet', icon: 'ask' },
  requested: { label: 'Waiting for an answer', tone: 'info', icon: 'clock' },
  'at-risk': { label: 'Likely to finish late', tone: 'warn', icon: 'clock' },
  'on-track': { label: 'Work fits', tone: 'good', icon: 'tick' },
  done: { label: 'Work finished', tone: 'good', icon: 'tick' },
  kept: { label: 'Keeping it', tone: 'good', icon: 'tick' },
  closed: { label: 'Cancelled', tone: 'quiet', icon: 'tick' },
  'no-work': { label: 'No work linked', tone: 'quiet', icon: 'dash' },
};
const RENEWS: Partial<Record<Status, Look>> = {
  'too-late': { label: 'Too late to cancel', tone: 'bad', icon: 'cross' },
  'ask-now': { label: "Work won't finish in time", tone: 'warn', icon: 'alert' },
  ended: { label: 'Renewal date passed', tone: 'warn', icon: 'alert' },
};

export function StatusTag({ a }: { a: Assessment }) {
  const s = (a.kind === 'renews' && RENEWS[a.status]) || STATUS[a.status];
  return (
    <span className={`status tone-${s.tone}`}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.5" /><path d={ICON[s.icon]} /></svg>
      {s.label}
    </span>
  );
}

/** Runs an async action once at a time and keeps its error next to the button that caused it. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async (f: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

export const ErrorNote = ({ children }: { children?: ReactNode }) => (children ? <p className="error" role="alert">{children}</p> : null);

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

export const Check = ({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) => (
  <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>
);

/** Asks once more in place, because browser dialogs are blocked inside Jira. */
export function ConfirmButton({ label, confirm, busy, onConfirm, main }: { label: string; confirm: string; busy: boolean; onConfirm: () => void; /** A main step, not a deletion. */ main?: boolean }) {
  const [armed, setArmed] = useState(false);
  if (!armed) return <button type="button" className={main ? undefined : 'subtle'} disabled={busy} onClick={() => setArmed(true)}>{label}</button>;
  return (
    <span className="confirm">
      <button type="button" className={main ? 'primary' : 'danger'} disabled={busy} onClick={onConfirm}>{busy ? 'Working…' : confirm}</button>
      <button type="button" className="subtle" disabled={busy} onClick={() => setArmed(false)}>Cancel</button>
    </span>
  );
}
