# Neon Nights Pinball

[![Best Pinball Game](https://make.fun/badge/best-pinball-game-20261208-1600.svg)](https://make.fun/bounty/best-pinball-game-20261208-1600)
[![Rank](https://make.fun/badge/best-pinball-game-20261208-1600/wudizhen11111/neon-nights-pinball-makefun/rank.svg)](https://make.fun/bounty/best-pinball-game-20261208-1600)
[![Reward](https://make.fun/badge/best-pinball-game-20261208-1600/wudizhen11111/neon-nights-pinball-makefun/reward.svg)](https://make.fun/bounty/best-pinball-game-20261208-1600)

An original pinball game that plays offline in a desktop browser from its own
files. Entry for the make.fun bounty "Make the best pinball game"
(`best-pinball-game-20261208-1600`).

## Play it

Open `game/index.html` in a desktop browser (Chrome recommended). No server,
no network, no install.

| Key | Action |
| --- | --- |
| Z or Left arrow | Left flipper |
| / (slash) or Right arrow | Right flipper |
| Click left/right half of the table | Flippers (mouse) |
| Hold SPACE, release | Charge and fire the plunger |
| R | Restart |
| P | Pause |
| M | Mute |

## Scoring

- Pop bumpers: **100** each
- Ramp (upper-left gate, ball loops over the top): **250**
- Standup targets (left wall): **150** each; all three: **JACKPOT +1000**
- Rollover lanes (top): **25** each; all three lit: **+500 and double scoring for 12 s**
- Slingshots: **50** each
- 3 balls per game. High score is kept in the browser.

## Files

- `main.ts` — the entrypoint the grader runs (Node 22, standard library
  only). It copies `game/` and `screenshots/` into `$MAKEFUN_OUTPUT_DIR`
  and writes `dossier.json` there. Run it yourself with
  `MAKEFUN_OUTPUT_DIR=out node main.ts`. Two runs write identical bytes.
- `game/` — the playable game as static files: `index.html`, `style.css`,
  `game.js` (canvas physics, fixed 120 Hz timestep, WebAudio beeps).
- `screenshots/` — 4 real renders of the game's own code, taken in headless
  Chromium. The `play`, `ramp` and `gameover` shots use the game's
  `?scene=` parameter, which stages a state the game can reach in normal
  play and pauses physics; it changes nothing about how the game plays.
- `vendor/makefun-game.ts` — the dossier builder (`makefun/dossier/v1`).

## Notes

- `vendor/makefun-game.ts` is the competition kit's dossier builder file,
  copied unchanged.
- The $1 USDC entry fee (once per account) is paid at submission time.
