import { invoke, view } from '@forge/bridge';
import type { AgreementInput, AgreementView, Decision, Ledger, Outcome, Panel } from '../src/shared';

export const context = view.getContext();

async function call<T>(key: string, payload: Record<string, unknown> = {}): Promise<T> {
  const tz = (await context).timezone;
  const res = (await invoke(key, { ...payload, tz })) as { data?: T; error?: string };
  if (res.error) throw new Error(res.error);
  return res.data as T;
}

export const api = {
  ledger: () => call<Ledger>('ledger'),
  panel: () => call<Panel>('panel'),
  saveAgreement: (agreement: AgreementInput) => call<AgreementView>('saveAgreement', { agreement }),
  deleteAgreement: (id: string) => call<null>('deleteAgreement', { id }),
  linkIssues: (id: string, issues: string[]) => call<AgreementView>('linkIssues', { id, issues }),
  unlinkIssue: (id: string, issueId: string) => call<AgreementView>('unlinkIssue', { id, issueId }),
  moveDates: (id: string, moves: { id: string; from: string; to: string }[]) => call<AgreementView>('moveDates', { id, moves }),
  recordRequest: (id: string, r: { kind: 'cancel' | 'extend'; newEndDate?: string; needsFunds?: boolean; changesScope?: boolean }) => call<AgreementView>('recordRequest', { id, ...r }),
  resolveRequest: (id: string, outcome: Outcome, newEndDate?: string) =>
    call<AgreementView>('resolveRequest', { id, outcome, ...(newEndDate ? { newEndDate } : {}) }),
  decide: (id: string, decision: Decision) => call<AgreementView>('decide', { id, decision }),
  loadDemo: (projectId: string) => call<null>('loadDemo', { projectId }),
  removeDemo: (projectId: string) => call<null>('removeDemo', { projectId }),
};
