import {
  FRIENDLY_FIRE,
  defineSettings,
  field,
  teamsTeamConfig,
  type GameModeDefinition,
  type SettingsOf,
} from '@gandaland/engine';
import { HOOK_ABILITIES } from './abilities.js';
import { HOOK_ARENA_CONFIG, type HookArenaConfig } from './config.js';
import { HOOK_ITEMS } from './items/index.js';
import { HOOK_ARENA_MODE_ID, HOOK_MAPS } from './maps.js';

export const HOOK_ARENA_MAX_TEAM_SIZE = 5;

const fields = {
  map: field.select({
    label: 'Map',
    default: HOOK_MAPS[0]?.id ?? 'gorge',
    options: HOOK_MAPS.map((m) => ({ value: m.id, label: m.name })),
  }),
  teamSize: field.int({
    label: 'Players per team',
    min: 1,
    max: HOOK_ARENA_MAX_TEAM_SIZE,
    default: 2,
  }),
  allowTeamPick: field.bool({
    label: 'Players choose their team',
    help: 'Players can switch teams in the lobby. Off: only the host moves players.',
    default: true,
  }),
  killsToWin: field.int({
    label: 'Kills to win',
    help: 'The first team to this many kills wins.',
    min: 5,
    max: 60,
    step: 5,
    default: HOOK_ARENA_CONFIG.match.killsToWin,
  }),
  fogOfWar: field.bool({
    label: 'Fog of war',
    help: 'You only see enemies near your team, your wards and your flares.',
    default: true,
  }),
  hookAllies: field.bool({
    label: 'Hooks catch teammates',
    help: 'Pull a teammate out of trouble (or out of an enemy hook). Off: your hook flies through them.',
    default: true,
  }),
  respawnTime: field.int({
    label: 'Respawn time',
    min: 1,
    max: 20,
    unit: 's',
    default: HOOK_ARENA_CONFIG.match.respawnSeconds,
  }),
  runeEvery: field.int({
    label: 'A rune every',
    help: 'Seconds between runes drifting down the river.',
    min: 10,
    max: 90,
    step: 5,
    unit: 's',
    default: HOOK_ARENA_CONFIG.runes.everySeconds,
  }),
  botDifficulty: field.select({
    label: 'Bot difficulty',
    help: 'For bots the host adds: how quickly they react and how well they aim.',
    default: 'normal',
    options: [
      { value: 'easy', label: 'Easy' },
      { value: 'normal', label: 'Normal' },
      { value: 'hard', label: 'Hard' },
    ],
  }),
};

export const hookArenaSettings = defineSettings(fields);

export type HookArenaSettings = SettingsOf<typeof fields>;

/** Apply lobby settings on top of the balance config. */
export function configForSettings(
  s: HookArenaSettings,
  base: HookArenaConfig = HOOK_ARENA_CONFIG,
): HookArenaConfig {
  return {
    ...base,
    runes: { ...base.runes, everySeconds: s.runeEvery },
    match: { ...base.match, killsToWin: s.killsToWin, respawnSeconds: s.respawnTime },
  };
}

/** Shared by the server and client entries. */
export const hookArenaDefinition: GameModeDefinition<HookArenaSettings> = {
  id: HOOK_ARENA_MODE_ID,
  name: 'Hook Arena',
  description:
    'Two teams, a river between them, and chained hooks that bounce off the rocks. Drag your enemies across and be the first team to the kill goal.',
  minPlayers: 2,
  maxPlayers: 2 * HOOK_ARENA_MAX_TEAM_SIZE,
  settings: hookArenaSettings,
  abilities: HOOK_ABILITIES,
  items: HOOK_ITEMS,
  bots: true,
  teamConfig: (s) =>
    teamsTeamConfig({
      count: 2,
      size: s.teamSize,
      allowTeamPick: s.allowTeamPick,
      // Hooks pull teammates (knockback) but never hurt them.
      friendlyFire: s.hookAllies ? FRIENDLY_FIRE.knockbackOnly : FRIENDLY_FIRE.off,
    }),
  formatLabel: (s) => `${s.teamSize}v${s.teamSize}`,
};
