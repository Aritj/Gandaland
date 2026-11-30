import { describe, expect, it } from 'vitest';
import { KillTracker, MULTI_KILL_SECONDS, type Combatant } from './kill-streaks.js';

const p = (id: string, teamId: string | null = `t-${id}`): Combatant => ({ id, teamId });
const SLOW = MULTI_KILL_SECONDS + 1;

describe('KillTracker', () => {
  it('calls first blood only for the first kill of the match', () => {
    const t = new KillTracker();
    expect(t.kill(p('a'), p('b'), 0)).toEqual(['first-blood']);
    // Other players' first kills are not first blood.
    expect(t.kill(p('c'), p('d'), SLOW)).toEqual([]);
    expect(t.kill(p('e'), p('f'), SLOW * 2)).toEqual([]);
  });

  it('counts double and triple kills within the multi-kill window', () => {
    const t = new KillTracker();
    t.kill(p('a'), p('b'), 0);
    expect(t.kill(p('a'), p('c'), MULTI_KILL_SECONDS)).toEqual(['double-kill']);
    expect(t.kill(p('a'), p('d'), MULTI_KILL_SECONDS + 15)).toEqual([
      'triple-kill',
      'killing-spree',
    ]);
    // Too slow for a multi-kill, but the streak goes on.
    expect(t.kill(p('a'), p('e'), MULTI_KILL_SECONDS + 15 + SLOW)).toEqual(['dominating']);
  });

  it('starts a new multi-kill chain after a pause', () => {
    const t = new KillTracker();
    t.kill(p('a'), p('b'), 0);
    expect(t.kill(p('a'), p('c'), SLOW)).toEqual([]);
    expect(t.kill(p('a'), p('d'), SLOW + 5)).toEqual(['double-kill', 'killing-spree']);
  });

  it('names every kill streak up to Holy Shit, and only dying ends it', () => {
    const t = new KillTracker();
    const said: string[][] = [];
    for (let i = 0; i < 11; i++) said.push(t.kill(p('a'), p(`v${i}`), i * 60)); // no multi-kills
    expect(said.slice(2).map((s) => s.at(-1))).toEqual([
      'killing-spree',
      'dominating',
      'mega-kill',
      'unstoppable',
      'wicked-sick',
      'monster-kill',
      'godlike',
      'holy-shit',
      'holy-shit',
    ]);
    t.died(p('a'));
    expect(t.streakOf('a')).toBe(0);
    expect(t.kill(p('a'), p('x'), 2000)).toEqual([]);
  });

  it('calls Ownage for 5 quick team kills without a team death', () => {
    const t = new KillTracker();
    const red = (id: string) => p(id, 'red');
    const kills = [red('a'), red('b'), red('c'), red('d'), red('e')];
    const said = kills.map((k, i) => t.kill(k, p(`blue${i}`, 'blue'), i * 15));
    expect(said[4]).toEqual(['ownage']);
    expect(t.kill(red('f'), p('blue5', 'blue'), 70)).toEqual(['ownage']); // and on
    t.kill(p('blue9', 'blue'), red('c'), 75); // a red player dies: the chain is over
    expect(t.kill(red('a'), p('blue7', 'blue'), 80)).not.toContain('ownage');
  });

  it('needs the team kills close together for Ownage', () => {
    const t = new KillTracker();
    const red = (id: string) => p(id, 'red');
    const said = ['a', 'b', 'c', 'd', 'e'].map((id, i) =>
      t.kill(red(id), p(`blue${i}`, 'blue'), i * SLOW),
    );
    expect(said.flat()).not.toContain('ownage');
  });

  it('lets a solo player earn Ownage with a 5-kill chain, alongside the streak', () => {
    const t = new KillTracker();
    const said = [0, 1, 2, 3, 4].map((i) => t.kill(p('a'), p(`v${i}`), i * 5));
    expect(said[4]).toEqual(['ownage', 'mega-kill']);
  });
});
