import { kvs, WhereConditions } from '@forge/kvs';
import type { Agreement } from '../shared';
import type { Status } from '../engine';

// Keys:  agreement:<agreementId>   the agreement
//        link:<issueId>    the agreement an issue belongs to (one at most)
//        alert:<agreementId>   what we last told people, so nobody is told twice
//        conn:<id>         Teamwork Graph connections to publish to

async function listByPrefix<T>(prefix: string): Promise<{ key: string; value: T }[]> {
  const out: { key: string; value: T }[] = [];
  let cursor: string | undefined;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany<T>();
    out.push(...page.results.map((r) => ({ key: r.key, value: r.value })));
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

export const listAgreements = async (): Promise<Agreement[]> => (await listByPrefix<Agreement>('agreement:')).map((r) => r.value);
export const getAgreement = (id: string) => kvs.get<Agreement>(`agreement:${id}`);
export const getLink = (issueId: string) => kvs.get<string>(`link:${issueId}`);

// Last write wins. Two people editing the same agreement in the same second is the known gap.
export const putAgreement = (g: Agreement) => kvs.set(`agreement:${g.id}`, g);

/** Saves the agreement and its issue links together, 24 links per transaction (the limit is 25 operations). */
export async function putLinks(g: Agreement, add: string[], remove: string[]): Promise<void> {
  const ops = [...add.map((id) => ({ id, on: true })), ...remove.map((id) => ({ id, on: false }))];
  for (let i = 0; i < Math.max(ops.length, 1); i += 24) {
    let tx = kvs.transact().set(`agreement:${g.id}`, g);
    for (const op of ops.slice(i, i + 24)) tx = op.on ? tx.set(`link:${op.id}`, g.id) : tx.delete(`link:${op.id}`);
    await tx.execute();
  }
}

export async function deleteAgreement(g: Agreement): Promise<void> {
  for (let i = 0; i < g.issueIds.length; i += 25) {
    let tx = kvs.transact();
    for (const id of g.issueIds.slice(i, i + 25)) tx = tx.delete(`link:${id}`);
    await tx.execute();
  }
  await kvs.delete(`alert:${g.id}`);
  await kvs.delete(`agreement:${g.id}`);
}

export interface AlertState { status: Status; askBy: string; remindedAt?: number; said?: { status: Status; askBy: string; on: string; issueId?: string } }
export const getAlert = (id: string) => kvs.get<AlertState>(`alert:${id}`);
export const putAlert = (id: string, a: AlertState) => kvs.set(`alert:${id}`, a);

export const listConnections = async (): Promise<string[]> => (await listByPrefix<string>('conn:')).map((r) => r.value);
export const putConnection = (id: string) => kvs.set(`conn:${encodeURIComponent(id).replace(/%/g, '_')}`, id);
export const deleteConnection = (id: string) => kvs.delete(`conn:${encodeURIComponent(id).replace(/%/g, '_')}`);
