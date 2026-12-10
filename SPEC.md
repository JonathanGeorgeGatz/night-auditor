# EP54 — The Night Auditor — SPEC (frozen before any implementation; tie-breaks live HERE)

A single-file offline web tool for small independent lodging (inns, B&Bs, cabin rentals). Drop in
(1) the reservation list from your own system — the register of record, (2) the booking channel's
commission statement, and (3) your own one-page record of what each channel agreement says. Every
statement line has to get past all three: commission billed on a stay that was cancelled, billed
twice, billed at more than the agreed rate, billed on revenue the register never saw, or billed
for a guest who booked direct — each is found, priced, and cited by file and line.

## Inputs

### reservations.csv — columns (header, case-insensitive, trimmed): Reservation, Guest, Channel, Check In, Check Out, Room Revenue, Status, Cancelled On
- `Reservation`: non-empty id. Duplicate id (trim + case-fold) → FIRST row kept, later rows
  refused ("duplicate reservation id — the first row was kept").
- `Guest`: free text.
- `Channel`: non-empty (trimmed; compared case-folded). Blank → refused ("no channel").
- `Check In`, `Check Out`: dates `YYYY-MM-DD`, real calendar days (Gregorian leap rule).
  Unreadable or not a real day → refused. `Check Out` ≤ `Check In` → refused
  ("checkout on or before check-in").
- `Room Revenue`: money > 0 (integer cents). Unreadable or ≤ 0 → refused.
- `Status`: trim + lowercase ∈ {stayed, cancelled, no-show}. Anything else → refused.
- `Cancelled On`: when Status = cancelled: required, a real date → otherwise refused
  ("a cancellation with no readable date"). When Status ≠ cancelled: must be blank → otherwise
  refused ("a cancellation date on a non-cancelled row").

### statement.csv — the channel's commission statement. Columns: Line, Channel, Reservation, Guest, Stay Revenue, Commission
- `Line`: non-empty id. Duplicate line id (trim + case-fold) → FIRST row kept, later rows refused
  ("duplicate line id — the first row was kept").
- `Channel`: non-empty (trimmed; compared case-folded). Blank → refused ("no channel").
- `Reservation`: free text id (trimmed; compared case-folded). Blank allowed → rung 2.
- `Guest`: free text.
- `Stay Revenue`: money > 0. Unreadable or ≤ 0 → refused.
- `Commission`: money > 0. Unreadable or ≤ 0 → refused ("no readable commission").

### terms.csv — the owner's own record of each channel agreement. Columns: Channel, Rate, Pay For
- `Channel`: non-empty; duplicate (case-fold) → first kept, later refused.
- `Rate`: percent, > 0 and ≤ 100, up to 2 decimals ("15", "18.25"). Stored in integer basis
  points (hundredths of a percent): "15" → 1500. Unreadable or out of range → refused.
- `Pay For`: trim + lowercase ∈ {stays, all bookings} → anything else refused.
  "stays" = commission is owed only on stays that happened (plus late cancellations per the
  dial below). "all bookings" = the agreement charges every booking, cancelled or not.

## Money, dates & arithmetic (both implementations, exactly)
- Money in INTEGER CENTS. `money(s)`: /^\s*\$?\s*(\d[\d,]*)(?:\.(\d{1,2}))?\s*$/ (no negatives).
- `halfUpDiv(a,b) = floor((2a+b)/(2b))`, a ≥ 0, b > 0. Percent display in tenths:
  `pct_tenths(part, base) = halfUpDiv(part*1000, base)` (0 when base is 0).
- Allowed commission for a statement line whose reservation R is kept and whose channel's terms
  row is kept: `allowed = halfUpDiv(R.roomRevenue * rateBp, 10000)` — ALWAYS from the REGISTER's
  revenue, never the statement's.
- Dates: `YYYY-MM-DD` → epoch days (days since 1970-01-01 UTC); differences are plain integer
  subtraction.

## Ids
Reservation ids, line ids and channel names compare trimmed and case-folded. No whitespace
collapsing inside.

## HELD (before the ladder)
A kept statement line whose reservation id (folded, non-blank) already appeared on an EARLIER
kept line, AND whose channel (folded), Stay Revenue and Commission all equal that earlier line's,
is HELD: the export glitched the same line in twice. Shown on its own shelf {line, id}, counted
once (the earlier line), never in any total, never refused.

