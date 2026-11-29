import { useState } from 'preact/hooks';
import type { GameClient } from '../state/game-client.js';
import { Browse } from './Browse.js';
import { ControlsDialog } from './ControlsDialog.js';
import { LobbyRoom } from './LobbyRoom.js';
import { NameScreen } from './NameScreen.js';
import { cx } from './util.js';

export function App({ client }: { client: GameClient }) {
  const status = client.status.value;
  const lobby = client.lobby.value;
  const inMatch = client.inMatch.value;

  let screen;
  if (status === 'idle' || (status === 'disconnected' && !client.name.value)) {
    screen = <NameScreen client={client} />;
  } else if (status === 'connecting') {
    screen = <Message text="Connecting…" />;
  } else if (status === 'reconnecting') {
    screen = <Message text={client.statusText.value || 'Reconnecting…'} />;
  } else if (status === 'disconnected') {
    screen = (
      <Message text={client.statusText.value || 'Disconnected.'}>
        <button class="primary" onClick={() => void client.connect(client.name.value)}>
          Reconnect
        </button>
        <button class="link" onClick={() => client.changeName()}>
          Change name
        </button>
      </Message>
    );
  } else if (inMatch) {
    screen = null; // the game canvas and its HUD take over
  } else if (lobby) {
    screen = <LobbyRoom client={client} lobby={lobby} />;
  } else {
    screen = <Browse client={client} />;
  }

  return (
    <div class={cx('ui-root', inMatch && 'in-match')}>
      {screen}
      <PasswordPrompt client={client} />
      {client.controlsOpen.value && <ControlsDialog client={client} />}
      <Toasts client={client} />
    </div>
  );
}

function Message({ text, children }: { text: string; children?: preact.ComponentChildren }) {
  return (
    <div class="screen center">
      <div class="panel narrow">
        <p>{text}</p>
        <div class="row">{children}</div>
      </div>
    </div>
  );
}

function PasswordPrompt({ client }: { client: GameClient }) {
  const prompt = client.passwordPrompt.value;
  const [password, setPassword] = useState('');
  if (!prompt) return null;
  return (
    <div class="modal-backdrop">
      <form
        class="panel modal narrow"
        onSubmit={(e) => {
          e.preventDefault();
          client.joinLobby(prompt.lobbyId, password);
          setPassword('');
        }}
      >
        <h2>Password</h2>
        <p class="muted">This lobby is password protected.</p>
        {prompt.wrong && <p class="error-text">Wrong password, try again.</p>}
        <input
          type="password"
          value={password}
          autoFocus
          onInput={(e) => setPassword(e.currentTarget.value)}
        />
        <div class="row end">
          <button type="button" onClick={() => (client.passwordPrompt.value = null)}>
            Cancel
          </button>
          <button class="primary" type="submit" disabled={!password}>
            Join
          </button>
        </div>
      </form>
    </div>
  );
}

function Toasts({ client }: { client: GameClient }) {
  return (
    <div class="toasts">
      {client.toasts.value.map((t) => (
        <div key={t.id} class={cx('toast', t.kind)}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
