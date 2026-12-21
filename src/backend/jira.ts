import api, { route, type Route } from '@forge/api';
import { isISODate, type ISODate, type PastItem, type WorkItem } from '../engine';
import type { Project } from '../shared';

/** Whose permissions a call runs with. The UI and Rovo always use 'user'; only background jobs use 'app'. */
export type As = 'user' | 'app';

/** A message that is safe and useful to show to the person. */
export class UserError extends Error {}

export interface JiraIssue extends WorkItem { projectId: string; projectKey: string }

async function call<T>(as: As, path: Route, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const client = as === 'user' ? api.asUser() : api.asApp();
  const res = await client.requestJira(path, {
    method,
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw Object.assign(new Error(`Jira ${method} ${path.value.split('?')[0]} returned ${res.status}: ${text.slice(0, 400)}`), { status: res.status, body: text });
  }
  const text = await res.text(); // setting a property answers with an empty body
  return (text ? JSON.parse(text) : undefined) as T;
}

const chunk = <T>(xs: T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

interface RawIssue {
  id: string;
  key: string;
  fields: {
    summary?: string;
    duedate?: string | null;
    status?: { name?: string; statusCategory?: { key?: string } };
    assignee?: { displayName?: string } | null;
    parent?: { id: string };
    project: { id: string; key: string };
  };
}

const toIssue = (r: RawIssue): JiraIssue => ({
  id: r.id,
  key: r.key,
  summary: r.fields.summary ?? '',
  done: r.fields.status?.statusCategory?.key === 'done',
  projectId: r.fields.project.id,
  projectKey: r.fields.project.key,
  ...(isISODate(r.fields.duedate) ? { dueDate: r.fields.duedate } : {}),
  ...(r.fields.status?.name ? { statusName: r.fields.status.name } : {}),
  ...(r.fields.assignee?.displayName ? { assignee: r.fields.assignee.displayName } : {}),
  ...(r.fields.parent ? { parentId: r.fields.parent.id } : {}),
});

/** Reads issues by id or key. Ones the caller can't see are simply missing from the result. */
export async function getIssues(idsOrKeys: string[], as: As): Promise<JiraIssue[]> {
  const pages = await Promise.all(
    chunk([...new Set(idsOrKeys)], 100).map((ids) =>
      call<{ issues: RawIssue[] }>(as, route`/rest/api/3/issue/bulkfetch`, {
        issueIdsOrKeys: ids,
        fields: ['summary', 'status', 'duedate', 'assignee', 'parent', 'project'],
      }),
    ),
  );
  return pages.flatMap((p) => p.issues.map(toIssue));
}

const MAX_CHILD_PAGES = 5;

/**
 * Direct children of these issues, read as the app so that a child the reader
 * can't open is counted as hidden instead of silently left out.
 */
export async function getChildRefs(parentIds: string[]): Promise<{ refs: { id: string; parentId: string }[]; complete: boolean }> {
  const refs: { id: string; parentId: string }[] = [];
  let complete = true;
  for (const ids of chunk(parentIds.filter((id) => /^\d+$/.test(id)), 50)) {
    let nextPageToken: string | undefined;
    for (let page = 0; ; page++) {
      if (page === MAX_CHILD_PAGES) { complete = false; break; }
      const res = await call<{ issues: { id: string; fields: { parent?: { id: string } } }[]; nextPageToken?: string }>(
        'app', route`/rest/api/3/search/jql`,
        { jql: `parent in (${ids.join(',')})`, fields: ['parent'], maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) },
      );
      for (const i of res.issues) if (i.fields.parent) refs.push({ id: i.id, parentId: i.fields.parent.id });
      nextPageToken = res.nextPageToken;
      if (!nextPageToken) break;
    }
  }
  return { refs, complete };
}

const PAST_ITEMS = 50;

interface DateChange { from: ISODate | undefined; to: ISODate | undefined }

/** Every change made to these items' due dates, oldest first, by issue id. */
async function dueDateChanges(ids: string[], as: As): Promise<Map<string, DateChange[]>> {
  const changes = new Map<string, DateChange[]>();
  const day = (v?: string | null) => (isISODate(v?.slice(0, 10)) ? v!.slice(0, 10) : undefined);
  let nextPageToken: string | undefined;
  do {
    const res = await call<{ issueChangeLogs?: { issueId: string; changeHistories: { items: { fieldId?: string; from?: string | null; to?: string | null }[] }[] }[]; nextPageToken?: string | null }>(
      as, route`/rest/api/3/changelog/bulkfetch`,
      { issueIdsOrKeys: ids, fieldIds: ['duedate'], ...(nextPageToken ? { nextPageToken } : {}) },
    );
    for (const { issueId, changeHistories } of res.issueChangeLogs ?? []) {
      const found = changeHistories.flatMap((h) => h.items.filter((i) => i.fieldId === 'duedate').map((i) => ({ from: day(i.from), to: day(i.to) })));
      changes.set(String(issueId), [...(changes.get(String(issueId)) ?? []), ...found]);
    }
    nextPageToken = res.nextPageToken ?? undefined;
  } while (nextPageToken);
  return changes;
}

/** The first due date an item was ever given. */
const firstDate = (changes: DateChange[] = []): ISODate | undefined =>
  [changes[0]?.from, ...changes.map((c) => c.to)].find((d) => d !== undefined);

/**
 * The last finished work in a project that had a due date, newest first. A date that was pushed
 * back hides a delay, so each item is judged by its first date. One pulled forward is a new plan.
 */
export async function getPast(projectId: string, as: As): Promise<PastItem[]> {
  if (!/^\d+$/.test(projectId)) return [];
  const res = await call<{ issues: { id: string; key: string; fields: { summary?: string; duedate?: string | null; resolutiondate?: string | null; statuscategorychangedate?: string | null } }[] }>(
    as, route`/rest/api/3/search/jql`,
    {
      jql: `project = ${projectId} AND statusCategory = Done AND duedate IS NOT EMPTY ORDER BY statusCategoryChangedDate DESC`,
      fields: ['summary', 'duedate', 'resolutiondate', 'statuscategorychangedate'], maxResults: PAST_ITEMS,
    },
  );
  let changes = new Map<string, DateChange[]>();
  try {
    if (res.issues.length) changes = await dueDateChanges(res.issues.map((i) => i.id), as);
  } catch (e) {
    console.error(`Could not read moved due dates in project ${projectId}`, e); // go by the dates Jira shows now
  }
  return res.issues.flatMap(({ id, key, fields: f }) => {
    // Some workflows never set a resolution, so fall back to the day it moved to Done.
    const finished = (f.resolutiondate ?? f.statuscategorychangedate ?? '').slice(0, 10);
    if (!isISODate(f.duedate) || !isISODate(finished)) return [];
    const first = firstDate(changes.get(id));
    const pushedBack = first !== undefined && first < f.duedate;
    return [{ key, summary: f.summary ?? '', due: pushedBack ? first : f.duedate, finished, ...(pushedBack ? { movedTo: f.duedate } : {}) }];
  });
}

export interface ProjectAccess { browse: boolean; edit: boolean; admin: boolean }

export async function projectAccess(projectId: string): Promise<ProjectAccess> {
  const res = await call<{ permissions: Record<string, { havePermission: boolean }> }>(
    'user', route`/rest/api/3/mypermissions?projectId=${projectId}&permissions=${'BROWSE_PROJECTS,EDIT_ISSUES,ADMINISTER_PROJECTS'}`,
  );
  const has = (k: string) => res.permissions[k]?.havePermission === true;
  return { browse: has('BROWSE_PROJECTS'), edit: has('EDIT_ISSUES'), admin: has('ADMINISTER_PROJECTS') };
}

type Permission = 'BROWSE_PROJECTS' | 'ADMINISTER_PROJECTS' | 'CREATE_ISSUES' | 'EDIT_ISSUES' | 'SCHEDULE_ISSUES' | 'TRANSITION_ISSUES' | 'DELETE_ISSUES';

/** Ids of every project where the user holds all of these permissions. */
export async function projectsWith(...permissions: Permission[]): Promise<Set<string>> {
  const res = await call<{ projects: { id: number | string }[] }>('user', route`/rest/api/3/permissions/project`, { permissions });
  return new Set(res.projects.map((p) => String(p.id)));
}

/** Projects this person can administer, for the "new agreement" form. */
export async function adminProjects(): Promise<Project[]> {
  const [res, admin, samples] = await Promise.all([
    call<{ values: (Project & { projectTypeKey?: string })[] }>('user', route`/rest/api/3/project/search?action=edit&maxResults=100&orderBy=name`),
    projectsWith('ADMINISTER_PROJECTS'),
    projectsWith('ADMINISTER_PROJECTS', 'CREATE_ISSUES', 'EDIT_ISSUES', 'SCHEDULE_ISSUES', 'TRANSITION_ISSUES', 'DELETE_ISSUES'),
  ]);
  // For a site admin, this search also lists projects they don't administer.
  return res.values.filter((p) => admin.has(String(p.id))).map(({ id, key, name, projectTypeKey }) =>
    ({ id, key, name, ...(projectTypeKey ? { type: projectTypeKey } : {}), ...(samples.has(String(id)) ? { samples: true } : {}) }));
}

export async function getProject(projectId: string): Promise<Project> {
  const p = await call<Project>('user', route`/rest/api/3/project/${projectId}`);
  return { id: String(p.id), key: p.key, name: p.name };
}

export async function addComment(issueId: string, paragraphs: string[]): Promise<void> {
  await call('app', route`/rest/api/3/issue/${issueId}/comment`, {
    body: { type: 'doc', version: 1, content: paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) },
  });
}

