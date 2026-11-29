import { Application } from 'pixi.js';
import { LAVA_MAPS } from '@gandaland/mode-lava-arena';
import { LocalGame } from './local/local-game.js';

// Milestone 1: a local, single-player sandbox on a Lava Arena map.
// Milestone 2 replaces the local simulation with the server-authoritative one.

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

  const requested = new URLSearchParams(location.search).get('map');
  let mapIndex = Math.max(
    0,
    LAVA_MAPS.findIndex((m) => m.id === requested),
  );
  let game = new LocalGame(app, host, LAVA_MAPS[mapIndex]!);

  window.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() === 'm' && !e.repeat) {
      mapIndex = (mapIndex + 1) % LAVA_MAPS.length;
      game.destroy();
      game = new LocalGame(app, host, LAVA_MAPS[mapIndex]!);
    }
  });
}

void start();
