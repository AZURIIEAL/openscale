import type { KernelMessage } from '../domain/notebook';
import { kernelSocketUrl, sessions } from './jupyterApi';

export type KernelStatus = 'connecting' | 'starting' | 'idle' | 'busy' | 'restarting' | 'disconnected' | 'dead';

/**
 * One notebook's kernel over Jupyter's channels WebSocket (JSON messages,
 * messaging protocol 5.3). Sends wait until the socket is open; a dropped
 * socket reconnects with backoff, and the kernel keeps its state.
 */
export class KernelConnection {
  private socket?: WebSocket;
  private outbox: string[] = [];
  private closed = false;
  private retry = 0;
  private readonly clientSession = crypto.randomUUID();
  private messageListeners = new Set<(m: KernelMessage) => void>();
  private statusListeners = new Set<(s: KernelStatus) => void>();
  status: KernelStatus = 'connecting';

  readonly kernelId: string;

  private constructor(kernelId: string) {
    this.kernelId = kernelId;
  }

  static async open(path: string): Promise<KernelConnection> {
    const session = await sessions.open(path);
    const k = new KernelConnection(session.kernel.id);
    k.connect();
    return k;
  }

  onMessage(f: (m: KernelMessage) => void): () => void {
    this.messageListeners.add(f);
    return () => this.messageListeners.delete(f);
  }

  onStatus(f: (s: KernelStatus) => void): () => void {
    this.statusListeners.add(f);
    f(this.status);
    return () => this.statusListeners.delete(f);
  }

  /** Sends an execute_request; its id is the `parent` of every reply.
   * Silent runs (setup) don't count or show up in history. */
  execute(code: string, { silent = false } = {}): string {
    const msgId = crypto.randomUUID();
    this.send({
      header: { msg_id: msgId, username: 'openscale', session: this.clientSession, msg_type: 'execute_request', version: '5.3', date: new Date().toISOString() },
      parent_header: {},
      metadata: {},
      channel: 'shell',
      content: { code, silent, store_history: !silent, user_expressions: {}, allow_stdin: false, stop_on_error: true },
    });
    return msgId;
  }

  interrupt(): Promise<void> {
    return sessions.interrupt(this.kernelId);
  }

  async restart(): Promise<void> {
    this.setStatus('restarting');
    await sessions.restart(this.kernelId);
  }

  dispose(): void {
    this.closed = true;
    this.socket?.close();
    this.messageListeners.clear();
    this.statusListeners.clear();
  }

  private send(message: unknown) {
    const raw = JSON.stringify(message);
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(raw);
    else this.outbox.push(raw);
  }

  private connect() {
    const ws = new WebSocket(kernelSocketUrl(this.kernelId, this.clientSession));
    this.socket = ws;
    ws.onopen = () => {
      this.retry = 0;
      if (this.status === 'connecting' || this.status === 'disconnected') this.setStatus('idle');
      for (const raw of this.outbox.splice(0)) ws.send(raw);
    };
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as {
        msg_type: string;
        header?: { msg_type?: string };
        parent_header?: { msg_id?: string };
        content: Record<string, unknown>;
        channel: string;
      };
      const type = m.msg_type ?? m.header?.msg_type;
      if (type === 'status' && m.channel === 'iopub') {
        const state = m.content.execution_state as KernelStatus;
        if (state === 'idle' || state === 'busy' || state === 'starting' || state === 'restarting' || state === 'dead') this.setStatus(state);
      }
      const parent = m.parent_header?.msg_id;
      if (!parent) return;
      for (const f of this.messageListeners) f({ msg_type: type, parent, content: m.content });
    };
    ws.onclose = () => {
      if (this.closed) return;
      this.setStatus('disconnected');
      const wait = Math.min(10_000, 500 * 2 ** this.retry++);
      setTimeout(() => !this.closed && this.connect(), wait);
    };
  }

  private setStatus(s: KernelStatus) {
    if (s === this.status) return;
    this.status = s;
    for (const f of this.statusListeners) f(s);
  }
}