// Jira indexes this property, so it can be searched. See jira:entityProperty in manifest.yml.
export async function setProperty(issueId: string, value: unknown): Promise<void> {
  await call('app', route`/rest/api/3/issue/${issueId}/properties/ask-by`, value, 'PUT');
}

export async function clearProperty(issueId: string): Promise<void> {
  try {
    await call('app', route`/rest/api/3/issue/${issueId}/properties/ask-by`, undefined, 'DELETE');
  } catch (e) {
    if ((e as { status?: number }).status !== 404) throw e;
  }
}

export const siteUrl = async (): Promise<string> =>
  (await call<{ baseUrl: string }>('app', route`/rest/api/3/serverInfo`)).baseUrl;

// --- used only by the demo loader ---

export async function taskTypeId(projectId: string): Promise<string> {
  const res = await call<{ issueTypes: { id: string; name: string; subtask: boolean; hierarchyLevel?: number }[] }>(
    'user', route`/rest/api/3/issue/createmeta/${projectId}/issuetypes`,
  );
  const usable = res.issueTypes.filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  const pick = usable.find((t) => t.name === 'Task') ?? usable[0];
  if (!pick) throw new UserError('This project has no issue type the demo can use. Pick another project.');
  return pick.id;
}

export async function createIssues(projectId: string, typeId: string, specs: { summary: string; dueDate?: string }[]): Promise<string[]> {
  try {
    const res = await call<{ issues: { id: string }[] }>('user', route`/rest/api/3/issue/bulk`, {
      issueUpdates: specs.map((s) => ({
        fields: { project: { id: projectId }, issuetype: { id: typeId }, summary: s.summary, ...(s.dueDate ? { duedate: s.dueDate } : {}) },
      })),
    });
    return res.issues.map((i) => i.id);
  } catch (e) {
    if (String((e as { body?: string }).body).includes('duedate'))
      throw new UserError('This project doesn\'t have the "Due date" field on its work items. Add it in project settings, or pick another project.');
    throw e;
  }
}

