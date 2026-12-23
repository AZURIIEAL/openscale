import { wsUrl } from './httpClient';

export type ConnectionStatus = 'connecting' | 'live' | 'disconnected';

const RECONNECT_BASE_DELAY_MS = 1000;
const RECONNECT_MAX_DELAY_MS = 15000;

/**
 * Opens a WebSocket on path and keeps it open: the user may load a screen
 * before Kafka or any stream has run, or the control-plane may restart, so
 * it retries with capped exponential backoff, until `isOver` says there is
 * nothing more to come. Each message is parsed as JSON (a malformed one is
 * skipped). Returns a cleanup function that closes the socket and cancels any
 * pending reconnect.
 */
export function openLiveSocket<T>(
  path: string,
  onData: (data: T) => void,
  onStatusChange?: (status: ConnectionStatus) => void,
  isOver: () => boolean = () => false,
): () => void {
  let socket: WebSocket | null = null;
  let closed = false;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  function open() {
    if (closed) return;
    onStatusChange?.('connecting');
    socket = new WebSocket(wsUrl(path));
    socket.onopen = () => {
      attempt = 0;
      onStatusChange?.('live');
    };
    socket.onmessage = (event) => {
      let data: T;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      onData(data);
    };
    socket.onclose = () => {
      if (closed || isOver()) return;
      onStatusChange?.('disconnected');
      const delay = Math.min(RECONNECT_BASE_DELAY_MS * 2 ** attempt, RECONNECT_MAX_DELAY_MS);
      attempt += 1;
      reconnectTimer = setTimeout(open, delay);
    };
    socket.onerror = () => socket?.close();
  }

  open();
  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    socket?.close();
  };
}
