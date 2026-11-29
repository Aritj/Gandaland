# Adding a game mode

A game mode is a self-contained package under `packages/modes/<id>/`. The engine, the server,
the client and other modes don't change: you register the new mode in two lists and you're done.

This guide walks through the real **Sandbox** mode (`packages/modes/sandbox`), the smallest
complete example.

> The `onCast` hook used below is temporary: milestone 4 introduces the engine's ability system
> (`defineAbility`), and this guide will be updated then.

## 1. Create the package

```
packages/modes/my-mode/
  package.json      name "@gandaland/mode-my-mode", exports ".", "./server", "./client"
  tsconfig.json     copy from sandbox
  maps/*.json       your map(s): see adding-a-map.md
  src/
    definition.ts   shared: id, name, settings, team layout   (server + client)
    match.ts        the rules: a MatchController                 (server only)
    server.ts       server entry                                 (server only)
    client.ts       client entry: renderers, HUD, keys           (client only)
    index.ts        re-exports definition.ts
```

The three entry points keep the server bundle free of rendering code. Copy `package.json` and
`tsconfig.json` from `packages/modes/sandbox`, change the name, and run `pnpm install`.

## 2. Define settings and teams (`definition.ts`)

Declare the lobby settings once. That one declaration gives you server-side validation (Zod), a
TypeScript type, and the auto-generated settings form in the lobby. No UI code needed.

```ts
const fields = {
  dummies: field.int({ label: 'Practice dummies', min: 0, max: 8, default: 3 }),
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
    default: 'full',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'knockbackOnly', label: 'Knockback only' },
      { value: 'full', label: 'Full' },
    ],
    visibleIf: (s) => s.format === 'teams', // only shown when it matters
  }),
};
export const sandboxSettings = defineSettings(fields /*, { validate: (s) => ... } */);
export type SandboxSettings = SettingsOf<typeof fields>;
```

Field kinds: `field.select`, `field.int` (min/max/step/unit), `field.bool`. Each takes `label`,
`default`, an optional `help` tooltip and `visibleIf`. Cross-field rules go in `validate` and
return an error message or `null`.

Then the definition shared by server and client:

```ts
export const sandboxDefinition: GameModeDefinition<SandboxSettings> = {
  id: 'sandbox',
  name: 'Sandbox',
  description: 'An open meadow with practice dummies.',
  minPlayers: 1,
  maxPlayers: 8,
  settings: sandboxSettings,
  teamConfig: (s) =>
    s.format === 'ffa'
      ? ffaTeamConfig()
      : teamsTeamConfig({
          count: 2,
          size: 4,
          allowTeamPick: true,
          friendlyFire: FRIENDLY_FIRE[s.friendlyFire],
        }),
  formatLabel: (s) => (s.format === 'ffa' ? 'FFA' : 'Teams'), // shown in the lobby list
};
```

`teamConfig` drives the lobby UI: FFA shows a player list with color picking, and teams show
team columns with join, move, shuffle and balance. The lobby also validates team sizes before
start.

## 3. Write the rules (`match.ts`)

A `MatchController` owns one running match. The server's match runner handles the clock,
network, input queues, prediction acks and snapshots. You handle the rules.

```ts
export class SandboxMatch implements MatchController {
  readonly world: World;

  constructor(ctx: MatchContext, settings: SandboxSettings) {
    // ctx.players have their team and color assigned; ctx.teams and ctx.friendlyFire too.
    this.world = new World({
      map: SANDBOX_MAP,
      teams: new Teams(ctx.teams, ctx.friendlyFire),
      config: { seed: ctx.seed },
    });
    this.units = spawnPlayerUnits(this.world, ctx, () => ({ moveSpeed: 240 })); // teams grouped
  }

  tick(dt: number) {
    this.world.step(dt); // movement, collisions, hazards
    // ...your rules: respawns, timers, scoring, win conditions
  }

  result() {
    return null; // return a MatchResult to end the match and send everyone to the lobby
  }

  controlledUnit(playerId) { ... }   // the unit move/stop commands go to
  players() { ... }                  // current roster (PlayerInfo[])
  onPlayerLeave(playerId) { ... }
  onModeMessage(playerId, name, payload) { ... }  // your own client→server messages
  serializeForPlayer(playerId) { ... }            // per-player state sent with each snapshot
  onCast(playerId, slot, target) { ... }          // temporary, see note above
}
```

Rules of thumb:

- Use the world's helpers (`dealDamage`, `applyKnockback`, `isEnemy`, `canAffect`): they apply
  friendly fire and kill credit for you.
- Subscribe to `world.events` (`damage`, `knockback`, `death`) for scoring.
- Validate `onModeMessage` payloads: they come from the network.

## 4. Entry points

```ts
// server.ts
export const sandboxServer: ServerGameMode<SandboxSettings> = {
  ...sandboxDefinition,
  createMatch: (ctx, settings) => new SandboxMatch(ctx, settings),
};

// client.ts
export const sandboxClient: ClientGameMode<SandboxSettings> = {
  ...sandboxDefinition,
  registerRenderers(registry) {
    registry.register('dummy', unitRenderer); // renderKey → how entities are drawn
  },
  // optional: controlHints, attach(ctx) for HUD widgets/keys, onModeMessage
};
```

## 5. Register the mode

Add one line to each registry, and the dependency to each package:

- `packages/server/src/modes.ts`: `SERVER_MODES`
- `packages/client/src/modes.ts`: `CLIENT_MODES`

```sh
pnpm --filter @gandaland/server add "@gandaland/mode-my-mode@workspace:*"
pnpm --filter @gandaland/client add "@gandaland/mode-my-mode@workspace:*"
```

## 6. Test it

- Add a `src/*.test.ts` next to your code: settings parsing, `teamConfig`, and your rules
  (create a match with a hand-built `MatchContext`, `tick()` it, assert). See
  `packages/server/src/server.test.ts` for running a mode through the real `MatchRunner`.
- `pnpm dev`, create a lobby, and pick your mode from the dropdown.
