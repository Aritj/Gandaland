import { useEffect, useRef, useState } from 'preact/hooks';
import { NET_LIMITS } from '@gandaland/engine';
import type { GameClient } from '../state/game-client.js';
import { cx } from './util.js';

export function Chat({ client, teams }: { client: GameClient; teams: boolean }) {
  const [text, setText] = useState('');
  const [channel, setChannel] = useState<'all' | 'team'>('all');
  const log = useRef<HTMLDivElement>(null);
  const messages = client.chat.value;

  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  return (
    <section class="panel chat">
      <h3>Chat</h3>
      <div class="chat-log" ref={log}>
        {messages.map((m, i) => (
          <div key={i} class={cx('chat-line', m.channel)}>
            {m.channel === 'system' ? (
              <i>{m.text}</i>
            ) : (
              <>
                {m.channel === 'team' && <span class="tag">team</span>}
                <b>{m.fromName}:</b> {m.text}
              </>
            )}
          </div>
        ))}
      </div>
      <form
        class="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text.trim();
          if (!t) return;
          client.send({ type: 'chat.send', channel: teams ? channel : 'all', text: t });
          setText('');
        }}
      >
        {teams && (
          <select
            value={channel}
            onChange={(e) => setChannel(e.currentTarget.value as 'all' | 'team')}
          >
            <option value="all">All</option>
            <option value="team">Team</option>
          </select>
        )}
        <input
          value={text}
          maxLength={NET_LIMITS.maxChatLength}
          placeholder="Say something…"
          onInput={(e) => setText(e.currentTarget.value)}
        />
      </form>
    </section>
  );
}
