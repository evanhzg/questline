# Status line feed

A Claude Code status line that shows your 5-hour and weekly usage and sends them to Questline.

1. Mint a token for your account: `pnpm --filter @questline/web device-token <accountId> "my PC"`.
2. Set `QUESTLINE_URL` (for example `https://questline.example`) and `QUESTLINE_TOKEN` in your shell profile.
3. In `~/.claude/settings.json`:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node /path/to/questline/tools/statusline/questline-statusline.mjs"
  }
}
```

Every reading that changed is also appended to `~/.questline/usage.jsonl` (set `QUESTLINE_HOME` to change the folder), so it works before Questline runs. At most one reading a minute is posted. If Questline is down, the script prints the line and moves on.
