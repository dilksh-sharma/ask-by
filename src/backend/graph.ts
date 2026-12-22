import { getAppContext } from '@forge/api';
import { graph, types } from '@forge/teamwork-graph';
import { formatLong, type Assessment } from '../engine';
import type { Agreement } from '../shared';
import { siteUrl } from './jira';
import { deleteConnection, listConnections, listAgreements, putConnection } from './store';
import { loadAgreements } from './views';

const OBJECT_TYPE = 'atlassian:document';

/**
 * What Rovo and Search can read about an agreement. Only agreements whose owner turned
 * sharing on get here, without the cost: everyone on the site can see it. The linked work
 * items go only as Jira ids, so Rovo can connect the agreement and its work, and Jira
 * still decides who may see each work item.
 */
export function toDocument(g: Agreement, a: Assessment, pageUrl: string, now: number): types.DocumentObject {
  const text = [
    `Agreement: ${g.name}`,
    g.reference && `Reference: ${g.reference}`,
    g.party && `With: ${g.party}`,
    `${a.kind === 'renews' ? 'Renews by itself on' : 'Ends on'}: ${formatLong(g.terms.endDate)}`,
    `Notice needed: ${a.route.noticeText}`,
    `${a.kind === 'renews' ? 'Last day to cancel' : 'Last day to ask for more time'}: ${formatLong(a.askBy)}`,
    `Status: ${a.headline}`,
    `Jira project: ${g.projectKey}`,
  ].filter(Boolean).join('\n');
  return {
    schemaVersion: '2.0',
    id: g.id,
    updateSequenceNumber: now,
    displayName: g.name,
    description: a.headline,
    url: pageUrl,
    createdAt: g.createdAt,
    lastUpdatedAt: new Date(now).toISOString(),
    permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
    'atlassian:document': {
      // No iconUrl: Teamwork Graph accepts only web addresses there, and the connector's own icon is used instead.
      type: { category: 'DOCUMENT', mimeType: 'text/plain' },
      content: { mimeType: 'text/plain', text },
      labels: ['agreement', a.kind === 'renews' ? 'renewal' : 'end date'],
    },
    ...(g.issueIds.length && {
      associations: {
        updateSequenceNumber: now,
        lastUpdatedAt: new Date(now).toISOString(),
        set: [{ associationType: 'issueIdOrKeys', values: g.issueIds.slice(0, 500) }],
      },
    }),
  };
}

async function pageUrl(): Promise<string> {
  const { appAri, environmentAri } = getAppContext();
  return `${await siteUrl()}/jira/apps/${appAri.appId}/${environmentAri.environmentId}`;
}

async function sendOnce(connectionId: string, objects: types.DocumentObject[]): Promise<boolean> {
  const res = await graph.setObjects({ objects, connectionId });
  const rejected = res.results?.rejected ?? [];
  if (res.success && !rejected.length) {
    console.log(`Sent ${objects.length} shared agreements to Teamwork Graph`);
    return true;
  }
  console.error('Teamwork Graph rejected agreements', { error: res.error, rejected: JSON.stringify(rejected).slice(0, 1000) });
  return false;
}

async function send(connectionIds: string[], docs: types.DocumentObject[]): Promise<void> {
  for (const connectionId of connectionIds)
    for (let i = 0; i < docs.length; i += 100) {
      const batch = docs.slice(i, i + 100);
      // The links to work items are extra. If Teamwork Graph refuses them, the agreements still go to search.
      if (!(await sendOnce(connectionId, batch)) && batch.some((d) => d.associations))
        await sendOnce(connectionId, batch.map(({ associations: _, ...d }) => d));
    }
}

/** Brings Teamwork Graph in line with one saved agreement. A failure here never blocks the save. */
export async function publish(g: Agreement, a: Assessment): Promise<void> {
  try {
    const ids = await listConnections();
    if (!ids.length) return;
    if (g.shareInSearch) await send(ids, [toDocument(g, a, await pageUrl(), Date.now())]);
    else await unpublish(g.id, ids);
  } catch (e) {
    console.error('Could not update Teamwork Graph', e);
  }
}

export async function unpublish(agreementId: string, connectionIds?: string[]): Promise<void> {
  try {
    for (const connectionId of connectionIds ?? (await listConnections()))
      await graph.deleteObjectsByExternalId({ objectType: OBJECT_TYPE, externalIds: [agreementId], connectionId });
  } catch (e) {
    console.error('Could not remove agreement from Teamwork Graph', e);
  }
}

/** Sends every shared agreement to one connection, or to all of them. */
export async function publishAll(today: string, connectionIds?: string[]): Promise<void> {
  const ids = connectionIds ?? (await listConnections());
  const shared = (await listAgreements()).filter((g) => g.shareInSearch);
  if (!ids.length || !shared.length) return;
  const loaded = await loadAgreements(shared, today, 'app');
  const url = await pageUrl();
  const now = Date.now();
  await send(ids, shared.map((g) => toDocument(g, loaded.get(g.id)!.assessment, url, now)));
}

interface ConnectionChange { action: 'CREATED' | 'UPDATED' | 'DELETED'; connectionId: string }

/** An admin connected, changed or removed the connector. On delete Atlassian clears the data itself. */
export async function onConnectionChange(request: ConnectionChange | { body: ConnectionChange }) {
  const { action, connectionId } = 'body' in request ? request.body : request;
  if (action === 'DELETED') await deleteConnection(connectionId);
  else {
    await putConnection(connectionId);
    await publishAll(new Date().toISOString().slice(0, 10), [connectionId]);
  }
  return { success: true };
}
