# Desktop agent: screen reading and CS2 demos

Reads MW4 camo screens and CS2 demos on your gaming PC. For screens, it sends what they say to Questline, where you tick and apply it on the camo page. It becomes a module of the Retakes Tools app later; for now it runs on its own with Node.

It only reads pixels the screen already shows: a screenshot from Steam, or a copy of the game window when you press the hotkey. It never opens, reads or injects into the game process. Only the text goes to Questline; the image stays on your PC.

## How a screen is read

1. **Text**: Windows' built-in OCR reads the labels (weapon and camo names, challenge text).
2. **Counters**: Tesseract reads the "23/50" counters, which Windows OCR misses in MW4's font. MW4 writes zero with a slash, which Tesseract takes for a 6; the agent checks each 6's shape and puts the zero back.
3. **Meaning**: the MW4 pack's parser (`packages/adapters/mw4/src/screen.ts`) finds the weapon, pairs each camo with the counter nearest to it, and tells the mode from the counter's target (a challenge counts to a different number in Multiplayer, DMZ and Warzone). A screen with no weapon from the pack is ignored and never sent.
4. **Review**: Questline parses the text again on its side and keeps the reading on the camo page. Sure fields come ticked; unsure ones, and anything lower than what you have, wait for your tick.

## Set up (once)

1. Node 22 and this repository on the PC, then `pnpm install`.
2. Tesseract: `winget install UB-Mannheim.TesseractOCR`. Another install folder: set `QUESTLINE_TESSERACT` to its `tesseract.exe`.
3. A device token: `pnpm --filter @questline/web device-token <accountId> "gaming PC"` on the server (the status-line token works too).
4. Set `QUESTLINE_URL` (the site's address) and `QUESTLINE_TOKEN` in your environment.
5. `pnpm --filter @questline/desktop check` shows what the agent found.

## Use

`pnpm --filter @questline/desktop start`, then in game:

- **F12**, Steam's screenshot key: the agent watches Steam's screenshot folders and reads each new one.
- **Ctrl+F12**, the agent's hotkey: it copies the game window and reads it. This works in borderless or windowed mode; in exclusive fullscreen the copy may be black, so use F12 there.

A Windows notification says what was read; clicking it opens the camo page.

`pnpm --filter @questline/desktop read <image>` reads one file and prints the result without sending it (add `--send` to send it).

## CS2 demos

While `start` runs, the agent reads each new CS2 match's demo on this PC with demoparser2 and sends Questline the round events: kills and deaths with where they happened, damage, grenades, flashes, the bomb, trades, and where every player stood every 5 seconds. The demo itself never leaves the PC. A Windows notification gives your line (for example "anubis win 13-4: 21-12, ADR 95, KAST 76%"), and the match shows a demo tag on `/coach`.

- **FACEIT**: in the match room, download the demo. The agent finds it in Downloads (`1-<match id>-1-1.dem.gz` or `.dem.zst`), unpacks a copy, reads it and deletes the copy; your download stays where it is. Once Questline has FACEIT's Downloads API (`FACEIT_DOWNLOADS_TOKEN` on the server), the agent also fetches your FACEIT demos itself, every 10 minutes.
- **Premier and Competitive**: in CS2, Watch > Your Matches > Download. The game saves `match730_*.dem` in its replays folder, in whichever Steam library holds CS2, and the agent reads it from there. Steam's own links need a game-coordinator login, which Questline does not use.

Only demos from the last 90 days are read, each once. A FACEIT match Questline has not listed yet is tried again every 15 minutes for two days. A demo you did not play in is left out. The agent keeps what it handled in `~/.questline/demos.json`; delete a line to read that demo again. A 30-round demo takes about 5 seconds and 0.5 GB of memory to read.

`pnpm --filter @questline/desktop demo <file>` reads one demo and prints each player's line (K-D, ADR, KAST, HS %, opening duels, trades, clutches, utility damage, enemies flashed) without sending it; add `--send` to send it. These are the game's own numbers: on a real FACEIT match, kills, deaths, ADR and headshots matched the game's scoreboard for all ten players. Enemies flashed counts blinds of a second or more, so it can differ from the scoreboard by one or two.

## Your AI on your PC

For friends of the owner: your AI jobs (answers, your daily plan) can run on your own Claude or Google AI plan, on this PC. The owner's plans never run them.

1. Install Claude Code and sign in with your Claude account (`claude auth login`), or Antigravity and sign in with your Google account (run `agy` once). Both is fine. Claude Code refuses to run on an API key; for that, choose My API key on `/settings` instead.
2. On Questline, `/settings` > Your AI: choose **My plan, on my PC**. **Download for Windows** gets `questline-agent.exe`; **Connect my PC** shows a connection code, once.
3. Start `questline-agent.exe` and paste the code. Windows may say the program is unsigned: More info, Run anyway. Keep the window open while you want your jobs to run. `--reconnect` asks for a new code.
4. Back on `/settings`, **Test my PC**: the dot turns green, and the test says Worked within a minute.

While it runs, the agent asks Questline every 15 seconds for your jobs, runs each with Claude Code (or Antigravity when Claude Code is busy or missing), and sends the result. The AI reaches Questline through a token made for that one job, on your account only, deleted when it ends; under Antigravity it may only call that job's Questline tools. Your own use comes first: Claude Code takes no job while your plan is above 80% of its 5-hour window or 70% of its week, and Antigravity none for an hour after it says its quota is used up. When the PC is off, jobs wait for it. `QUESTLINE_CLAUDE` and `QUESTLINE_AGY` set other programs. The agent keeps its code in `%APPDATA%\Questline\agent.json`.

From this repository instead (Node 22, `pnpm install`): set `QUESTLINE_URL` and `QUESTLINE_TOKEN` (a desktop token from Account), then `pnpm --filter @questline/desktop ai`. `pnpm --filter @questline/desktop build:exe` builds the program on Windows; the "Agent release" workflow publishes it for each new desktop version.

## Settings

| Variable                | Default                                        | What it does                                           |
| ----------------------- | ---------------------------------------------- | ------------------------------------------------------ |
| `QUESTLINE_URL`         | none: readings stay on the PC                  | Questline's address                                    |
| `QUESTLINE_TOKEN`       | none                                           | Desktop-agent device token                             |
| `QUESTLINE_OCR_HOTKEY`  | `Ctrl+F12`                                     | Capture key, such as `Alt+F9`; empty turns it off      |
| `QUESTLINE_TESSERACT`   | `C:\Program Files\Tesseract-OCR\tesseract.exe` | Tesseract's program                                    |
| `QUESTLINE_SCREENSHOTS` | none                                           | More folders to watch, separated by `;`                |
| `QUESTLINE_STEAM_APPS`  | every game                                     | Steam app ids to watch; other games are ignored anyway |
| `QUESTLINE_HOME`        | `~/.questline`                                 | Captures (last 30), the OCR log and the demos read     |
| `QUESTLINE_CS2_DEMOS`   | on                                             | `0` stops reading CS2 demos                            |
| `QUESTLINE_DEMOS`       | none                                           | More demo folders to watch, separated by `;`           |

## Tuning on real screens

The parser was written before any real Gunsmith camo screenshot was available: it was checked on a real MW4 Career screen and on a drawn copy of a camo screen. Every screen read, sent or not, goes to `~/.questline/ocr.jsonl` with its OCR text and what the parser made of it. If a camo screen is missed or misread, that line is what to send for a fix, with the screenshot if you can.
