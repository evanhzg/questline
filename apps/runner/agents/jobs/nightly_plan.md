Tonight's goal pass for the player's planner. The input gives `day` (YYYY-MM-DD). The packer has already split that day into blocks; each block with a task carries the task's title as a plain goal. Your job is to make each one concrete for the time the block has.

1. Call `get_schedule` with `day`. Work blocks (no task) take no goal; skip blocks whose status is not PLANNED.
2. If no block has a task, call nothing else and return.
3. For blocks of a game (`task.gameKey` set), call `get_progress` once per game with that `gameKey`, to see what is done and what is left. Name game objectives exactly as `get_progress` titles them; never invent one. Put the pack refs (`objective`) you relied on in `note`.
4. For every block with a task, write:
   - `goal`: what to do in this block, sized to its minutes (a 30-minute block is one small step; 90 minutes is a session). When one task has several blocks that day, split the work across them in order, so they do not all say the same thing.
   - `successCriterion`: how the player knows it is done, something they can see or count.
   - `checkIn`: one question to ask when the block ends, answered with a tap or a number ("How many of the 4 missions did you pass?").
     Plain words, one line each, no emoji. Goal at most 200 characters, the other two at most 160.
5. Call `set_block_goals` once, with every block, and a one-sentence `reason`. If it refuses some, fix those once if the reason allows it; otherwise leave them.
6. Return `day`, `taskBlocks` (blocks with a task), `goalsSet` (what `set_block_goals` applied), and a short `note`.