/** The day Jira says it is, in the time zone it uses for this person. Theirs in the browser can be a day off. */
export async function dayCreated(issueId: string): Promise<ISODate | undefined> {
  const { fields } = await call<{ fields: { created?: string } }>('user', route`/rest/api/3/issue/${issueId}?fields=created`);
  const day = fields.created?.slice(0, 10);
  return isISODate(day) ? day : undefined;
}

export async function setDueDate(issueId: string, dueDate: string): Promise<void> {
  await call('user', route`/rest/api/3/issue/${issueId}`, { fields: { duedate: dueDate } }, 'PUT');
}

/** Moves an issue to any status in the Done category. Does nothing if the workflow has no such step. */
export async function finishIssue(issueId: string): Promise<void> {
  const res = await call<{ transitions: { id: string; to: { statusCategory: { key: string } } }[] }>('user', route`/rest/api/3/issue/${issueId}/transitions`);
  const t = res.transitions.find((x) => x.to.statusCategory.key === 'done');
  if (t) await call('user', route`/rest/api/3/issue/${issueId}/transitions`, { transition: { id: t.id } });
}

export async function deleteIssue(issueId: string): Promise<void> {
  try {
    await call('user', route`/rest/api/3/issue/${issueId}`, undefined, 'DELETE');
  } catch (e) {
    if ((e as { status?: number }).status !== 404) throw e;
  }
}
