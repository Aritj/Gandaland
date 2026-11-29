import { Application } from 'pixi.js';
import { PROTOCOL_VERSION, type PlayerId } from '@gandaland/engine';
import { ServerConnection } from './net/connection.js';
import { OnlineGame } from './game/online-game.js';

// Milestone 2: connect straight into the server's shared dev room.
// Milestone 3 adds the landing page, lobbies and mode selection in front of this.

const NAME_KEY = 'gandaland.name';
const ACCESS_KEY = 'gandaland.access';

function playerName(): string {
  const fromUrl = new URLSearchParams(location.search).get('name');
  if (fromUrl) localStorage.setItem(NAME_KEY, fromUrl);
  return (
    fromUrl ?? localStorage.getItem(NAME_KEY) ?? `Wizard${Math.floor(100 + Math.random() * 900)}`
  );
}

function showStatus(host: HTMLElement, text: string): void {
  let el = host.querySelector<HTMLDivElement>('.status');
  if (!el) {
    el = document.createElement('div');
    el.className = 'status';
    host.appendChild(el);
  }
  el.textContent = text;
  el.hidden = text === '';
}

async function start(): Promise<void> {
  const host = document.getElementById('app');
  if (!host) throw new Error('#app missing');

  const app = new Application();
  await app.init({
    resizeTo: window,
    background: '#120a08',
    antialias: true,
    autoDensity: true,
    resolution: window.devicePixelRatio || 1,
  });
  host.appendChild(app.canvas);

  showStatus(host, 'Connecting…');
  let conn: ServerConnection;
  try {
    conn = await ServerConnection.connect();
  } catch {
    showStatus(host, 'Could not reach the server. Is it running?');
    return;
  }

  let playerId: PlayerId | null = null;
  let game: OnlineGame | null = null;

  conn.on('welcome', (m) => {
    playerId = m.playerId;
    showStatus(host, '');
  });
  conn.on('match.start', (m) => {
    if (!playerId) return;
    game?.destroy();
    game = new OnlineGame(app, host, conn, m, playerId);
  });
  conn.on('error', (m) => {
    if (m.code === 'access_denied') {
      const pw = window.prompt('This server needs a password:');
      if (pw !== null) {
        sessionStorage.setItem(ACCESS_KEY, pw);
        location.reload();
      }
      return;
    }
    if (m.fatal) showStatus(host, m.message);
    else console.warn('server error', m.code, m.message);
  });
  conn.onClose = () => {
    game?.destroy();
    game = null;
    showStatus(host, 'Disconnected. Reload the page to reconnect.');
  };

  const accessPassword = sessionStorage.getItem(ACCESS_KEY);
  conn.send({
    type: 'hello',
    protocol: PROTOCOL_VERSION,
    name: playerName(),
    ...(accessPassword ? { accessPassword } : {}),
  });
}

void start();
