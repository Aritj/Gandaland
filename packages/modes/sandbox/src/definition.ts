import {
  FRIENDLY_FIRE,
  defineSettings,
  ffaTeamConfig,
  field,
  parseMap,
  teamsTeamConfig,
  type GameModeDefinition,
  type MapDefinition,
  type SettingsOf,
} from '@gandaland/engine';
import { LAVA_SPELLS } from '@gandaland/mode-lava-arena';
import meadow from '../maps/meadow.json';

export const SANDBOX_MODE_ID = 'sandbox';
export const SANDBOX_MAP: MapDefinition = parseMap(meadow);

const MAX_SPELL_LEVEL = Math.max(...LAVA_SPELLS.list().map((s) => s.levels.length));

const fields = {
  dummies: field.int({
    label: 'Practice dummies',
    help: 'Stationary targets that respawn after dying. Place and remove more in the match.',
    min: 0,
    max: 8,
    default: 3,
  }),
  spellLevel: field.int({
    label: 'Starting spell level',
    help: 'Level of the starting spells. In the match, the sandbox panel adds any spell and changes levels.',
    min: 1,
    max: MAX_SPELL_LEVEL,
    default: 1,
  }),
  format: field.select({
    label: 'Format',
    default: 'ffa',
    options: [
      { value: 'ffa', label: 'Free for all' },
      { value: 'teams', label: 'Two teams' },
    ],
  }),
  friendlyFire: field.select({
    label: 'Friendly fire',
    help: 'What your spells do to teammates. Off: nothing. Knockback only: they push them but deal no damage. Full: they hurt them too.',
    default: 'full',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'knockbackOnly', label: 'Knockback only' },
      { value: 'full', label: 'Full' },
    ],
    visibleIf: (s) => s.format === 'teams',
  }),
};

export const sandboxSettings = defineSettings(fields);
export type SandboxSettings = SettingsOf<typeof fields>;

export const SANDBOX_MAX_PLAYERS = 8;

export const sandboxDefinition: GameModeDefinition<SandboxSettings> = {
  id: SANDBOX_MODE_ID,
  name: 'Sandbox',
  description:
    'An open meadow for trying out the Lava Arena spells: add any spell, change its level, turn cooldowns off, place dummies. No rounds, no lava.',
  minPlayers: 1,
  maxPlayers: SANDBOX_MAX_PLAYERS,
  settings: sandboxSettings,
  abilities: LAVA_SPELLS,
  teamConfig(s) {
    if (s.format === 'ffa') return ffaTeamConfig(FRIENDLY_FIRE.full);
    return teamsTeamConfig({
      count: 2,
      size: SANDBOX_MAX_PLAYERS / 2,
      allowTeamPick: true,
      friendlyFire: FRIENDLY_FIRE[s.friendlyFire],
    });
  },
  formatLabel(s) {
    return s.format === 'ffa' ? 'FFA' : 'Teams';
  },
};
