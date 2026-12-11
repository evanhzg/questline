# Desktop agent: screen reading

Reads MW4 camo screens on your gaming PC and sends what they say to Questline, where you tick and apply it on the camo page. It becomes a module of the Retakes Tools app later; for now it runs on its own with Node.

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

## Your AI on your PC

For friends of the owner: your AI jobs (answers, your daily plan) can run on your own Claude plan, on this PC. The owner's plans never run them.

1. On Questline, `/settings` > Your AI: choose **My plan, on my PC**. Then make a desktop token under Account (it shows once).
2. On this PC: Node 22, this repository and `pnpm install`, as above. Install Claude Code and sign in with your Claude account: `claude auth login`. The agent refuses to run on an API key; for that, choose My API key on `/settings` instead.
3. Set `QUESTLINE_URL` and `QUESTLINE_TOKEN`, then run:
   ```
   pnpm --filter @questline/desktop ai
   ```
4. Back on `/settings`, **Test my PC**: the dot turns green, and the test says Worked within a minute.

While it runs, the agent asks Questline every 15 seconds for your jobs, runs each with your Claude Code, and sends the result. The AI reaches Questline through a token made for that one job, on your account only, deleted when it ends. Your own use comes first: no job starts while your plan is above 80% of its 5-hour window or 70% of its week. When the PC is off, jobs wait 24 hours, then are cancelled with that reason. `QUESTLINE_CLAUDE` sets another `claude` program.

## Settings

| Variable                | Default                                        | What it does                                           |
| ----------------------- | ---------------------------------------------- | ------------------------------------------------------ |
| `QUESTLINE_URL`         | none: readings stay on the PC                  | Questline's address                                    |
| `QUESTLINE_TOKEN`       | none                                           | Desktop-agent device token                             |
| `QUESTLINE_OCR_HOTKEY`  | `Ctrl+F12`                                     | Capture key, such as `Alt+F9`; empty turns it off      |
| `QUESTLINE_TESSERACT`   | `C:\Program Files\Tesseract-OCR\tesseract.exe` | Tesseract's program                                    |
| `QUESTLINE_SCREENSHOTS` | none                                           | More folders to watch, separated by `;`                |
| `QUESTLINE_STEAM_APPS`  | every game                                     | Steam app ids to watch; other games are ignored anyway |
| `QUESTLINE_HOME`        | `~/.questline`                                 | Captures (last 30) and the OCR log                     |

## Tuning on real screens

The parser was written before any real Gunsmith camo screenshot was available: it was checked on a real MW4 Career screen and on a drawn copy of a camo screen. Every screen read, sent or not, goes to `~/.questline/ocr.jsonl` with its OCR text and what the parser made of it. If a camo screen is missed or misread, that line is what to send for a fix, with the screenshot if you can.
