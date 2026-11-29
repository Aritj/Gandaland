import { render } from 'preact';
import { Application } from 'pixi.js';
import { GameClient } from './state/game-client.js';
import { App } from './ui/App.js';
import './style.css';

async function start(): Promise<void> {
  const gameHost = document.getElementById('game');
  const uiRoot = document.getElementById('ui');
  if (!gameHost || !uiRoot) throw new Error('#game / #ui missing');

  const app = new Application();
  await app.init({
    resizeTo: window,
    background: '#120a08',
    antialias: true,
    autoDensity: true,
    resolution: window.devicePixelRatio || 1,
  });
  gameHost.appendChild(app.canvas);

  const client = new GameClient(app, gameHost);
  render(<App client={client} />, uiRoot);
  client.boot();
}

void start();
