import {
  FRIENDLY_FIRE,
  defineSettings,
  ffaTeamConfig,
  field,
  teamsTeamConfig,
  type GameModeDefinition,
  type SettingsOf,
} from '@gandaland/engine';
import { LAVA_ARENA_MODE_ID, LAVA_MAPS } from './maps.js';

export const LAVA_ARENA_MAX_PLAYERS = 8;

const isTeams = (s: Readonly<Record<string, unknown>>): boolean => s.format === 'teams';

const fields = {
  map: field.select({
    label: 'Map',
    default: 'classic',
    options: LAVA_MAPS.map((m) => ({ value: m.id, label: m.name })),
  }),
  format: field.select({
    label: 'Format',
    default: 'ffa',
    options: [
      { value: 'ffa', label: 'Free for all' },
      { value: 'teams', label: 'Teams' },
    ],
  }),
  teamCount: field.int({ label: 'Teams', min: 2, max: 4, default: 2, visibleIf: isTeams }),
  teamSize: field.int({
    label: 'Players per team',
    min: 1,
    max: 4,
    default: 2,
    visibleIf: isTeams,
  }),
  allowTeamPick: field.bool({
    label: 'Players choose their team',
    default: true,
    visibleIf: isTeams,
  }),
  friendlyFire: field.select({
    label: 'Friendly fire',
    help: 'What your spells do to teammates.',
    default: 'knockbackOnly',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'knockbackOnly', label: 'Knockback only' },
      { value: 'full', label: 'Full' },
    ],
    visibleIf: isTeams,
  }),
};

export const lavaArenaSettings = defineSettings(fields, {
  validate: (s) =>
    s.format === 'teams' && s.teamCount * s.teamSize > LAVA_ARENA_MAX_PLAYERS
      ? `Lava Arena supports at most ${LAVA_ARENA_MAX_PLAYERS} players (${s.teamCount} × ${s.teamSize} is too many)`
      : null,
});

export type LavaArenaSettings = SettingsOf<typeof fields>;

/** Shared by the server and client entries. */
export const lavaArenaDefinition: GameModeDefinition<LavaArenaSettings> = {
  id: LAVA_ARENA_MODE_ID,
  name: 'Lava Arena',
  description:
    'Wizards on a shrinking platform surrounded by lava. Knock everyone else in and be the last one standing.',
  minPlayers: 2,
  maxPlayers: LAVA_ARENA_MAX_PLAYERS,
  settings: lavaArenaSettings,
  teamConfig(s) {
    if (s.format === 'ffa') return ffaTeamConfig(FRIENDLY_FIRE.full);
    return teamsTeamConfig({
      count: s.teamCount,
      size: s.teamSize,
      allowTeamPick: s.allowTeamPick,
      friendlyFire: FRIENDLY_FIRE[s.friendlyFire],
    });
  },
  formatLabel(s) {
    return s.format === 'ffa' ? 'FFA' : Array<number>(s.teamCount).fill(s.teamSize).join('v');
  },
};
