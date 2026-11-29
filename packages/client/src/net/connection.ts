import {
  EventBus,
  type ClientMessage,
  type ServerMessage,
  type ServerMessageOf,
} from '@gandaland/engine';

type ServerEvents = { [K in ServerMessage['type']]: ServerMessageOf<K> };

export function defaultServerUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
}

/** Typed WebSocket connection to the game server. */
export class ServerConnection {
  private readonly bus = new EventBus<ServerEvents>();
  /** Size of the most recent snapshot in bytes (for the debug overlay). */
  lastSnapshotBytes = 0;
  onClose: ((ev: CloseEvent) => void) | null = null;

  private constructor(private readonly ws: WebSocket) {
    ws.addEventListener('message', (ev) => {
      if (typeof ev.data !== 'string') return;
      const msg = JSON.parse(ev.data) as ServerMessage;
      if (msg.type === 'snapshot') this.lastSnapshotBytes = ev.data.length;
      this.bus.emit(msg.type, msg as never);
    });
    ws.addEventListener('close', (ev) => this.onClose?.(ev));
  }

  static connect(url = defaultServerUrl()): Promise<ServerConnection> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const onError = (): void => reject(new Error(`Could not connect to ${url}`));
      ws.addEventListener('error', onError, { once: true });
      ws.addEventListener(
        'open',
        () => {
          ws.removeEventListener('error', onError);
          resolve(new ServerConnection(ws));
        },
        { once: true },
      );
    });
  }

  on<K extends keyof ServerEvents>(type: K, handler: (msg: ServerEvents[K]) => void): () => void {
    return this.bus.on(type, handler);
  }

  send(msg: ClientMessage): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  close(): void {
    this.ws.close();
  }
}
