import Resolver from '@forge/resolver';
import { todayIn } from '../engine';
import { UserError } from './jira';
import * as service from './service';
import { loadDemo, removeDemo } from './demo';

const resolver = new Resolver();

/**
 * Every screen call goes through here. Errors meant for people come back as
 * `{ error }`; anything else is logged in full and reported without details.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const define = (key: string, run: (payload: any, who: service.Who, context: any) => Promise<unknown>) =>
  resolver.define(key, async ({ payload, context }) => {
    try {
      const who = { accountId: String(context.accountId ?? ''), today: todayIn(typeof payload?.tz === 'string' ? payload.tz : undefined) };
      return { data: (await run(payload ?? {}, who, context)) ?? null };
    } catch (e) {
      if (e instanceof UserError) return { error: e.message };
      console.error(`${key} failed`, e);
      return { error: 'Something went wrong. Try again, and check the app logs if it keeps happening.' };
    }
  });

define('ledger', (_p, who) => service.ledger(who));
define('panel', (_p, who, context) => service.panel(String(context.extension?.issue?.id ?? context.extension?.issue?.key), who));
define('saveAgreement', (p, who) => service.saveAgreement(p.agreement ?? {}, who));
define('deleteAgreement', (p) => service.deleteAgreement(p.id));
define('linkIssues', (p, who) => service.linkIssues(p.id, p.issues, who));
define('unlinkIssue', (p, who) => service.unlinkIssue(p.id, p.issueId, who));
define('moveDates', (p, who) => service.moveDates(p.id, p.moves, who));
define('recordRequest', (p, who) => service.recordRequest(p.id, p, who));
define('resolveRequest', (p, who) => service.resolveRequest(p.id, p.outcome, p.newEndDate, who));
define('decide', (p, who) => service.decide(p.id, p.decision, who));
define('loadDemo', (p, who) => loadDemo(p.projectId, who));
define('removeDemo', (p) => removeDemo(p.projectId));

export const handler = resolver.getDefinitions();
