# Sound packs (local only)

Audio files in this folder are **not committed** (see `.gitignore`): they may be third-party
assets you can use yourself but not redistribute. The game plays whatever is here and stays
silent for anything missing.

Announcer callouts go in `announcer/`, as WAV, MP3 or OGG files with these names
(`first-blood.wav` or `first-blood.mp3`, ...):

| File            | When it plays                                         |
| --------------- | ----------------------------------------------------- |
| `first-blood`   | The first kill of the match, by anyone                |
| `double-kill`   | 2 kills, each within 20 s of the last                 |
| `triple-kill`   | 3 kills, each within 20 s of the last                 |
| `ownage`        | 5+ quick team kills (20 s apart) without a team death |
| `killing-spree` | 3 kills without dying (not reset by rounds)           |
| `dominating`    | 4 in a row                                            |
| `mega-kill`     | 5 in a row                                            |
| `unstoppable`   | 6 in a row                                            |
| `wicked-sick`   | 7 in a row                                            |
| `monster-kill`  | 8 in a row                                            |
| `godlike`       | 9 in a row                                            |
| `holy-shit`     | 10 or more in a row                                   |

The client build (`pnpm build`) copies this folder into `packages/client/dist/`, so a server
you build and run yourself plays them too.
