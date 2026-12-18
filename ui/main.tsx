import { view } from '@forge/bridge';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
import { context } from './api';
import { IssuePanel } from './IssuePanel';
import { Page } from './Page';

async function start() {
  await view.theme.enable().catch(() => {});
  const { moduleKey } = await context;
  createRoot(document.getElementById('root')!).render(<StrictMode>{moduleKey === 'ask-by-panel' ? <IssuePanel /> : <Page />}</StrictMode>);
}
void start();
