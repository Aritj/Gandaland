import { describe, expect, it } from 'vitest';
import { FRIENDLY_FIRE } from '../teams/teams.js';
import { ModeRegistry, ffaTeamConfig, playersByTeam, teamsTeamConfig } from './game-mode.js';
import { defineSettings, field } from './settings.js';

const spec = defineSettings(
  {
    format: field.select({
      label: 'Format',
      default: 'ffa',
      options: [
        { value: 'ffa', label: 'FFA' },
        { value: 'teams', label: 'Teams' },
      ],
    }),
    teamCount: field.int({
      label: 'Teams',
      min: 2,
      max: 4,
      default: 2,
      visibleIf: (s) => s.format === 'teams',
    }),
    hardcore: field.bool({ label: 'Hardcore', default: false }),
  },
  { validate: (s) => (s.hardcore && s.format === 'ffa' ? 'Hardcore needs teams' : null) },
);

describe('defineSettings', () => {
  it('derives defaults', () => {
    expect(spec.defaults).toEqual({ format: 'ffa', teamCount: 2, hardcore: false });
  });

  it('fills missing keys, drops unknown ones', () => {
    expect(spec.parse({ format: 'teams', evil: true })).toEqual({
      ok: true,
      value: { format: 'teams', teamCount: 2, hardcore: false },
    });
  });

  it('rejects out-of-range and wrong-type values', () => {
    expect(spec.parse({ teamCount: 9 }).ok).toBe(false);
    expect(spec.parse({ teamCount: 2.5 }).ok).toBe(false);
    expect(spec.parse({ format: 'chaos' }).ok).toBe(false);
    expect(spec.parse({ hardcore: 'yes' }).ok).toBe(false);
    expect(spec.parse('nonsense').ok).toBe(false);
  });

  it('runs cross-field validation', () => {
    expect(spec.parse({ hardcore: true })).toEqual({ ok: false, error: 'Hardcore needs teams' });
    expect(spec.parse({ hardcore: true, format: 'teams' }).ok).toBe(true);
  });

  it('exposes field metadata with visibility rules', () => {
    expect(spec.fields.map((f) => f.key)).toEqual(['format', 'teamCount', 'hardcore']);
    expect(spec.isVisible('teamCount', { ...spec.defaults })).toBe(false);
    expect(spec.isVisible('teamCount', { ...spec.defaults, format: 'teams' })).toBe(true);
    expect(spec.isVisible('hardcore', spec.defaults)).toBe(true);
  });
});

describe('team configs', () => {
  it('builds team slots from presets', () => {
    const cfg = teamsTeamConfig({
      count: 3,
      size: 2,
      allowTeamPick: true,
      friendlyFire: FRIENDLY_FIRE.off,
    });
    expect(cfg.teams.map((t) => [t.id, t.name, t.size])).toEqual([
      ['team-1', 'Red', 2],
      ['team-2', 'Blue', 2],
      ['team-3', 'Green', 2],
    ]);
    expect(ffaTeamConfig().teams).toEqual([]);
  });

  it('groups match players by team in team order', () => {
    const groups = playersByTeam({
      teams: [
        { id: 'a', name: 'A', color: 0 },
        { id: 'b', name: 'B', color: 0 },
        { id: 'c', name: 'C', color: 0 },
      ],
      players: [
        { id: '1', name: '1', teamId: 'b', color: 0 },
        { id: '2', name: '2', teamId: 'a', color: 0 },
        { id: '3', name: '3', teamId: 'b', color: 0 },
      ],
      friendlyFire: FRIENDLY_FIRE.full,
      seed: 1,
    });
    expect(groups.map((g) => [g.team.id, g.players.map((p) => p.id)])).toEqual([
      ['a', ['2']],
      ['b', ['1', '3']],
    ]);
  });
});

describe('ModeRegistry', () => {
  it('looks modes up by id and rejects duplicates', () => {
    const reg = new ModeRegistry([{ id: 'x' }, { id: 'y' }]);
    expect(reg.get('y')).toEqual({ id: 'y' });
    expect(reg.default.id).toBe('x');
    expect(() => new ModeRegistry([{ id: 'x' }, { id: 'x' }])).toThrow(/Duplicate/);
  });
});
