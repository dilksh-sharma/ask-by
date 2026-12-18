import { assess, paceOf, type Assessment, type Pace, type ISODate, type WorkItem } from '../engine';
import type { Agreement } from '../shared';
import { getChildRefs, getIssues, getPast, type As, type JiraIssue } from './jira';

/** How past work went in each project. If Jira can't say, the answer simply goes by the plan. */
async function paces(projectIds: string[], as: As): Promise<Map<string, Pace>> {
  const found = await Promise.all([...new Set(projectIds)].map(async (id) => {
    try {
      return [id, paceOf(await getPast(id, as))] as const;
    } catch (e) {
      console.error(`Could not read past work in project ${id}`, e);
      return [id, undefined] as const;
    }
  }));
  return new Map(found.flatMap(([id, pace]) => (pace ? [[id, pace]] : [])));
}

export interface Loaded { items: WorkItem[]; hidden: number; assessment: Assessment }

/** Reads every linked issue and its direct children for these agreements, in one pass, and assesses each agreement. */
export async function loadAgreements(agreements: Agreement[], today: ISODate, as: As): Promise<Map<string, Loaded>> {
  const linkedIds = [...new Set(agreements.flatMap((g) => g.issueIds))];
  const [linked, pace] = await Promise.all([
    linkedIds.length ? getIssues(linkedIds, as) : [],
    paces(agreements.filter((g) => g.issueIds.length).map((g) => g.projectId), as),
  ]);
  const issues = new Map(linked.map((i) => [i.id, i]));

  const { refs, complete } = issues.size ? await getChildRefs([...issues.keys()]) : { refs: [], complete: true };
  const extraIds = refs.map((r) => r.id).filter((id) => !issues.has(id));
  for (const i of extraIds.length ? await getIssues(extraIds, as) : []) issues.set(i.id, i);

  return new Map(
    agreements.map((g) => {
      const own = g.issueIds.filter((id) => issues.get(id)?.projectId === g.projectId);
      const ids = new Set(own);
      for (const r of refs) if (own.includes(r.parentId)) ids.add(r.id);
      const items = [...ids].map((id) => issues.get(id)).filter((i): i is JiraIssue => !!i);
      const hidden = g.issueIds.length - own.length + (ids.size - items.length) + (own.length && !complete ? 1 : 0);
      return [g.id, { items, hidden, assessment: assess(g.terms, items, today, hidden, pace.get(g.projectId)) }];
    }),
  );
}

export const loadAgreement = async (g: Agreement, today: ISODate, as: As): Promise<Loaded> => (await loadAgreements([g], today, as)).get(g.id)!;
