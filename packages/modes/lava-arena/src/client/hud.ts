import type { ClientModeContext, ModeHud } from '@gandaland/client-kit';
import type { PlayerId, TeamId } from '@gandaland/engine';
import type { LavaBreakdownEntry, LavaModeState } from '../state.js';
import { css, el, goldAmount } from './dom.js';
import { ShopPanel } from './shop-panel.js';

const fmt = (secs: number): string => {
  const s = Math.max(0, Math.ceil(secs));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function isLavaState(v: unknown): v is LavaModeState {
  return typeof v === 'object' && v !== null && 'phase' in v && 'round' in v && 'scores' in v;
}

/**
 * Lava Arena HUD: round/timer/gold bar, countdown, round results, the shop between rounds,
 * final scores and a scoreboard while Tab is held. Built with DOM APIs and textContent only
 * (names are user input).
 */
export function createLavaHud(ctx: ClientModeContext): ModeHud {
  const root = el('div', 'lava-hud');
  const top = el('div', 'lava-top');
  const topText = el('span');
  const topGold = el('span');
  top.append(topText, topGold);
  const center = el('div', 'lava-center');
  const shop = new ShopPanel(ctx);
  const board = el('div', 'lava-board');
  board.hidden = true;
  const breakdown = el('div', 'lava-breakdown');
  breakdown.hidden = true;
  let breakdownKey = '';
  root.append(top, center, shop.root, board, breakdown);
  ctx.hud.appendChild(root);
  let shownGold: number | null = null;

  let state: LavaModeState | null = null;
  let stateAge = 0;
  let tabHeld = false;
  let lastKey = '';

  const teamName = (id: TeamId): string => ctx.teams().find((t) => t.id === id)?.name ?? '?';
  const teamColor = (id: TeamId): string =>
    css(ctx.teams().find((t) => t.id === id)?.color ?? 0xffffff);

  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    tabHeld = e.type === 'keydown';
    render();
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);

  function scoreTable(title: string): HTMLElement {
    const box = el('div', 'lava-scores');
    box.append(el('h3', '', title));
    if (!state) return box;
    const scores = [...state.scores].sort((a, b) => b.points - a.points);
    const table = el('table');
    const head = el('tr');
    for (const h of ['', 'Points', 'K', 'D', 'Dmg']) head.append(el('th', '', h));
    table.append(head);
    for (const s of scores) {
      const members = ctx.players().filter((p) => p.teamId === s.teamId);
      const row = el('tr', 'team-row');
      const name = el('td');
      const dot = el('span', 'dot');
      dot.style.background = teamColor(s.teamId);
      name.append(dot, ` ${teamName(s.teamId)}`);
      row.append(name, el('td', 'num', String(s.points)));
      const sum = (k: 'kills' | 'deaths' | 'damage'): number =>
        members.reduce((n, m) => n + (state?.stats.find((x) => x.id === m.id)?.[k] ?? 0), 0);
      row.append(el('td', 'num', String(sum('kills'))), el('td', 'num', String(sum('deaths'))));
      row.append(el('td', 'num', String(sum('damage'))));
      table.append(row);
      // In team games, list members under their team.
      if (members.length > 1 || members[0]?.name !== teamName(s.teamId)) {
        for (const m of members) {
          const st = state.stats.find((x) => x.id === m.id);
          const r = el('tr', 'member-row');
          r.append(el('td', '', `  ${m.name}`), el('td'));
          r.append(
            el('td', 'num', String(st?.kills ?? 0)),
            el('td', 'num', String(st?.deaths ?? 0)),
          );
          r.append(el('td', 'num', String(st?.damage ?? 0)));
          table.append(r);
        }
      }
    }
    box.append(table);
    return box;
  }

  /** A player's name in their team color, or the lava. */
  function who(id: PlayerId | null): HTMLElement {
    if (id === null) return el('span', 'lava-name', '🌋 Lava');
    const p = ctx.players().find((x) => x.id === id);
    const name = el('span', '', p?.name ?? '?');
    if (p) name.style.color = teamColor(p.teamId);
    return name;
  }

  function breakdownColumn(
    title: string,
    rows: LavaBreakdownEntry[],
    empty: string,
    killWord: string,
  ): HTMLElement {
    const col = el('div', 'bd-col');
    col.append(el('h4', '', title));
    if (rows.length === 0) col.append(el('div', 'bd-empty', empty));
    const total = rows.reduce((n, r) => n + r.damage, 0);
    for (const r of rows) {
      const row = el('div', 'bd-row');
      const name = el('span', 'bd-name');
      name.append(who(r.playerId));
      if (r.killed) {
        const skull = el('span', 'bd-kill', ' 💀');
        skull.title = killWord;
        name.append(skull);
      }
      const bar = el('span', 'bd-bar');
      bar.style.width = `${total > 0 ? Math.round((r.damage / total) * 100) : 0}%`;
      row.append(bar, name, el('span', 'bd-dmg', String(r.damage)));
      col.append(row);
    }
    if (rows.length > 1) {
      const sum = el('div', 'bd-row bd-total');
      sum.append(el('span', 'bd-name', 'Total'), el('span', 'bd-dmg', String(total)));
      col.append(sum);
    }
    return col;
  }

  /** Last round's damage, both ways: shown from the end of a round until the next one starts. */
  function renderBreakdown(s: LavaModeState): void {
    const b = s.you?.breakdown ?? null;
    const show = b !== null && ['roundEnd', 'shop', 'matchEnd', 'over'].includes(s.phase);
    breakdown.hidden = !show;
    root.classList.toggle('with-breakdown', show);
    if (!show) return;
    const key = JSON.stringify(b);
    if (key === breakdownKey) return;
    breakdownKey = key;
    breakdown.replaceChildren(
      el('h3', '', `Round ${b.round} breakdown`),
      breakdownColumn('You hit', b.dealt, 'Nobody', 'You killed them'),
      breakdownColumn('Hit you', b.taken, 'Nobody: untouched!', 'They killed you'),
    );
  }

  function render(): void {
    if (!state) return;
    const s = state;
    renderBreakdown(s);
    const left = s.timeLeft !== null ? Math.max(0, s.timeLeft - stateAge) : null;

    // Top bar
    const parts = [`Round ${Math.max(1, s.round)} / ${s.rounds}`];
    if (s.phase === 'round' && left !== null) parts.push(fmt(left));
    if (s.phase === 'round' && s.shrinkIn !== null) {
      parts.push(`Platform shrinks in ${Math.ceil(Math.max(0, s.shrinkIn - stateAge))}s`);
    }
    if (s.phase === 'shop') parts.push('Shopping');
    topText.textContent = parts.join('  ·  ') + (s.you ? '  ·  ' : '');
    const gold = s.you?.gold ?? null;
    if (gold !== shownGold) {
      shownGold = gold;
      topGold.replaceChildren(...(gold !== null ? [goldAmount(gold)] : []));
    }

    shop.update(s, left);

    // Center (rebuilt only when its content changes)
    const me = ctx.localUnit();
    let key = s.phase;
    if (s.phase === 'countdown') key += Math.ceil(left ?? 0);
    if (s.phase === 'round') key += me && !me.alive ? 'dead' : '';
    if (s.phase === 'roundEnd') key += `${s.lastRound?.round ?? 0}:${s.you?.income?.total}`;
    if (s.phase === 'matchEnd') key += JSON.stringify(s.scores);
    if (key !== lastKey) {
      lastKey = key;
      center.replaceChildren();
      center.className = `lava-center phase-${s.phase}`;
      if (s.phase === 'countdown') {
        center.append(el('div', 'big', String(Math.max(1, Math.ceil(left ?? 0)))));
        center.append(el('div', 'sub', s.round === 1 ? 'Get ready!' : `Round ${s.round}`));
      } else if (s.phase === 'round' && me && !me.alive) {
        center.append(el('div', 'mid', 'You fell into the lava'));
        center.append(el('div', 'sub', 'Spectating until the round ends'));
      } else if (s.phase === 'roundEnd' && s.lastRound) {
        const lr = s.lastRound;
        center.append(
          el(
            'div',
            'mid',
            lr.winnerTeamId
              ? `${teamName(lr.winnerTeamId)} wins round ${lr.round}!`
              : `Round ${lr.round}: draw`,
          ),
        );
        const list = el('ol', 'placements');
        for (const group of lr.placements) {
          const li = el('li');
          group.forEach((t, i) => {
            if (i > 0) li.append(', ');
            const name = el('span', '', teamName(t));
            name.style.color = teamColor(t);
            li.append(name);
          });
          const pts = group.map((t) => lr.pointsGained[t] ?? 0);
          li.append(el('span', 'gain', `  +${Math.max(...pts)}`));
          list.append(li);
        }
        center.append(list);
        const income = s.you?.income;
        if (income && income.round === lr.round) {
          const earned = el('div', 'sub earned', 'You earned ');
          earned.append(goldAmount(income.total));
          if (lr.round < s.rounds) earned.append('  ·  shop opens next');
          center.append(earned);
        }
      } else if (s.phase === 'matchEnd' || s.phase === 'over') {
        const best = Math.max(...s.scores.map((x) => x.points));
        const winners = s.scores.filter((x) => x.points === best).map((x) => teamName(x.teamId));
        center.append(
          el(
            'div',
            'mid',
            `${winners.join(' & ')} ${winners.length > 1 ? 'tie' : 'wins'} the match!`,
          ),
        );
        center.append(scoreTable('Final scores'));
      }
    }

    // Tab scoreboard
    board.hidden = !tabHeld || s.phase === 'matchEnd';
    if (!board.hidden) board.replaceChildren(scoreTable('Scoreboard'));
  }

  return {
    onState(raw) {
      if (!isLavaState(raw)) return;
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
