// Stand-ins for Jira and Forge storage, used by the tests and the local preview.
// The backend code under test is the real one; only these edges are replaced.
import type { Agreement } from '../src/shared';

export interface FakeIssue { id: string; key: string; projectId: string; summary: string; done: boolean; finished?: string; dueDate?: string; dateChanges?: { from: string | null; to: string | null }[]; parentId?: string; restricted?: boolean; locked?: boolean }

export const state = {
  issues: new Map<string, FakeIssue>(),
  projects: [
    { id: '10000', key: 'LAB', name: 'Team space' },
    { id: '10001', key: 'OPS', name: 'Operations' },
  ],
  access: { browse: new Set(['10000', '10001']), edit: new Set(['10000', '10001']), admin: new Set(['10000', '10001']), delete: new Set(['10000', '10001']) },
  comments: [] as { issueId: string; text: string }[],
  store: new Map<string, unknown>(),
  published: new Map<string, unknown>(),
  nextId: 100,
  dueDateOnScreen: true,
  searchFails: false,
  /** The day it is for Jira, when that differs from the browser. */
  jiraDay: undefined as string | undefined,
  changelogFails: false,
  propertyFails: false,
  refuseAssociations: false,
  /** The searchable property on each issue. */
  marks: new Map<string, { status: string; lastDay: string; agreement: string }>(),
};

export function reset() {
  state.issues.clear(); state.store.clear(); state.published.clear(); state.comments.length = 0;
  state.nextId = 100; state.dueDateOnScreen = true; state.searchFails = false; state.jiraDay = undefined; state.changelogFails = false; state.propertyFails = false; state.refuseAssociations = false; state.marks.clear();
  for (const k of ['browse', 'edit', 'admin', 'delete'] as const) state.access[k] = new Set(['10000', '10001']);
}

export function addIssue(over: Partial<FakeIssue> = {}): FakeIssue {
  const id = String(++state.nextId);
  const projectId = over.projectId ?? '10000';
  const key = `${state.projects.find((p) => p.id === projectId)!.key}-${state.nextId - 100}`;
  const issue = { id, key, projectId, summary: `Task ${key}`, done: false, ...over };
  state.issues.set(id, issue);
  return issue;
}

export const agreements = () => [...state.store].filter(([k]) => k.startsWith('agreement:')).map(([, v]) => v as Agreement);

const reply = (status: number, body?: unknown) => ({
  ok: status < 400, status, json: async () => structuredClone(body), text: async () => JSON.stringify(body ?? ''),
});

