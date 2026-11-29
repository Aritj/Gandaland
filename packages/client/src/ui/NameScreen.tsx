import { useState } from 'preact/hooks';
import type { GameClient } from '../state/game-client.js';

export function NameScreen({ client }: { client: GameClient }) {
  const [name, setName] = useState(
    () => client.name.value || `Wizard${Math.floor(100 + Math.random() * 900)}`,
  );
  return (
    <div class="screen center">
      <div class="panel narrow">
        <h1 class="logo">Gandaland</h1>
        <p class="muted">Arena games with friends, in your browser.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void client.connect(name);
          }}
        >
          <label class="field">
            <span class="field-label">Your name</span>
            <input
              value={name}
              maxLength={20}
              autoFocus
              onInput={(e) => setName(e.currentTarget.value)}
            />
          </label>
          <button class="primary" type="submit" disabled={!name.trim()}>
            Play
          </button>
        </form>
        {client.statusText.value && <p class="error-text">{client.statusText.value}</p>}
      </div>
    </div>
  );
}
