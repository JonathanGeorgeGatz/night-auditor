# The Night Auditor — free giveaway from "Build It With AI" (Episode 54)

The booking channels bill a small inn every month, and most inns pay on faith, because checking
one statement means comparing three files by hand. This tool is the evening you never have: it
audits the channel's commission statement against your own reservation list and your own signed
terms, line by line.

**Live:** https://jonathangeorgegatz.github.io/night-auditor/ · **All tools:** https://jonathangeorgegatz.github.io/tools/

## What's in this folder
- `tool.html` — the auditor. One file. Open it in any browser. No internet, no account, nothing
  you drop on it leaves your machine.
- `SPEC.md` — the written contract the page obeys (the rules were written before the code).
- `checker.py` — the independent second implementation (Python), sharing no code with the page.
  Run: `python3 checker.py reservations.csv statement.csv terms.csv`
- `engine.js` — the page's engine, as shipped (a pure function; the page embeds this exact code).
- `v1.html` / `engine_v1.js` — the first uncontracted build, kept verbatim: statement-only,
  one soothing average, duplicates counted twice.
- `v2.html` / `engine_v2.js` — the second uncontracted build, kept verbatim: joins by guest
  name, 15% flat for everyone, contract-covered charges called theft, a 1.6× "exposure
  multiplier" from nowhere.
- `sample/` — the fictional Harborlight Inn & Cottages: `reservations.csv` (a year, 284 rows),
  `statement.csv` (177 lines), `terms.csv`, and `wrecked_statement.csv` (a mangled export the
  tool refuses to audit — try it and watch it withhold).
- `PROMPTS.txt` / `prompts.html` — the exact prompts from the episode.

## How to run it on your own statements
1. Open `tool.html`. Press **Try the sample inn** to see a full audit on made-up data.
2. Export your reservation list as CSV with columns:
   `Reservation, Guest, Channel, Check In, Check Out, Room Revenue, Status, Cancelled On`
   (Status is `stayed`, `cancelled` or `no-show`.)
3. Export or retype the channel's commission statement:
   `Line, Channel, Reservation, Guest, Stay Revenue, Commission`
4. Write your terms file once — one row per channel:
   `Channel, Rate, Pay For` where Pay For is `stays` or `all bookings`. Your contract or
   extranet settings page has both answers.
5. Drop all three on the page, set the dials the way YOUR agreements read, and audit.

If your export names its columns differently, hand your file and the contract prompt from
`PROMPTS.txt` to an AI assistant and tell it what your software calls things.

## Honest limits
- The audit is only as true as your terms file. If your agreement really does bill cancellations,
  say `all bookings` and the page will leave those charges alone.
- It compares revenue and commission; it does not know about taxes, fees invoiced separately, or
  currency conversion. One currency per run.
- A flagged line is a question for your channel rep, not a verdict. Channels fix billing errors
  for people who show up with line numbers.
- The sample inn and its booking channels are fictional. Any resemblance is coincidence.

Found a bug? Ask the AI to fix it — and make it prove the fix on the numbers, the way the
episode does, not with reassurance.
