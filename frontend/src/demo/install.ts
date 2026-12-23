import { DemoServer, MESSAGE, type ProjectRecording, type SharedRecording } from './server';

/** The recording, one file per project so a visitor loads only what they open. */
const files = import.meta.glob<string>('./data/*.json', { eager: true, query: '?url', import: 'default' });

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Puts the recording where the app expects its servers: fetch(), WebSocket
 * and the upload's XMLHttpRequest. The app itself is unchanged. */
export async function installDemo(): Promise<void> {
  const realFetch = window.fetch.bind(window);
  const read = async <T>(name: string): Promise<T | undefined> => {
    const url = files[`./data/${name}.json`];
    return url ? ((await (await realFetch(url)).json()) as T) : undefined;
  };
  const shared = await read<SharedRecording>('shared');
  if (!shared) throw new Error('No recording: run src/demo/record.mjs first.');
  const server = new DemoServer(shared, (slug) => read<ProjectRecording>(`project-${slug}`));

  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
    const path = url.pathname + url.search;
    if (url.origin !== location.origin || !/^\/(api|jupyter)\//.test(url.pathname)) return realFetch(input, init);
    const method = init?.method ?? 'GET';
    // The assistant and the query engine take a moment on a real install too.
    if (/\/(assistant|query)$/.test(url.pathname) && method === 'POST') await pause(path.endsWith('query') ? 150 : 900);
    const { status, body } = await server.handle(method, path, typeof init?.body === 'string' ? JSON.parse(init.body) : undefined);
    if (body === undefined) return new Response(null, { status });
    return typeof body === 'string' ? new Response(body, { status }) : Response.json(body, { status });
  };

  // The project export is a plain download link, which fetch() above can't serve.
  document.addEventListener('click', (e) => {
    const link = (e.target as Element).closest?.<HTMLAnchorElement>('a[href^="/api/"]');
    if (!link) return;
    e.preventDefault();
    void window.fetch(link.href).then(async (res) => {
      const save = document.createElement('a');
      save.href = URL.createObjectURL(await res.blob());
      save.download = 'project.json';
      save.click();
      URL.revokeObjectURL(save.href);
    });
  });

  class RefusedUpload {
    upload = {};
    status = 403;
    statusText = '';
    responseText = MESSAGE;
    onload?: () => void;
    open() {}
    send() {
      setTimeout(() => this.onload?.());
    }
  }
  window.XMLHttpRequest = RefusedUpload as unknown as typeof XMLHttpRequest;

  window.WebSocket = class extends DemoSocket {
    constructor(url: string) {
      super(server, new URL(url));
    }
  } as unknown as typeof WebSocket;
}

/** A live connection played from the recording: a job's log, a topic, or a
 * notebook's kernel. */
class DemoSocket {
  static readonly OPEN = 1;
  readyState = 0;
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: () => void;
  onerror?: () => void;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private readonly server: DemoServer;

  constructor(server: DemoServer, url: URL) {
    this.server = server;
    this.later(30, () => {
      this.readyState = DemoSocket.OPEN;
      this.onopen?.();
      const job = url.pathname.match(/^\/api\/projects\/([^/]+)\/ws\/jobs\/(.+)$/);
      const topic = url.pathname.match(/^\/api\/projects\/([^/]+)\/streaming\/ws$/);
      if (job) void this.playJob(decodeURIComponent(job[1]), job[2]);
      else if (topic) this.playTopic(decodeURIComponent(topic[1]), url.searchParams.get('topic') ?? '');
    });
  }

  close() {
    this.timers.forEach(clearTimeout);
    this.readyState = 3;
  }

  /** Only notebooks send: a cell to run. It answers with what the cell
   * printed when it was recorded. */
  async send(raw: string) {
    const m = JSON.parse(raw) as { header: { msg_id: string }; content: { code: string; silent: boolean } };
    const say = (channel: string, msg_type: string, content: unknown) => this.message({ channel, msg_type, parent_header: { msg_id: m.header.msg_id }, content });
    say('iopub', 'status', { execution_state: 'busy' });
    if (!m.content.silent) {
      await pause(400);
      const outputs = await this.server.cellOutputs(m.content.code);
      const fallback = [{ output_type: 'stream', name: 'stdout', text: 'This demo plays back recorded cells, so changed or new code doesn’t run here.\n' }];
      for (const { output_type, ...content } of (outputs ?? fallback) as { output_type: string; text?: string | string[] }[]) {
        say('iopub', output_type, Array.isArray(content.text) ? { ...content, text: content.text.join('') } : content);
      }
    }
    say('shell', 'execute_reply', { status: 'ok', execution_count: ++executions });
    say('iopub', 'status', { execution_state: 'idle' });
  }

  private later(ms: number, f: () => void) {
    this.timers.push(setTimeout(f, ms));
  }

  private message(data: unknown) {
    if (this.readyState === DemoSocket.OPEN) this.onmessage?.({ data: JSON.stringify(data) });
  }

  private async playJob(slug: string, id: string) {
    for (const frame of (await this.server.jobFrames(slug, id)) ?? []) this.later(frame.at, () => this.message(frame.data));
  }

  private playTopic(slug: string, topic: string) {
    let offset = 0;
    let sent = 0;
    const tick = async () => {
      const rows = await this.server.streamRows(slug, topic);
      if (rows?.length) {
        this.message({ type: 'message', offset, value: rows[offset % rows.length] });
        offset += 1;
        sent += 1;
      }
      this.later(250, () => void tick());
    };
    const report = () => {
      this.message({ type: 'window', count: sent, messagesPerSecond: sent / 2 });
      sent = 0;
      this.later(2_000, report);
    };
    void tick();
    this.later(2_000, report);
  }
}

let executions = 0;
