import { describeKill, type KillInfo } from './kill-text.js';

export type { KillInfo } from './kill-text.js';

const BANNER_SECONDS = 3.2;
/** Kill feed entries kept (the whole match, in practice). */
const FEED_KEEP = 200;

const clock = (seconds: number): string => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * The kill announcer: a banner under the top bar ("Alice killed Bob using 🔥 Fireball", with
 * callouts like "Double Kill!" or "Godlike!" above it) and a kill feed that keeps every kill of
 * the match, newest first, scrollable. Text goes in through textContent only (names are
 * player input).
 */
export class KillAnnouncer {
  private readonly banner: HTMLDivElement;
  private readonly feed: HTMLDivElement;

  constructor(bannerHost: HTMLElement, feedHost: HTMLElement) {
    this.banner = document.createElement('div');
    this.banner.className = 'announcer';
    bannerHost.appendChild(this.banner);
    this.feed = document.createElement('div');
    this.feed.className = 'hud-killfeed';
    this.feed.title = 'Every kill this match (scroll for older ones)';
    feedHost.appendChild(this.feed);
  }

  /** @param callouts lines to shout above the kill ("Double Kill!", "Godlike!") */
  announce(info: KillInfo, callouts: readonly string[], matchSeconds: number): void {
    this.showBanner(info, callouts);
    this.addToFeed(info, matchSeconds);
  }

  destroy(): void {
    this.banner.remove();
    this.feed.remove();
  }

  private showBanner(info: KillInfo, callouts: readonly string[]): void {
    const entry = document.createElement('div');
    entry.className = `announce${info.involvesMe ? ' mine' : ''}`;
    for (const text of callouts) {
      const callout = document.createElement('div');
      callout.className = 'multi';
      callout.textContent = text;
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
    const seconds = BANNER_SECONDS + callouts.length * 0.6;
    entry.style.animationDuration = `${seconds}s`;
    this.banner.prepend(entry);
    while (this.banner.childElementCount > 3) this.banner.lastElementChild?.remove();
    setTimeout(() => entry.remove(), seconds * 1000);
  }

  private addToFeed(info: KillInfo, matchSeconds: number): void {
    const row = document.createElement('div');
    if (info.involvesMe) row.className = 'mine';
    const span = (cls: string, text: string, color?: string, title?: string): HTMLSpanElement => {
      const s = document.createElement('span');
      s.className = cls;
      s.textContent = text;
      if (color) s.style.color = color;
      if (title) s.title = title;
      return s;
    };
    row.appendChild(span('time', clock(matchSeconds)));
    if (info.killer) row.appendChild(span('name', info.killer.name, info.killer.color));
    if (info.spell) row.appendChild(span('how', info.spell.icon, undefined, info.spell.name));
    if (info.hazard) row.appendChild(span('how', '🌋', undefined, `into the ${info.hazard}`));
    if (!info.killer && !info.spell && !info.hazard)
      row.appendChild(span('how', '💀', undefined, 'died'));
    row.appendChild(span('name', info.victim.name, info.victim.color));
    // Keep the reader's place if they've scrolled down to older kills.
    const atTop = this.feed.scrollTop <= 2;
    this.feed.prepend(row);
    if (!atTop) this.feed.scrollTop += row.offsetHeight + 4;
    while (this.feed.childElementCount > FEED_KEEP) this.feed.lastElementChild?.remove();
  }
}
