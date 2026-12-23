import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './app/App';

async function start() {
  let banner: ReactNode = null;
  // The public demo: the same app over a recording (src/demo). Other builds
  // leave this branch, and the recording, out.
  if (import.meta.env.VITE_DEMO) {
    const [{ installDemo }, { DemoBar }] = await Promise.all([import('./demo/install'), import('./demo/DemoBar')]);
    await installDemo();
    banner = <DemoBar />;
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      {banner}
      <App />
    </StrictMode>,
  );
}

void start();
