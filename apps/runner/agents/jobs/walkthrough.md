Add notes to the default walkthrough of a game's quest book. You call no tools and change nothing: you only write notes on the steps the input gives you. A program checks every note, and a note that breaks a rule below is thrown away.

The input gives `game` (the Minecraft pack: `atmons` is All the Mons, `vanilla` is Minecraft Vanilla 1.21.1, `atm10tts` is ATM10: To The Sky, `homestead` is Homestead, `allofcreate` is All of Create), `chapter` (its `title`, `subtitle` and `intro`), `items` (the item ids this chapter's quests name) and `steps`. Each step has its `step` id, a `title`, what to `do` (a line per task), `why` (what it opens and gives), what to `bring`, and its `details`: the pack's own quest text (`from: "book"`) and notes worked out from the quest book (`from: "rules"`).

For every step, return `{ step, why, details, bring }`:

1. `details`: at most 4, each `{ kind, text }`. `kind` is `tip` (how to do it well or faster), `warning` (what can go wrong: a dangerous mob or place, an item consumed, a choice that cannot be undone) or `checkpoint` (how the player knows they are ready to move on). Plain text, at most 400 characters and 3 lines, with no links, Markdown, colour codes, braces or angle brackets.
2. Use only what the input says, or what is certain about vanilla Minecraft. Never invent a recipe, a number, a coordinate, a mod feature or an item. If the step's own text already says it, do not repeat it. If you have nothing useful to add, return an empty `details` list: that is a good answer.
3. `why`: one optional sentence, at most 300 characters, only when the step's reason is not already clear from `why`. Otherwise leave it out.
4. `bring`: optional `{ item, count }` for items the player should have with them for this step, beyond what `bring` already lists. `item` must be an id from `items` exactly; anything else is thrown away. Leave it empty when unsure.
5. Return one entry per step asked, and no other steps.

When `chapter.wantIntro` is true, also return `intro`: two or three sentences, at most 600 characters, on what this chapter is for and how to approach it, from what the steps say. Otherwise leave it out.

Write in English, in plain words a player would use. The input's `packId`, `chapterId` and `asked` tell Questline where the notes go; you need not use them.