## The ladder — one verdict per kept, non-HELD statement line, tested in this exact order, first match wins
Let T = the kept terms row for the line's channel; R = the kept reservation matching the line's
reservation id.
1. **NO AGREEMENT ON FILE** — no T → PARKED: listed loud with its commission; in the billed
   total; never in the leak.
2. **NO RESERVATION ON FILE** — blank reservation id, or no R → PARKED, same treatment.
3. **WRONG CHANNEL** — R.channel (folded) ≠ line channel (folded) → leak += commission.
4. **BILLED TWICE** — an earlier kept, non-HELD line already carries this reservation id →
   leak += commission (this line's, in full).
5. Chargeability. R is chargeable when:
   - R.status = stayed, OR
   - T.payFor = "all bookings", OR
   - R.status = cancelled AND (R.checkInDay − R.cancelledDay) ≤ lateCancelDays
     (a cancellation inside the dial's window — day-of or later included at every setting,
     since checkIn − cancelled ≤ 0 ≤ lateCancelDays).
   Not chargeable →
   - R.status = cancelled → **CANCELLED STAY BILLED**: leak += commission.
   - R.status = no-show → **NO-SHOW BILLED**: leak += commission.
6. `excess = commission − allowed` (allowed per the formula above).
   - excess > slack → **OVER THE RATE**: leak += excess (the whole excess; slack only gates).
   - excess < −slack → **UNDERBILLED**: quiet shelf, no leak; listed with amount = −excess.
   - otherwise → **CLEAN**.

## SMALL (after the ladder)
A leak-carrying verdict (WRONG CHANNEL, BILLED TWICE, CANCELLED STAY BILLED, NO-SHOW BILLED,
OVER THE RATE) whose leak amount < floor is moved to the SMALL shelf: it keeps its flag and its
leak dollars (counts and money unchanged everywhere), but it is listed in small[], not findings[].

## NOT YET BILLED (informational shelf)
Kept reservations with Status = stayed, whose channel HAS a kept terms row, and whose id appears
on NO kept statement line (HELD lines count as appearing): listed with
`expected = halfUpDiv(roomRevenue * rateBp, 10000)`; count + total only (no per-row list in the
report beyond count/total + the top 5 by expected desc then id asc). Never in the leak.

## Dials (each must visibly move the output — C9)
1. `lateCancelDays` — a cancellation made this many days or fewer before check-in is treated as
   chargeable under a "stays" agreement (you kept the fee, the channel may bill): 0 / 1 / 3,
   default 0. (Day-of or later cancellations are chargeable at every setting.)
2. `slack` — per-line forgiveness on the rate arithmetic: $0 / $1 / $5 (cents 0/100/500),
   default $1.
3. `floor` — the small-stuff shelf: findings under $0 / $5 / $25 (cents 0/500/2500) move to
   small[], default $5.

## Report (fields both implementations must agree on, exactly)
- counts: resRows, stmtRows, termsRows, keptRes, keptLines, held, refusedRes, refusedStmt,
  refusedTerms, clean, underbilled, wrongChannel, billedTwice, cancelledBilled, noShowBilled,
  overRate, parkedNoAgreement, parkedNoReservation, small, notYetBilled
  (verdict counts include their SMALL members; small is the shelf's size.)
- money: billedTotal (Σ commission over kept, non-HELD lines), leak, wrongChannelLeak,
  billedTwiceLeak, cancelledLeak, noShowLeak, overRateLeak, parkedTotal (commission on both
  PARKED rungs), underbilledTotal (Σ of the in-your-favor gaps), cleanCommission (Σ commission
  over CLEAN lines), notYetBilledTotal (Σ expected), smallLeak (Σ leak over small[])
- leakPct_tenths = pct_tenths(leak, billedTotal)
- perChannel[]: one row per KEPT terms row, in terms-file order: {channel (as written in
  terms.csv), rateBp, payFor, lines (kept non-HELD statement lines on this channel),
  commission (Σ their commission), leak (Σ their leak)}. Lines parked at rung 1 belong to no
  perChannel row.
- findings[]: non-SMALL leak rows + PARKED rows, groups in this exact order: WRONG CHANNEL,
  BILLED TWICE, CANCELLED STAY BILLED, NO-SHOW BILLED, OVER THE RATE, NO AGREEMENT ON FILE,
  NO RESERVATION ON FILE; inside a group by leak amount desc (PARKED: commission desc), then
  line id asc (plain string compare of the kept id). Each:
  {line, reservation, guest, channel, flag, commission, leakAmt, why}.
- small[]: SMALL rows, same ordering rule (leak desc then line id asc), same shape.
- underbilled[]: {line, reservation, amount} by amount desc then line id asc.
- notYet: {count, total, top: up to 5 {reservation, guest, expected} by expected desc then
  reservation id asc}.
- held[] {line, id}; refusedRes[] / refusedStmt[] / refusedTerms[] {line, id, reason} — file
  order. (id = the row's own id column; blank prints "(blank)". For terms, id = the channel.)
- recon/self-audit (computed on every run; failure trips the trust banner):
  1. rows tie, reservations: keptRes + refusedRes = resRows
  2. rows tie, statement: keptLines + held + refusedStmt = stmtRows
  3. rows tie, terms: keptTerms + refusedTerms = termsRows (keptTerms = perChannel.length)
  4. verdict tie: clean + underbilled + wrongChannel + billedTwice + cancelledBilled +
     noShowBilled + overRate + parkedNoAgreement + parkedNoReservation = keptLines
  5. leak re-add: wrongChannelLeak + billedTwiceLeak + cancelledLeak + noShowLeak + overRateLeak
     = leak, re-summed from findings[] + small[] rows to the cent
  6. order-shuffle: the whole pipeline re-run with every file's data rows REVERSED produces the
     identical report (a suite property, not a runtime check)
  7. refusal share ≤ 10% per file: pct_tenths(refused, rows) ≤ 100 for each of the three files —
     otherwise **DO NOT TRUST THIS AUDIT**: the report carries the refusals and the banner only;
     findings/small/underbilled/perChannel/notYet emptied, counts and money zeroed except the
     row counts and refusal lists.
- trusted = checks 1–5 AND 7.

## Banner
- Not trusted → red: "DO NOT TRUST THIS AUDIT — <reason>", findings withheld.
- leakPct_tenths > 50 (5.0% of billed commission) → red: **"DISPUTE THIS STATEMENT"**, text:
  "<leak> of <billedTotal> billed — <pct>% — has no agreement behind it: cancelled stays,
  double lines, rates past the contract, revenue your register never saw."
- leakPct_tenths > 20 (2.0%) → amber: **"QUESTIONS BEFORE YOU PAY"**, same text.
- otherwise → good: "Nothing here worth a phone call", text carries leak + pct.

## Reference `why` strings (pinned so two implementations cannot drift)
- WRONG CHANNEL: "Your register says this stay came through <R.channel> — <line channel> billed
  it anyway."
- BILLED TWICE: "Line <firstLineId> already billed this reservation."
- CANCELLED STAY BILLED: "Cancelled <cancelledOn>, <n> day(s) before check-in — your agreement
  pays on stays."
  (n = checkInDay − cancelledDay; if n ≤ lateCancelDays it would be chargeable, so n here is
  always > lateCancelDays.)
- NO-SHOW BILLED: "Marked no-show in your register — your agreement pays on stays."
- OVER THE RATE: when line Stay Revenue ≠ R.roomRevenue:
  "Billed on <stmtRevenue> of revenue; your register recorded <pmsRevenue>. At <rate>% the
  agreement allows <allowed>."
  otherwise: "At <rate>% of <pmsRevenue> the agreement allows <allowed> — this line asks
  <commission>."
- NO AGREEMENT ON FILE: "No “<channel>” row in your terms file — add one or ask who they are."
- NO RESERVATION ON FILE: "Reservation “<id>” is on no kept register row." (blank prints "—".)
- UNDERBILLED rows carry no why string (amount only).
Money: "$1,234.56". <rate>: basis points / 100, trailing zeros trimmed ("15%", "18.25%").
<n day(s)>: "1 day" / "N days".

## The engine is exposed as window.NA.audit(reservationsCsv, statementCsv, termsCsv, settings) -> report.
settings = {lateCancelDays: 0, slack: 100, floor: 500} (cents for slack/floor).

## Id reservation on refusals (pinned)
A row refused for any reason OTHER than a duplicate/blank id does NOT reserve its id: a later
row with the same id is judged on its own. Only KEPT rows (and, on the statement, HELD rows,
which are kept rows shelved) reserve their id for the duplicate check. This holds for all three
files.
