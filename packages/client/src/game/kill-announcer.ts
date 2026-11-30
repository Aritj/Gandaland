import { describeKill, multiKillName, type KillInfo } from './kill-text.js';

export type { KillInfo } from './kill-text.js';

const BANNER_SECONDS = 3.2;
const FEED_SECONDS = 8;
const MULTI_KILL_SECONDS = 4;

/**
 * The kill announcer: a banner under the top bar ("Alice killed Bob using 🔥 Fireball",
 * "Alice killed Bob by knockback into lava!", "Double kill!") and a compact kill feed.
 * Text goes in through textContent only (names are player input).
 */
export class KillAnnouncer {
  private readonly banner: HTMLDivElement;
  private readonly feed: HTMLDivElement;
  private readonly streaks = new Map<string, { count: number; at: number }>();

  constructor(bannerHost: HTMLElement, feedHost: HTMLElement) {
    this.banner = document.createElement('div');
    this.banner.className = 'announcer';
    bannerHost.appendChild(this.banner);
    this.feed = document.createElement('div');
    this.feed.className = 'hud-killfeed';
    feedHost.appendChild(this.feed);
  }

  announce(info: KillInfo): void {
    this.showBanner(info);
    this.addToFeed(info);
  }

  destroy(): void {
    this.banner.remove();
    this.feed.remove();
  }

  private showBanner(info: KillInfo): void {
    const entry = document.createElement('div');
    entry.className = `announce${info.involvesMe ? ' mine' : ''}`;
    const multi = multiKillName(info.killer ? this.bumpStreak(info.killer.name) : 0);
    if (multi) {
      const callout = document.createElement('div');
      callout.className = 'multi';
      callout.textContent = multi;
      entry.appendChild(callout);
    }
    const line = document.createElement('div');
    for (const piece of describeKill(info)) {
      const span = document.createElement('span');
      span.textContent = piece.text;
      if (piece.color) {
        span.className = 'name';
        span.style.color = piece.color;
      }
      line.appendChild(span);
    }
    entry.appendChild(line);
    entry.style.animationDuration = `${BANNER_SECONDS}s`;
    this.banner.prepend(entry);
    while (this.banner.childElementCount > 3) this.banner.lastElementChild?.remove();
    setTimeout(() => entry.remove(), BANNER_SECONDS * 1000);
  }

  private addToFeed(info: KillInfo): void {
    const row = document.createElement('div');
    if (info.involvesMe) row.className = 'mine';
    const name = (who: { name: string; color: string }): HTMLSpanElement => {
      const span = document.createElement('span');
      span.className = 'name';
      span.textContent = who.name;
      span.style.color = who.color;
      return span;
    };
    const icon = (text: string, title: string): HTMLSpanElement => {
      const span = document.createElement('span');
      span.className = 'how';
      span.textContent = text;
      span.title = title;
      return span;
    };
    if (info.killer) row.appendChild(name(info.killer));
    if (info.spell) row.appendChild(icon(info.spell.icon, info.spell.name));
    if (info.hazard) row.appendChild(icon('🌋', `into the ${info.hazard}`));
    if (!info.killer && !info.spell && !info.hazard) row.appendChild(icon('💀', 'died'));
    row.appendChild(name(info.victim));
    this.feed.prepend(row);
    while (this.feed.childElementCount > 6) this.feed.lastElementChild?.remove();
    setTimeout(() => row.remove(), FEED_SECONDS * 1000);
  }

  /** Kills in a row by the same player within a few seconds of each other. */
  private bumpStreak(killer: string): number {
    const now = performance.now() / 1000;
    const s = this.streaks.get(killer);
    const count = s && now - s.at <= MULTI_KILL_SECONDS ? s.count + 1 : 1;
    this.streaks.set(killer, { count, at: now });
    return count;
  }
}
