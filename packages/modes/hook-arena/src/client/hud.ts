import type { ClientModeContext, ModeHud } from '@gandaland/client-kit';
import type { PlayerId, TeamId } from '@gandaland/engine';
import { RUNES } from '../runes.js';
import type { HookModeState, HookNotice } from '../state.js';
import { css, el, goldAmount } from './dom.js';
import { ShopPanel } from './shop-panel.js';

function isHookState(v: unknown): v is HookModeState {
  return typeof v === 'object' && v !== null && 'phase' in v && 'killsToWin' in v && 'scores' in v;
}

/** Notices shown at once (newest first). */
const MAX_NOTICES = 3;

/**
 * Hook Arena HUD: the kill race and gold up top, the shop (B), headshot and rune banners,
 * the countdown and respawn timer, final scores, and a scoreboard while Tab is held. Built
 * with DOM APIs and textContent only (names are user input).
 */
export function createHookHud(ctx: ClientModeContext): ModeHud {
  const root = el('div', 'hook-hud');
  const top = el('div', 'hook-top');
  const scores = el('span', 'hook-race');
  const info = el('span', 'muted');
  const gold = el('span');
  const shopButton = el('button', 'hook-shop-button', 'Shop');
  shopButton.title = 'Open the shop (B)';
  top.append(scores, info, gold, shopButton);
  const notices = el('div', 'hook-notices');
  const center = el('div', 'hook-center');
  const shop = new ShopPanel(ctx);
  const board = el('div', 'hook-board');
  board.hidden = true;
  root.append(top, notices, center, shop.root, board);
  ctx.hud.appendChild(root);

  let state: HookModeState | null = null;
  let stateAge = 0;
  let tabHeld = false;
  let lastKey = '';
  let topKey = '';
  let noticeKey = '';

  const team = (id: TeamId | null) => ctx.teams().find((t) => t.id === id);
  const player = (id: PlayerId) => ctx.players().find((p) => p.id === id);

  /** A player's name in their team's color. */
  function who(id: PlayerId): HTMLElement {
    const p = player(id);
    const name = el('span', 'who', p?.name ?? '?');
    if (p) name.style.color = css(team(p.teamId)?.color ?? 0xffffff);
    return name;
  }

  shopButton.addEventListener('click', () => shop.toggle());
  const onKey = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    if (e.key === 'Tab') {
      e.preventDefault();
      tabHeld = e.type === 'keydown';
    } else if (e.type === 'keydown' && !e.repeat && e.key.toLowerCase() === 'b') {
      shop.toggle();
    } else if (e.type === 'keydown' && e.key === 'Escape' && shop.isOpen) {
      shop.toggle(false);
    }
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);

  function scoreTable(title: string): HTMLElement {
    const box = el('div', 'hook-scores');
    box.append(el('h3', '', title));
    if (!state) return box;
    const s = state;
    const table = el('table');
    const head = el('tr');
    for (const h of ['', 'K', 'D', 'A', 'HS', 'Hooks', 'Runes']) head.append(el('th', '', h));
    table.append(head);
    for (const sc of [...s.scores].sort((a, b) => b.kills - a.kills)) {
      const row = el('tr', 'team-row');
      const name = el('td');
      const dot = el('span', 'dot');
      dot.style.background = css(team(sc.teamId)?.color ?? 0xffffff);
      name.append(dot, ` ${team(sc.teamId)?.name ?? '?'}`);
      row.append(name, el('td', 'num', String(sc.kills)));
      for (let i = 0; i < 5; i++) row.append(el('td'));
      table.append(row);
      for (const p of ctx.players().filter((x) => x.teamId === sc.teamId)) {
        const st = s.stats.find((x) => x.id === p.id);
        const r = el('tr', 'member-row');
        r.append(el('td', '', `  ${p.name}`));
        const accuracy = st && st.hooks > 0 ? ` (${Math.round((st.hits / st.hooks) * 100)}%)` : '';
        for (const v of [st?.kills, st?.deaths, st?.assists, st?.headshots]) {
          r.append(el('td', 'num', String(v ?? 0)));
        }
        r.append(el('td', 'num', `${st?.hits ?? 0}/${st?.hooks ?? 0}${accuracy}`));
        r.append(el('td', 'num', String(st?.runes ?? 0)));
        table.append(r);
      }
    }
    box.append(table);
    return box;
  }

  function renderTop(s: HookModeState): void {
    const key = JSON.stringify([
      s.scores,
      s.killsToWin,
      s.you?.gold,
      Math.ceil((s.nextRuneIn ?? 0) - stateAge),
    ]);
    if (key === topKey) return;
    topKey = key;
    scores.replaceChildren();
    s.scores.forEach((sc, i) => {
      if (i > 0) scores.append(el('span', 'muted', ' : '));
      const t = team(sc.teamId);
      const n = el('b', 'kills', String(sc.kills));
      n.style.color = css(t?.color ?? 0xffffff);
      n.title = t?.name ?? '';
      scores.append(n);
    });
    const parts = [`first to ${s.killsToWin}`];
    if (s.nextRuneIn !== null)
      parts.push(`rune in ${Math.max(0, Math.ceil(s.nextRuneIn - stateAge))}s`);
    info.textContent = parts.join('  ·  ');
    gold.replaceChildren(...(s.you ? [goldAmount(s.you.gold)] : []));
  }

  function notice(n: HookNotice): HTMLElement {
    const line = el('div', `hook-notice ${n.kind}`);
    if (n.kind === 'headshot') {
      line.append(el('b', 'tag', 'HEADSHOT! '), who(n.killerId), ' ➜ ', who(n.victimId));
    } else {
      const rune = RUNES[n.rune];
      const tag = el('b', 'tag', `${rune.icon} ${rune.name}`);
      tag.style.color = css(rune.color);
      line.append(who(n.playerId), ' took ', tag);
      line.title = rune.description;
    }
    return line;
  }

  function render(): void {
    if (!state) return;
    const s = state;
    renderTop(s);
    shop.update(s);
    shopButton.hidden = !s.you || s.phase === 'matchEnd' || s.phase === 'over';
    shopButton.classList.toggle('active', shop.isOpen);

    const shown = s.notices.slice(-MAX_NOTICES).reverse();
    const nk = shown.map((n) => n.seq).join(',');
    if (nk !== noticeKey) {
      noticeKey = nk;
      notices.replaceChildren(...shown.map(notice));
    }

    const left = s.timeLeft !== null ? Math.max(0, s.timeLeft - stateAge) : null;
    const me = ctx.localUnit();
    const respawn = s.you?.respawnIn != null ? Math.max(0, s.you.respawnIn - stateAge) : null;
    let key: string = s.phase;
    if (s.phase === 'countdown') key += Math.ceil(left ?? 0);
    if (s.phase === 'play' && me && !me.alive) key += `dead${Math.ceil(respawn ?? 0)}`;
    if (s.phase === 'matchEnd' || s.phase === 'over') key += JSON.stringify(s.scores);
    if (key !== lastKey) {
      lastKey = key;
      center.replaceChildren();
      center.className = `hook-center phase-${s.phase}`;
      if (s.phase === 'countdown') {
        center.append(el('div', 'big', String(Math.max(1, Math.ceil(left ?? 0)))));
        center.append(el('div', 'sub', 'Hook them across the river! Shop with B'));
      } else if (s.phase === 'play' && me && !me.alive) {
        center.append(el('div', 'mid', 'You were killed'));
        if (respawn !== null) center.append(el('div', 'sub', `Back in ${Math.ceil(respawn)}s`));
      } else if (s.phase === 'matchEnd' || s.phase === 'over') {
        const best = Math.max(...s.scores.map((x) => x.kills));
        const winners = s.scores
          .filter((x) => x.kills === best)
          .map((x) => team(x.teamId)?.name ?? '?');
        center.append(
          el('div', 'mid', `${winners.join(' & ')} ${winners.length > 1 ? 'tie' : 'wins'}!`),
        );
        center.append(scoreTable('Final scores'));
      }
    }

    board.hidden = !tabHeld || s.phase === 'matchEnd' || s.phase === 'over';
    if (!board.hidden) board.replaceChildren(scoreTable('Scoreboard'));
  }

  return {
    onState(raw) {
      if (!isHookState(raw)) return;
      state = raw;
      stateAge = 0;
    },
    onFrame(dt) {
      stateAge += dt;
      render();
    },
    destroy() {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      shop.destroy();
      root.remove();
    },
  };
}
