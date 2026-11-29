import { useState } from 'preact/hooks';
import { NET_LIMITS } from '@gandaland/engine';
import { CLIENT_MODES } from '../modes.js';
import type { GameClient } from '../state/game-client.js';
import { SettingsForm } from './SettingsForm.js';

export function Browse({ client }: { client: GameClient }) {
  const [creating, setCreating] = useState(false);
  const [code, setCode] = useState('');
  const lobbies = client.lobbies.value;

  return (
    <div class="screen">
      <header class="topbar">
        <h1 class="logo small">Gandaland</h1>
        <span class="muted">
          Playing as <b>{client.name.value}</b>{' '}
          <button class="link" onClick={() => client.changeName()}>
            change
          </button>
        </span>
        <button onClick={() => (client.controlsOpen.value = true)}>Controls</button>
      </header>

      <div class="browse">
        <section class="panel">
          <div class="panel-head">
            <h2>Lobbies</h2>
            <button class="primary" onClick={() => setCreating(true)}>
              Create lobby
            </button>
          </div>
          {lobbies.length === 0 ? (
            <p class="muted empty">No lobbies yet. Create one and send your friends the link.</p>
          ) : (
            <table class="lobby-list">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Mode</th>
                  <th>Players</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lobbies.map((l) => (
                  <tr key={l.id}>
                    <td>
                      {l.locked && <span title="Password protected">🔒 </span>}
                      {l.name}
                    </td>
                    <td>
                      {l.modeName} · {l.format}
                    </td>
                    <td>
                      {l.players}/{l.maxPlayers}
                    </td>
                    <td class="right">
                      {l.inMatch ? (
                        <span class="muted">in match</span>
                      ) : (
                        <button
                          disabled={l.players >= l.maxPlayers}
                          onClick={() => client.joinLobby(l.id)}
                        >
                          Join
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <form
            class="join-code"
            onSubmit={(e) => {
              e.preventDefault();
              const id = code.trim().replace(/^.*\/lobby\//, '');
              if (id) client.joinLobby(id);
            }}
          >
            <input
              placeholder="Lobby code or invite link"
              value={code}
              onInput={(e) => setCode(e.currentTarget.value)}
            />
            <button type="submit" disabled={!code.trim()}>
              Join
            </button>
          </form>
        </section>
      </div>

      {creating && <CreateLobby client={client} onClose={() => setCreating(false)} />}
    </div>
  );
}

function CreateLobby({ client, onClose }: { client: GameClient; onClose: () => void }) {
  const [name, setName] = useState(`${client.name.value}'s lobby`);
  const [password, setPassword] = useState('');
  const [modeId, setModeId] = useState(CLIENT_MODES.default.id);
  const mode = CLIENT_MODES.get(modeId) ?? CLIENT_MODES.default;
  const [settings, setSettings] = useState<unknown>(mode.settings.defaults);

  return (
    <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form
        class="panel modal"
        onSubmit={(e) => {
          e.preventDefault();
          client.send({
            type: 'lobby.create',
            name,
            modeId,
            settings,
            ...(password ? { password } : {}),
          });
          onClose();
        }}
      >
        <h2>Create lobby</h2>
        <label class="field">
          <span class="field-label">Lobby name</span>
          <input
            value={name}
            maxLength={NET_LIMITS.maxLobbyNameLength}
            onInput={(e) => setName(e.currentTarget.value)}
          />
        </label>
        <label class="field">
          <span class="field-label">Password (optional)</span>
          <input
            type="password"
            value={password}
            maxLength={NET_LIMITS.maxLobbyPasswordLength}
            autoComplete="new-password"
            onInput={(e) => setPassword(e.currentTarget.value)}
          />
        </label>
        <label class="field">
          <span class="field-label">Game mode</span>
          <select
            value={modeId}
            onChange={(e) => {
              const next = CLIENT_MODES.get(e.currentTarget.value) ?? CLIENT_MODES.default;
              setModeId(next.id);
              setSettings(next.settings.defaults);
            }}
          >
            {CLIENT_MODES.list().map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <p class="muted small">{mode.description}</p>
        <SettingsForm spec={mode.settings} value={settings} onChange={setSettings} />
        <div class="row end">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button class="primary" type="submit">
            Create
          </button>
        </div>
      </form>
    </div>
  );
}
