import { useState } from 'preact/hooks';
import { PLAYER_COLORS, type LobbyInfo, type LobbyMemberInfo } from '@gandaland/engine';
import { CLIENT_MODES } from '../modes.js';
import type { GameClient } from '../state/game-client.js';
import { Chat } from './Chat.js';
import { ReadyCheckBanner, ReadyCheckMark, ReadyCheckPrompt } from './ReadyCheck.js';
import { SettingsForm } from './SettingsForm.js';
import { cx, toCss } from './util.js';

export function LobbyRoom({ client, lobby }: { client: GameClient; lobby: LobbyInfo }) {
  const me = client.playerId.value;
  const isHost = lobby.hostId === me;
  const mode = CLIENT_MODES.get(lobby.modeId);
  const self = lobby.members.find((m) => m.id === me);
  const result = client.lastResult.value;
  const checkRunning = client.readyCheckEndsAt.value !== null;
  const othersToAsk = lobby.members.some((m) => !m.bot && m.id !== me);

  return (
    <div class="screen">
      <header class="topbar">
        <h1 class="logo small">Gandaland</h1>
        <h2 class="lobby-title">
          {lobby.hasPassword && <span title="Password protected">🔒 </span>}
          {lobby.name}
        </h2>
        <InviteLink id={lobby.id} />
        <button onClick={() => (client.controlsOpen.value = true)}>Controls</button>
        <button onClick={() => client.send({ type: 'lobby.leave' })}>Leave</button>
      </header>

      <div class="lobby">
        <section class="panel lobby-settings">
          <h3>Game</h3>
          <label class="field">
            <span class="field-label">Mode</span>
            <select
              value={lobby.modeId}
              disabled={!isHost || lobby.inMatch}
              onChange={(e) => {
                const next = CLIENT_MODES.get(e.currentTarget.value);
                if (next) {
                  client.send({
                    type: 'lobby.updateSettings',
                    modeId: next.id,
                    settings: next.settings.defaults,
                  });
                }
              }}
            >
              {CLIENT_MODES.list().map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          {mode ? (
            <>
              <p class="muted small">{mode.description}</p>
              <SettingsForm
                spec={mode.settings}
                value={lobby.settings}
                disabled={!isHost || lobby.inMatch}
                onChange={(settings) =>
                  client.send({ type: 'lobby.updateSettings', modeId: lobby.modeId, settings })
                }
              />
            </>
          ) : (
            <p class="error-text">This client doesn't know the mode "{lobby.modeId}". Reload.</p>
          )}
          {!isHost && <p class="muted small">Only the host can change settings.</p>}
        </section>

        <section class="panel lobby-players">
          <div class="panel-head">
            <h3>
              Players {lobby.members.length}/{lobby.maxPlayers}
            </h3>
            {isHost && !lobby.inMatch && (
              <div class="row">
                {mode?.bots && (
                  <button
                    disabled={lobby.members.length >= lobby.maxPlayers}
                    title="Add a computer player"
                    onClick={() => client.send({ type: 'lobby.addBot' })}
                  >
                    + Bot
                  </button>
                )}
                {lobby.format === 'teams' && (
                  <>
                    <button
                      onClick={() => client.send({ type: 'lobby.arrangeTeams', how: 'shuffle' })}
                    >
                      Shuffle
                    </button>
                    <button
                      onClick={() => client.send({ type: 'lobby.arrangeTeams', how: 'balance' })}
                    >
                      Auto-balance
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {result && (
            <div class="banner">
              {result.reason === 'ended-by-host'
                ? 'The host ended the last match.'
                : result.reason === 'abandoned'
                  ? 'The last match was abandoned.'
                  : 'Last match:'}
              {result.standings && result.standings.length > 0 && (
                <ol class="standings">
                  {result.standings.map((s) => (
                    <li key={s.teamId}>
                      <span class="dot" style={{ background: toCss(s.color) }} />{' '}
                      <span class={result.winnerTeamIds.includes(s.teamId) ? 'winner' : ''}>
                        {s.name}
                      </span>{' '}
                      <span class="muted">{s.points} pts</span>
                      {result.winnerTeamIds.includes(s.teamId) && ' 🏆'}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}

          <ReadyCheckBanner client={client} lobby={lobby} />

          {lobby.format === 'teams' ? (
            <div class="teams">
              {lobby.teams.map((t) => {
                const members = lobby.members.filter((m) => m.teamId === t.id);
                const canJoin =
                  (lobby.allowTeamPick || isHost) &&
                  self?.teamId !== t.id &&
                  members.length < t.size &&
                  !lobby.inMatch;
                return (
                  <div key={t.id} class="team" style={{ borderTopColor: toCss(t.color) }}>
                    <div class="team-head">
                      <b style={{ color: toCss(t.color) }}>{t.name}</b>
                      <span class="muted">
                        {members.length}/{t.size}
                      </span>
                    </div>
                    {members.map((m) => (
                      <MemberRow
                        key={m.id}
                        client={client}
                        lobby={lobby}
                        member={m}
                        color={t.color}
                      />
                    ))}
                    {canJoin && (
                      <button
                        class="link"
                        onClick={() => client.send({ type: 'lobby.setTeam', teamId: t.id })}
                      >
                        + join {t.name}
                      </button>
                    )}
                  </div>
                );
              })}
              {lobby.members.some((m) => m.teamId === null) && (
                <div class="team unassigned">
                  <div class="team-head">
                    <b>No team</b>
                  </div>
                  {lobby.members
                    .filter((m) => m.teamId === null)
                    .map((m) => (
                      <MemberRow
                        key={m.id}
                        client={client}
                        lobby={lobby}
                        member={m}
                        color={m.color}
                      />
                    ))}
                </div>
              )}
            </div>
          ) : (
            <div class="ffa-list">
              {lobby.members.map((m) => (
                <MemberRow key={m.id} client={client} lobby={lobby} member={m} color={m.color} />
              ))}
            </div>
          )}

          {lobby.format === 'ffa' && self && !lobby.inMatch && (
            <ColorPicker
              lobby={lobby}
              selected={self.color}
              onPick={(color) => client.send({ type: 'lobby.setColor', color })}
            />
          )}

          <div class="lobby-actions">
            {lobby.inMatch ? (
              <p class="muted">A match is running.</p>
            ) : isHost ? (
              <>
                <button
                  class="primary big"
                  disabled={lobby.startProblem !== null}
                  onClick={() => client.send({ type: 'lobby.start' })}
                >
                  Start match
                </button>
                <button
                  disabled={checkRunning || !othersToAsk}
                  title={
                    othersToAsk
                      ? 'Ask everyone whether they’re ready'
                      : 'Nobody to ask yet (bots are always ready)'
                  }
                  onClick={() => client.send({ type: 'lobby.readyCheck' })}
                >
                  Ready check
                </button>
                {lobby.startProblem && <span class="muted">{lobby.startProblem}</span>}
              </>
            ) : (
              <>
                <button
                  class={cx('big', self?.ready ? 'ready' : 'primary')}
                  onClick={() => client.send({ type: 'lobby.setReady', ready: !self?.ready })}
                >
                  {self?.ready ? 'Ready ✓' : 'Ready up'}
                </button>
                <span class="muted">{lobby.startProblem ?? 'Waiting for the host to start'}</span>
              </>
            )}
          </div>
        </section>

        <Chat client={client} teams={lobby.format === 'teams'} />
      </div>

      <ReadyCheckPrompt client={client} lobby={lobby} />
    </div>
  );
}

function MemberRow(props: {
  client: GameClient;
  lobby: LobbyInfo;
  member: LobbyMemberInfo;
  color: number;
}) {
  const { client, lobby, member, color } = props;
  const me = client.playerId.value;
  const isHost = lobby.hostId === me;
  const memberIsHost = member.id === lobby.hostId;
  const [menu, setMenu] = useState(false);

  return (
    <div class={cx('member', member.id === me && 'me')}>
      <span class="dot" style={{ background: toCss(color) }} />
      <span class="member-name">{member.name}</span>
      {memberIsHost && (
        <span class="tag" title="Host">
          host
        </span>
      )}
      {member.bot && <span class="tag bot">bot</span>}
      {member.readyCheck ? (
        <ReadyCheckMark answer={member.readyCheck} />
      ) : (
        !memberIsHost && !member.bot && member.ready && <span class="tag ready">ready</span>
      )}
      {member.away && (
        <span class="tag away" title="Lost connection; their place is held for a moment">
          reconnecting…
        </span>
      )}
      {isHost && member.id !== me && !lobby.inMatch && (
        <span class="member-menu">
          <button class="link" onClick={() => setMenu(!menu)} aria-label="Player actions">
            ⋯
          </button>
          {menu && (
            <span class="menu" onMouseLeave={() => setMenu(false)}>
              {lobby.format === 'teams' &&
                lobby.teams
                  .filter((t) => t.id !== member.teamId)
                  .map((t) => (
                    <button
                      key={t.id}
                      onClick={() => {
                        setMenu(false);
                        client.send({
                          type: 'lobby.movePlayer',
                          playerId: member.id,
                          teamId: t.id,
                        });
                      }}
                    >
                      Move to {t.name}
                    </button>
                  ))}
              {!member.bot && (
                <button
                  onClick={() => {
                    setMenu(false);
                    client.send({ type: 'lobby.transferHost', playerId: member.id });
                  }}
                >
                  Make host
                </button>
              )}
              <button
                class="danger"
                onClick={() => {
                  setMenu(false);
                  client.send({ type: 'lobby.kick', playerId: member.id });
                }}
              >
                {member.bot ? 'Remove bot' : 'Kick'}
              </button>
            </span>
          )}
        </span>
      )}
    </div>
  );
}

function ColorPicker(props: { lobby: LobbyInfo; selected: number; onPick: (c: number) => void }) {
  const taken = new Set(props.lobby.members.map((m) => m.color));
  return (
    <div class="color-picker">
      <span class="muted small">Your color</span>
      {PLAYER_COLORS.map((c) => (
        <button
          key={c}
          class={cx('swatch', c === props.selected && 'selected')}
          style={{ background: toCss(c) }}
          disabled={taken.has(c) && c !== props.selected}
          aria-label={`Color ${toCss(c)}`}
          onClick={() => props.onPick(c)}
        />
      ))}
    </div>
  );
}

function InviteLink({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const url = `${location.origin}/lobby/${id}`;
  return (
    <button
      class="invite"
      title={url}
      onClick={() => {
        void navigator.clipboard?.writeText(url).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? 'Link copied!' : `Invite: ${id}`}
    </button>
  );
}
