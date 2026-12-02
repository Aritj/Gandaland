import {
  FRIENDLY_FIRE,
  defineSettings,
  ffaTeamConfig,
  field,
  teamsTeamConfig,
  type GameModeDefinition,
  type SettingsOf,
} from '@gandaland/engine';
import { LAVA_ARENA_CONFIG, type LavaArenaConfig } from './config.js';
import { RANDOM_MAP_ID } from './map-gen.js';
import { LAVA_ARENA_MODE_ID, LAVA_MAPS } from './maps.js';
import { LAVA_SPELLS } from './spells/index.js';

export const LAVA_ARENA_MAX_PLAYERS = 8;

const isTeams = (s: Readonly<Record<string, unknown>>): boolean => s.format === 'teams';

const fields = {
  map: field.select({
    label: 'Map',
    help: 'Random: a new symmetric layout every round, with lava lakes, moats and boulders.',
    default: RANDOM_MAP_ID,
    options: [
      { value: RANDOM_MAP_ID, label: 'Random (new layout each round)' },
      ...LAVA_MAPS.map((m) => ({ value: m.id, label: m.name })),
    ],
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
    help: 'Players can switch teams in the lobby. Off: only the host moves players.',
    default: true,
    visibleIf: isTeams,
  }),
  friendlyFire: field.select({
    label: 'Friendly fire',
    help: 'What your spells do to teammates. Off: nothing. Knockback only: they push them but deal no damage. Full: they hurt them too.',
    default: 'knockbackOnly',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'knockbackOnly', label: 'Knockback only' },
      { value: 'full', label: 'Full' },
    ],
    visibleIf: isTeams,
  }),
  rounds: field.int({
    label: 'Rounds',
    min: 1,
    max: 30,
    default: LAVA_ARENA_CONFIG.rounds.count,
  }),
  shrinkInterval: field.int({
    label: 'Platform shrinks every',
    help: 'Seconds between platform shrinks during a round.',
    min: 5,
    max: 60,
    step: 5,
    unit: 's',
    default: LAVA_ARENA_CONFIG.platform.shrinkIntervalSeconds,
  }),
  shopTime: field.int({
    label: 'Shop time',
    help: 'Time to buy and upgrade spells between rounds. Ends early once everyone is ready.',
    min: 10,
    max: 60,
    step: 5,
    unit: 's',
    default: LAVA_ARENA_CONFIG.rounds.shopSeconds,
  }),
  roundGold: field.int({
    label: 'Gold per round',
    help: 'Everyone gets this after each round, on top of gold for kills and surviving.',
    min: 0,
    max: 50,
    step: 5,
    default: LAVA_ARENA_CONFIG.economy.roundIncome,
  }),
  botDifficulty: field.select({
    label: 'Bot difficulty',
    help: 'For bots the host adds: how quickly they react, how well they aim and how often they save themselves.',
    default: 'normal',
    options: [
      { value: 'easy', label: 'Easy' },
      { value: 'normal', label: 'Normal' },
      { value: 'hard', label: 'Hard' },
    ],
  }),
  knockbackGrowth: field.bool({
    label: 'Knockback grows with damage taken',
    help: 'The more damage a wizard has taken, the further they fly.',
    default: LAVA_ARENA_CONFIG.physics.knockbackGrowth.enabled,
  }),
  fogOfWar: field.bool({
    label: 'Fog of war',
    help: "You only see enemies near your own team's wizards. Once your team is out of the round, you watch the rest of it.",
    default: LAVA_ARENA_CONFIG.fogOfWar,
  }),
};

export const lavaArenaSettings = defineSettings(fields, {
  validate: (s) =>
    s.format === 'teams' && s.teamCount * s.teamSize > LAVA_ARENA_MAX_PLAYERS
      ? `Lava Arena supports at most ${LAVA_ARENA_MAX_PLAYERS} players (${s.teamCount} × ${s.teamSize} is too many)`
      : null,
});

export type LavaArenaSettings = SettingsOf<typeof fields>;

/** Apply lobby settings on top of the balance config. */
export function configForSettings(
  s: LavaArenaSettings,
  base: LavaArenaConfig = LAVA_ARENA_CONFIG,
): LavaArenaConfig {
  return {
    ...base,
    platform: { ...base.platform, shrinkIntervalSeconds: s.shrinkInterval },
    physics: {
      ...base.physics,
      knockbackGrowth: { ...base.physics.knockbackGrowth, enabled: s.knockbackGrowth },
    },
    fogOfWar: s.fogOfWar,
    rounds: { ...base.rounds, count: s.rounds, shopSeconds: s.shopTime },
    economy: { ...base.economy, roundIncome: s.roundGold },
  };
}

/** Shared by the server and client entries. */
export const lavaArenaDefinition: GameModeDefinition<LavaArenaSettings> = {
  id: LAVA_ARENA_MODE_ID,
  name: 'Lava Arena',
  description:
    'Wizards on a shrinking platform surrounded by lava. Knock everyone else in and be the last one standing.',
  minPlayers: 2,
  maxPlayers: LAVA_ARENA_MAX_PLAYERS,
  settings: lavaArenaSettings,
  abilities: LAVA_SPELLS,
  bots: true,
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