function jira(as: 'user' | 'app', path: string, init: { method?: string; body?: string } = {}) {
  const url = new URL(path, 'http://jira.test');
  const p = url.pathname.replace('/rest/api/3/', '');
  const body = init.body ? JSON.parse(init.body) : {};
  const sees = (i: FakeIssue) => as === 'app' || (!i.restricted && state.access.browse.has(i.projectId));
  const raw = (i: FakeIssue) => {
    const project = state.projects.find((x) => x.id === i.projectId)!;
    return {
      id: i.id, key: i.key,
      fields: {
        summary: i.summary, duedate: i.dueDate ?? null, assignee: null, project: { id: project.id, key: project.key },
        status: { name: i.done ? 'Done' : 'To Do', statusCategory: { key: i.done ? 'done' : 'new' } },
        ...(i.parentId ? { parent: { id: i.parentId } } : {}),
      },
    };
  };
  const all = [...state.issues.values()];

  if (p === 'issue/bulkfetch')
    return reply(200, { issues: all.filter((i) => sees(i) && (body.issueIdsOrKeys.includes(i.id) || body.issueIdsOrKeys.includes(i.key))).map(raw) });
  if (p === 'search/jql') {
    const project = /^project = (\d+) AND statusCategory = Done AND duedate IS NOT EMPTY/.exec(body.jql)?.[1];
    if (project) {
      if (state.searchFails) return reply(500, {});
      return reply(200, { issues: all.filter((i) => sees(i) && i.projectId === project && i.done && i.dueDate)
        .map((i) => ({ id: i.id, key: i.key, fields: { summary: i.summary, duedate: i.dueDate, resolutiondate: null, statuscategorychangedate: `${i.finished ?? new Date().toISOString().slice(0, 10)}T09:00:00.000+0000` } })) });
    }
    const ids = /parent in \(([\d,]+)\)/.exec(body.jql)?.[1]?.split(',');
    if (!ids) return reply(400, { errorMessages: [`bad jql ${body.jql}`] });
    return reply(200, { issues: all.filter((i) => sees(i) && i.parentId && ids.includes(i.parentId)).map(raw) });
  }
  if (p === 'changelog/bulkfetch') {
    if (state.changelogFails) return reply(500, {});
    // One issue per page, so paging is always exercised.
    const hits = all.filter((i) => sees(i) && i.dateChanges?.length && body.issueIdsOrKeys.includes(i.id));
    const at = Number(body.nextPageToken ?? 0);
    return reply(200, {
      issueChangeLogs: hits.slice(at, at + 1).map((i) => ({ issueId: i.id, changeHistories: i.dateChanges!.map((c) => ({ items: [{ fieldId: 'duedate', ...c }] })) })),
      ...(at + 1 < hits.length ? { nextPageToken: String(at + 1) } : {}),
    });
  }
  if (p === 'mypermissions') {
    const id = url.searchParams.get('projectId')!;
    const has = (s: Set<string>) => ({ havePermission: s.has(id) });
    return reply(200, { permissions: { BROWSE_PROJECTS: has(state.access.browse), EDIT_ISSUES: has(state.access.edit), ADMINISTER_PROJECTS: has(state.access.admin) } });
  }
  if (p === 'permissions/project')
  {
    const need = (n: string) => ({ BROWSE_PROJECTS: state.access.browse, ADMINISTER_PROJECTS: state.access.admin, DELETE_ISSUES: state.access.delete }[n] ?? state.access.edit);
    return reply(200, { projects: state.projects.filter((x) => body.permissions.every((n: string) => need(n).has(x.id))).map((x) => ({ id: Number(x.id) })) });
  }
  // As in Jira, a site admin finds every project here, even ones they don't administer.
  if (p === 'project/search') return reply(200, { values: state.projects });
  if (p.startsWith('project/')) return reply(200, state.projects.find((x) => x.id === p.split('/')[1]));
  if (p === 'serverInfo') return reply(200, { baseUrl: 'https://example.atlassian.net' });
  if (/^issue\/createmeta\/\d+\/issuetypes$/.test(p)) return reply(200, { issueTypes: [{ id: '1', name: 'Epic', subtask: false, hierarchyLevel: 1 }, { id: '2', name: 'Task', subtask: false, hierarchyLevel: 0 }] });
  if (p === 'issue/bulk') {
    if (!state.dueDateOnScreen) return reply(400, { errors: [{ elementErrors: { errors: { duedate: "Field 'duedate' cannot be set." } } }] });
    return reply(201, { issues: body.issueUpdates.map((u: { fields: { project: { id: string }; summary: string; duedate?: string } }) =>
      ({ id: addIssue({ projectId: u.fields.project.id, summary: u.fields.summary, ...(u.fields.duedate ? { dueDate: u.fields.duedate } : {}) }).id })) });
  }
  const m = /^issue\/(\d+)(?:\/(\w+)(?:\/[\w-]+)?)?$/.exec(p);
  const issue = m && state.issues.get(m[1]!);
  if (m && !issue) return reply(404, {});
  if (issue && p.endsWith('/properties/ask-by')) {
    if (as !== 'app') return reply(403, {});
    if (state.propertyFails) return reply(500, {});
    if (init.method === 'DELETE') return state.marks.delete(issue.id) ? reply(204) : reply(404, {});
    state.marks.set(issue.id, body);
    return reply(200);
  }
  if (issue && m[2] === 'comment') {
    state.comments.push({ issueId: issue.id, text: body.body.content.map((c: { content: { text: string }[] }) => c.content[0]!.text).join('\n') });
    return reply(201, {});
  }
  if (issue && m[2] === 'transitions') {
    if (init.method === 'POST') { issue.done = true; if (state.jiraDay) issue.finished = state.jiraDay; return reply(204); }
    return reply(200, { transitions: [{ id: '31', to: { statusCategory: { key: 'done' } } }] });
  }
  if (issue && !init.method?.match(/PUT|DELETE/) && url.searchParams.get('fields') === 'created')
    return reply(200, { fields: { created: `${state.jiraDay ?? new Date().toISOString().slice(0, 10)}T09:00:00.000+0000` } });
  if (issue && init.method === 'PUT') {
    if (issue.locked) return reply(400, { errors: { duedate: "Field 'duedate' cannot be set." } });
    issue.dateChanges = [...(issue.dateChanges ?? []), { from: issue.dueDate ?? null, to: body.fields.duedate }];
    issue.dueDate = body.fields.duedate;
    return reply(204);
  }
  if (issue && init.method === 'DELETE') { state.issues.delete(issue.id); return reply(204); }
  return reply(500, { errorMessages: [`The fake has no answer for ${init.method ?? 'GET'} ${p}`] });
}

