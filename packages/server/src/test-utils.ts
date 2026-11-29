// Shared helpers for server tests (not part of the server build).
import type { ServerMessage, ServerMessageOf } from '@gandaland/engine';
import type { PlayerConnection } from './match/match-runner.js';
import { PlayerSession } from './session.js';

export class FakeConnection implements PlayerConnection {
  bufferedAmount = 0;
  closedWith: number | null = null;
  readonly messages: ServerMessage[] = [];

  send(msg: ServerMessage): void {
    if (this.closedWith === null) this.messages.push(structuredClone(msg));
  }

  close(code: number): void {
    this.closedWith = code;
  }

  last<T extends ServerMessage['type']>(type: T): ServerMessageOf<T> | undefined {
    return this.messages.filter((m): m is ServerMessageOf<T> => m.type === type).at(-1);
  }

  all<T extends ServerMessage['type']>(type: T): ServerMessageOf<T>[] {
    return this.messages.filter((m): m is ServerMessageOf<T> => m.type === type);
  }

  clear(): void {
    this.messages.length = 0;
  }
}

export function fakeSession(
  id: string,
  name = id,
): { session: PlayerSession; conn: FakeConnection } {
  const conn = new FakeConnection();
  return { session: new PlayerSession(id, name, conn), conn };
}
