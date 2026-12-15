import type { ContentsItem } from '../domain/rules';
import { jupyterTheme, jupyterThemeCss } from '../domain/rules';

/**
 * The console drives the JupyterLab inside the Notebooks screen's iframe
 * through `window.jupyterapp` (exposed by jupyter/jupyter_server_config.py;
 * same origin, since /jupyter/ is proxied). Only the few JupyterLab APIs
 * below are used, all of them public in JupyterLab 4.
 */
interface JupyterApp {
  restored: Promise<void>;
  shell: {
    mode: 'single-document' | 'multiple-document';
    collapseLeft(): void;
    collapseRight(): void;
    isTopInSimpleModeVisible(): boolean;
    toggleTopInSimpleModeVisibility(): void;
    isSideTabBarVisible(side: 'left' | 'right'): boolean;
    toggleSideTabBarVisibility(side: 'left' | 'right'): void;
    /** Private in JupyterLab 4.0 (pinned in jupyter/Dockerfile): the menu
     * bar's panel. Hiding the Lumino widget lets the layout reclaim its
     * height, which CSS alone can't; if it's ever gone, CSS still hides
     * the menu and a blank strip is the worst case. */
    _menuHandler?: { panel?: { hide(): void } };
  };
  commands: {
    execute(id: string, args?: Record<string, unknown>): Promise<unknown>;
    isToggled(id: string, args?: Record<string, unknown>): boolean;
  };
  serviceManager: {
    contents: {
      get(path: string, options?: { content?: boolean }): Promise<{ content: ContentsItem[] }>;
      save(path: string, model: Record<string, unknown>): Promise<unknown>;
    };
  };
}

export interface JupyterBridge {
  list(dir: string): Promise<ContentsItem[]>;
  /** Makes sure a folder exists (the project's own). */
  ensureDir(dir: string): Promise<void>;
  open(path: string): Promise<void>;
  create(path: string): Promise<void>;
  applyTheme(dark: boolean): Promise<void>;
}

const STYLE_ID = 'openscale-theme';

/** Waits for JupyterLab to finish starting in the iframe, then hides its
 * own chrome: one document at a time, no header, no side bars. */
export async function connectJupyter(frame: HTMLIFrameElement, timeoutMs = 90_000): Promise<JupyterBridge> {
  const deadline = Date.now() + timeoutMs;
  let app: JupyterApp | undefined;
  while (!(app = (frame.contentWindow as (Window & { jupyterapp?: JupyterApp }) | null)?.jupyterapp)) {
    if (Date.now() > deadline) throw new Error('JupyterLab didn’t start');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  await app.restored;
  const shell = app.shell;
  shell.mode = 'single-document';
  if (shell.isTopInSimpleModeVisible()) shell.toggleTopInSimpleModeVisibility();
  for (const side of ['left', 'right'] as const) {
    if (shell.isSideTabBarVisible(side)) shell.toggleSideTabBarVisibility(side);
  }
  shell.collapseLeft();
  shell.collapseRight();
  shell._menuHandler?.panel?.hide();
  const doc = frame.contentDocument!;
  const ready = app;

  return {
    async list(dir) {
      return (await ready.serviceManager.contents.get(dir, { content: true })).content;
    },
    async ensureDir(dir) {
      try {
        await ready.serviceManager.contents.get(dir, { content: false });
      } catch {
        let path = '';
        for (const part of dir.split('/')) {
          path = path ? `${path}/${part}` : part;
          await ready.serviceManager.contents.save(path, { type: 'directory' }).catch(() => undefined);
        }
      }
    },
    async open(path) {
      await ready.commands.execute('docmanager:open', { path });
    },
    async create(path) {
      await ready.serviceManager.contents.save(path, { type: 'notebook', format: 'json', content: EMPTY_NOTEBOOK });
      await ready.commands.execute('docmanager:open', { path });
    },
    async applyTheme(dark) {
      const theme = jupyterTheme(dark);
      if (!ready.commands.isToggled('apputils:change-theme', { theme })) {
        await ready.commands.execute('apputils:change-theme', { theme });
      }
      const root = getComputedStyle(document.documentElement);
      let style = doc.getElementById(STYLE_ID);
      if (!style) {
        style = doc.createElement('style');
        style.id = STYLE_ID;
      }
      style.textContent = consoleFontFaces() + jupyterThemeCss((token) => root.getPropertyValue(token));
      // Last in <head>, after the theme stylesheet JupyterLab just swapped in.
      doc.head.appendChild(style);
    },
  };
}

/** The console's own @font-face rules, with their URLs made absolute so
 * the iframe loads the same files. */
function consoleFontFaces(): string {
  const out: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // a cross-origin sheet
    }
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSFontFaceRule) {
        const base = sheet.href ?? document.baseURI;
        out.push(rule.cssText.replace(/url\((['"]?)([^'")]+)\1\)/g, (_, q: string, url: string) => `url(${q}${new URL(url, base).href}${q})`));
      }
    }
  }
  return out.join('\n') + '\n';
}

const EMPTY_NOTEBOOK = {
  cells: [{ cell_type: 'code', id: 'first', source: '', metadata: {}, outputs: [], execution_count: null }],
  metadata: { kernelspec: { name: 'python3', display_name: 'Python 3 (ipykernel)', language: 'python' } },
  nbformat: 4,
  nbformat_minor: 5,
};