// --- @forge/api ---
export const route = (s: TemplateStringsArray, ...v: unknown[]) => ({ value: s.reduce((a, part, i) => a + encodeURIComponent(String(v[i - 1])) + part) });
const client = (as: 'user' | 'app') => ({ requestJira: async (r: { value: string }, init?: { method?: string; body?: string }) => jira(as, r.value, init) });
export const getAppContext = () => ({ appAri: { appId: 'app' }, environmentAri: { environmentId: 'env' } });
const api = { asUser: () => client('user'), asApp: () => client('app') };
export default api;

// --- @forge/kvs ---
const KEY = /^(?!\s+$)[a-zA-Z0-9:._\s\-#]+$/;
const check = (k: string) => { if (!KEY.test(k)) throw new Error(`Invalid storage key: ${k}`); return k; };
export const WhereConditions = { beginsWith: (v: string) => v };
export const kvs = {
  get: async (k: string) => structuredClone(state.store.get(check(k))),
  set: async (k: string, v: unknown) => void state.store.set(check(k), structuredClone(v)),
  delete: async (k: string) => void state.store.delete(check(k)),
  query: () => {
    let prefix = '', limit = 10, start = 0;
    const q = {
      where: (_: string, v: string) => ((prefix = v), q),
      limit: (n: number) => ((limit = n), q),
      cursor: (c: string) => ((start = Number(c)), q),
      getMany: async () => {
        const hits = [...state.store].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1));
        const results = hits.slice(start, start + limit).map(([key, value]) => ({ key, value: structuredClone(value) }));
        return { results, ...(start + limit < hits.length ? { nextCursor: String(start + limit) } : {}) };
      },
    };
    return q;
  },
  transact: () => {
    const ops: (() => void)[] = [], keys = new Set<string>();
    const add = (k: string, f: () => void) => {
      if (keys.has(check(k))) throw new Error(`Key used twice in a transaction: ${k}`);
      keys.add(k); ops.push(f);
      if (ops.length > 25) throw new Error('More than 25 operations in a transaction');
      return tx;
    };
    const tx = {
      set: (k: string, v: unknown) => add(k, () => state.store.set(k, structuredClone(v))),
      delete: (k: string) => add(k, () => state.store.delete(k)),
      execute: async () => ops.forEach((f) => f()),
    };
    return tx;
  },
};

// --- @forge/teamwork-graph ---
export const graph = {
  // Like Teamwork Graph, rejects any link or icon that isn't a web address. Tests can make it refuse links to work items too.
  setObjects: async ({ objects }: { objects: { id: string; url?: string; associations?: unknown; 'atlassian:document'?: { type?: { iconUrl?: string } } }[] }) => {
    const bad = objects.filter((o) => [o.url, o['atlassian:document']?.type?.iconUrl].some((u) => u !== undefined && !/^https:\/\//.test(u)) || (state.refuseAssociations && o.associations));
    if (bad.length) return { success: false, error: 'not a valid URL', results: { rejected: bad.map((o) => ({ id: o.id })) } };
    objects.forEach((o) => state.published.set(o.id, o));
    return { success: true };
  },
  deleteObjectsByExternalId: async ({ externalIds }: { externalIds: string[] }) => { externalIds.forEach((id) => state.published.delete(id)); return { success: true }; },
};
export const types = {};

// --- @forge/resolver ---
export class Resolver {
  private fns = new Map<string, (r: unknown) => unknown>();
  define(k: string, f: (r: unknown) => unknown) { this.fns.set(k, f); return this; }
  getDefinitions() {
    return async ({ call, context }: { call: { functionKey: string; payload?: unknown }; context: unknown }) => this.fns.get(call.functionKey)!({ payload: call.payload, context });
  }
}
