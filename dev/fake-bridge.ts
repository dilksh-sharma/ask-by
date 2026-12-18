// Local preview only: calls the real backend in the browser. `?panel=LAB-2` shows the issue panel,
// `?dark` the dark theme, `?empty` starts without data.
import { handler } from '../src/backend/resolver';
import { loadDemo } from '../src/backend/demo';
import { todayIn } from '../src/engine';
import { state } from './fake-forge';

const params = new URLSearchParams(location.search);
const panelKey = params.get('panel');
const ready = params.has('empty') ? Promise.resolve() : loadDemo('10000', { accountId: 'me', today: todayIn('UTC') });
const issue = () => [...state.issues.values()].find((i) => i.key === panelKey);

export const invoke = async (functionKey: string, payload?: unknown) => {
  await ready;
  const i = issue();
  return handler({ call: { functionKey, payload: payload as never }, context: { accountId: 'me', extension: i ? { issue: { id: i.id, key: i.key } } : {} } as never });
};
export const view = {
  getContext: async () => ({ moduleKey: panelKey ? 'ask-by-panel' : 'ask-by-page', timezone: 'UTC', siteUrl: 'https://example.atlassian.net', extension: {} }),
  theme: { enable: async () => { if (params.has('dark')) document.documentElement.dataset.colorMode = 'dark'; } },
};
export const events = { on: async () => ({ unsubscribe() {} }) };
export const router = { open: async (url: string) => console.log('open', url) };
