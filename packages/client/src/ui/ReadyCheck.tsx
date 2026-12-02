import { useEffect, useState } from 'preact/hooks';
import { READY_CHECK_MS, type LobbyInfo, type ReadyCheckAnswer } from '@gandaland/engine';
import { SoundBoard } from '../game/sound.js';
import type { GameClient } from '../state/game-client.js';
import { cx } from './util.js';

interface Props {
  client: GameClient;
  lobby: LobbyInfo;
}

/** Milliseconds left until `endsAt` (re-rendering a few times a second), or null. */
function useMsLeft(endsAt: number | null): number | null {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (endsAt === null) return;
    const id = setInterval(() => setTick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [endsAt]);
  return endsAt === null ? null : Math.max(0, endsAt - performance.now());
}

const ALERT_TITLE = '⏰ Ready check!';

/** While you're being asked: a chime, and a blinking tab title if you're in another tab. */
function useReadyCheckAlert(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const sounds = new SoundBoard();
    void sounds.chime();
    const title = document.title;
    let blink = false;
    const id = setInterval(() => {
      blink = document.hidden && !blink;
      document.title = blink ? ALERT_TITLE : title;
    }, 800);
    return () => {
      clearInterval(id);
      document.title = title;
      // Let the chime finish before closing its audio.
      setTimeout(() => sounds.destroy(), 1000);
    };
  }, [active]);
}

/**
 * The host's ready check, for a player who hasn't answered it: Accept or Decline before the
 * time runs out (no answer counts as declined). Answering is just setting your ready flag.
 */
export function ReadyCheckPrompt({ client, lobby }: Props) {
  const me = lobby.members.find((m) => m.id === client.playerId.value);
  const endsAt = client.readyCheckEndsAt.value;
  const asked = !lobby.inMatch && endsAt !== null && me?.readyCheck === 'pending';
  const msLeft = useMsLeft(asked ? endsAt : null);
  useReadyCheckAlert(asked);
  if (!asked || msLeft === null) return null;

  const host = lobby.members.find((m) => m.id === lobby.readyCheck?.startedBy);
  const answer = (ready: boolean): void => client.send({ type: 'lobby.setReady', ready });
  return (
    <div class="modal-backdrop">
      <div
        class="panel modal ready-check-prompt"
        role="alertdialog"
        aria-labelledby="ready-check-title"
        aria-describedby="ready-check-text"
      >
        <h2 id="ready-check-title">Ready check</h2>
        <p id="ready-check-text">
          {host ? <b>{host.name}</b> : 'The host'} wants to know if you’re ready to play.
        </p>
        <div class="ready-check-time" aria-hidden="true">
          <div style={{ width: `${(msLeft / READY_CHECK_MS) * 100}%` }} />
        </div>
        <p class="muted small">
          {Math.ceil(msLeft / 1000)}s to answer. No answer counts as not ready.
        </p>
        <div class="row end">
          <button class="decline" onClick={() => answer(false)}>
            Decline
          </button>
          <button class="primary accept" autoFocus onClick={() => answer(true)}>
            Accept
          </button>
        </div>
      </div>
    </div>
  );
}

/** Above the player list while a ready check runs: how many are in, and the time left. */
export function ReadyCheckBanner({ client, lobby }: Props) {
  const endsAt = lobby.inMatch ? null : client.readyCheckEndsAt.value;
  const msLeft = useMsLeft(endsAt);
  if (msLeft === null) return null;
  const asked = lobby.members.filter((m) => m.readyCheck !== null);
  const accepted = asked.filter((m) => m.readyCheck === 'accepted').length;
  return (
    <div class="banner ready-check-banner">
      <b>Ready check</b>
      <span>
        {accepted}/{asked.length} ready
      </span>
      <span class="muted">{Math.ceil(msLeft / 1000)}s</span>
    </div>
  );
}

const MARKS: Record<ReadyCheckAnswer, { symbol: string; label: string }> = {
  accepted: { symbol: '✓', label: 'Ready (accepted the ready check)' },
  pending: { symbol: '…', label: 'Hasn’t answered the ready check yet' },
  declined: { symbol: '✕', label: 'Not ready (declined or didn’t answer)' },
};

/** A player's answer to the ready check: green (accepted), yellow (pending) or red (declined). */
export function ReadyCheckMark({ answer }: { answer: ReadyCheckAnswer }) {
  const mark = MARKS[answer];
  return (
    <span class={cx('ready-mark', answer)} role="img" title={mark.label} aria-label={mark.label}>
      {mark.symbol}
    </span>
  );
}
