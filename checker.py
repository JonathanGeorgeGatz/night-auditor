#!/usr/bin/env python3
"""The Night Auditor — independent second implementation of the SPEC (shares no code with the
page). Reads reservations.csv, statement.csv, terms.csv; prints a JSON report in the same shape
as engine.js's audit(). Integer cents, basis points, epoch days, half-up division."""
import csv, io, json, re, sys
from datetime import date

DEF = {"lateCancelDays": 0, "slack": 100, "floor": 500}
MONEY = re.compile(r"^\s*\$?\s*(\d[\d,]*)(?:\.(\d{1,2}))?\s*$")
DATE = re.compile(r"^\s*(\d{4})-(\d{2})-(\d{2})\s*$")
RATE = re.compile(r"^\s*(\d{1,3})(?:\.(\d{1,2}))?\s*%?\s*$")
EPOCH = date(1970, 1, 1).toordinal()
LEAK_FLAGS = ("WRONG CHANNEL", "BILLED TWICE", "CANCELLED STAY BILLED", "NO-SHOW BILLED", "OVER THE RATE")
GROUPS = LEAK_FLAGS + ("NO AGREEMENT ON FILE", "NO RESERVATION ON FILE")


def hud(a, b):
    return (2 * a + b) // (2 * b)


def pct_tenths(part, base):
    return hud(part * 1000, base) if base else 0


def money(s):
    m = MONEY.match(s or "")
    if not m:
        return None
    f = m.group(2) or ""
    cents = int(f) * 10 if len(f) == 1 else (int(f) if f else 0)
    return int(m.group(1).replace(",", "")) * 100 + cents


def eday(s):
    m = DATE.match(s or "")
    if not m:
        return None
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    try:
        return date(y, mo, d).toordinal() - EPOCH
    except ValueError:
        return None


def rate_bp(s):
    m = RATE.match(s or "")
    if not m:
        return None
    f = m.group(2) or ""
    frac = int(f) * 10 if len(f) == 1 else (int(f) if f else 0)
    bp = int(m.group(1)) * 100 + frac
    return bp if 0 < bp <= 10000 else None


def fold(s):
    return (s or "").strip().lower()


def fm(c):
    sign = "-$" if c < 0 else "$"
    c = abs(c)
    return f"{sign}{c // 100:,}.{c % 100:02d}"


def fr(bp):
    if bp % 100 == 0:
        return f"{bp // 100}%"
    s = f"{bp / 100:.2f}"
    if s.endswith("0"):
        s = s[:-1]
    return s + "%"


def fdays(n):
    return "1 day" if n == 1 else f"{n} days"


def rows_of(text):
    return [r for r in csv.reader(io.StringIO(text)) if len(r) > 1 or (r and r[0].strip())]


def idx_of(rows, need, name):
    h = [c.strip().lower() for c in rows[0]]
    out = {}
    for n in need:
        if n not in h:
            raise SystemExit(f"missing column {n} in {name}")
        out[n] = h.index(n)
    return out


def audit(res_csv, stmt_csv, terms_csv, settings=None):
    S = dict(DEF)
    S.update(settings or {})
    rr, sr, tr = rows_of(res_csv), rows_of(stmt_csv), rows_of(terms_csv)
    ri = idx_of(rr, ["reservation", "guest", "channel", "check in", "check out", "room revenue", "status", "cancelled on"], "reservations")
    si = idx_of(sr, ["line", "channel", "reservation", "guest", "stay revenue", "commission"], "statement")
    ti = idx_of(tr, ["channel", "rate", "pay for"], "terms")

    ref_r, ref_s, ref_t = [], [], []
    terms, torder = {}, []
    t_rows = 0
    for ln, row in enumerate(tr[1:], start=2):
        t_rows += 1
        g = lambda n: (row[ti[n]] if ti[n] < len(row) else "").strip()
        ch = g("channel")
        if not ch:
            ref_t.append({"line": ln, "id": "(blank)", "reason": "no channel"}); continue
        if fold(ch) in terms:
            ref_t.append({"line": ln, "id": ch, "reason": "duplicate channel — the first row was kept"}); continue
        bp = rate_bp(g("rate"))
        if bp is None:
            ref_t.append({"line": ln, "id": ch, "reason": f"rate unreadable: “{g('rate')}”"}); continue
        pf = fold(g("pay for"))
        if pf not in ("stays", "all bookings"):
            ref_t.append({"line": ln, "id": ch, "reason": f"pay-for must be “stays” or “all bookings”: “{g('pay for')}”"}); continue
        terms[fold(ch)] = {"channel": ch, "rateBp": bp, "payFor": pf}
        torder.append(fold(ch))

    res = {}
    r_rows = 0
    for ln, row in enumerate(rr[1:], start=2):
        r_rows += 1
        g = lambda n: (row[ri[n]] if ri[n] < len(row) else "").strip()
        rid = g("reservation")
        if not rid:
            ref_r.append({"line": ln, "id": "(blank)", "reason": "no reservation id"}); continue
        if fold(rid) in res:
            ref_r.append({"line": ln, "id": rid, "reason": "duplicate reservation id — the first row was kept"}); continue
        ch = g("channel")
        if not ch:
            ref_r.append({"line": ln, "id": rid, "reason": "no channel"}); continue
        ci, co = eday(g("check in")), eday(g("check out"))
        if ci is None:
            ref_r.append({"line": ln, "id": rid, "reason": f"check-in unreadable: “{g('check in')}”"}); continue
        if co is None:
            ref_r.append({"line": ln, "id": rid, "reason": f"check-out unreadable: “{g('check out')}”"}); continue
        if co <= ci:
            ref_r.append({"line": ln, "id": rid, "reason": "checkout on or before check-in"}); continue
        rev = money(g("room revenue"))
        if rev is None or rev <= 0:
            ref_r.append({"line": ln, "id": rid, "reason": f"room revenue unreadable: “{g('room revenue')}”"}); continue
        st = fold(g("status"))
        if st not in ("stayed", "cancelled", "no-show"):
            ref_r.append({"line": ln, "id": rid, "reason": f"status must be stayed, cancelled or no-show: “{g('status')}”"}); continue
        craw = g("cancelled on")
        cxl = None
        if st == "cancelled":
            cxl = eday(craw)
            if cxl is None:
                ref_r.append({"line": ln, "id": rid, "reason": "a cancellation with no readable date"}); continue
        elif craw:
            ref_r.append({"line": ln, "id": rid, "reason": "a cancellation date on a non-cancelled row"}); continue
        res[fold(rid)] = {"id": rid, "guest": g("guest"), "channel": ch, "chF": fold(ch),
                          "ci": ci, "co": co, "rev": rev, "status": st, "cxl": cxl, "cxlRaw": craw}

    lines, held = [], []
    seen_ids = set()
    by_res = {}
    s_rows = 0
    for ln, row in enumerate(sr[1:], start=2):
        s_rows += 1
        g = lambda n: (row[si[n]] if si[n] < len(row) else "").strip()
        lid = g("line")
        if not lid:
            ref_s.append({"line": ln, "id": "(blank)", "reason": "no line id"}); continue
        if fold(lid) in seen_ids:
            ref_s.append({"line": ln, "id": lid, "reason": "duplicate line id — the first row was kept"}); continue
        ch = g("channel")
        if not ch:
            ref_s.append({"line": ln, "id": lid, "reason": "no channel"}); continue
        rev = money(g("stay revenue"))
        if rev is None or rev <= 0:
            ref_s.append({"line": ln, "id": lid, "reason": f"stay revenue unreadable: “{g('stay revenue')}”"}); continue
        comm = money(g("commission"))
        if comm is None or comm <= 0:
            ref_s.append({"line": ln, "id": lid, "reason": f"no readable commission: “{g('commission')}”"}); continue
        seen_ids.add(fold(lid))
        rid = g("reservation")
        rec = {"id": lid, "channel": ch, "chF": fold(ch), "resId": rid, "resF": fold(rid),
               "guest": g("guest"), "rev": rev, "comm": comm, "dupOf": None}
        if rid and rec["resF"] in by_res:
            first = by_res[rec["resF"]]
            if first["chF"] == rec["chF"] and first["rev"] == rec["rev"] and first["comm"] == rec["comm"]:
                held.append({"line": lid, "id": rid}); continue
            rec["dupOf"] = first["id"]
        elif rid:
            by_res[rec["resF"]] = rec
        lines.append(rec)

    verdicts = []
    for L in lines:
        T = terms.get(L["chF"])
        v = {"line": L["id"], "reservation": L["resId"], "guest": L["guest"], "channel": L["channel"],
             "commission": L["comm"], "leakAmt": 0, "flag": "", "why": "", "under": 0}
        if T is None:
            v["flag"] = "NO AGREEMENT ON FILE"
            v["why"] = f"No “{L['channel']}” row in your terms file — add one or ask who they are."
            verdicts.append(v); continue
        R = res.get(L["resF"]) if L["resF"] else None
        if R is None:
            v["flag"] = "NO RESERVATION ON FILE"
            v["why"] = f"Reservation “{L['resId'] or '—'}” is on no kept register row."
            verdicts.append(v); continue
        if R["chF"] != L["chF"]:
            v["flag"], v["leakAmt"] = "WRONG CHANNEL", L["comm"]
            v["why"] = f"Your register says this stay came through {R['channel']} — {L['channel']} billed it anyway."
            verdicts.append(v); continue
        if L["dupOf"]:
            v["flag"], v["leakAmt"] = "BILLED TWICE", L["comm"]
            v["why"] = f"Line {L['dupOf']} already billed this reservation."
            verdicts.append(v); continue
        chargeable = (R["status"] == "stayed" or T["payFor"] == "all bookings" or
                      (R["status"] == "cancelled" and (R["ci"] - R["cxl"]) <= S["lateCancelDays"]))
        if not chargeable:
            if R["status"] == "cancelled":
                v["flag"], v["leakAmt"] = "CANCELLED STAY BILLED", L["comm"]
                v["why"] = f"Cancelled {R['cxlRaw']}, {fdays(R['ci'] - R['cxl'])} before check-in — your agreement pays on stays."
            else:
                v["flag"], v["leakAmt"] = "NO-SHOW BILLED", L["comm"]
                v["why"] = "Marked no-show in your register — your agreement pays on stays."
            verdicts.append(v); continue
        allowed = hud(R["rev"] * T["rateBp"], 10000)
        excess = L["comm"] - allowed
        if excess > S["slack"]:
            v["flag"], v["leakAmt"] = "OVER THE RATE", excess
            if L["rev"] != R["rev"]:
                v["why"] = (f"Billed on {fm(L['rev'])} of revenue; your register recorded {fm(R['rev'])}. "
                            f"At {fr(T['rateBp'])} the agreement allows {fm(allowed)}.")
            else:
                v["why"] = (f"At {fr(T['rateBp'])} of {fm(R['rev'])} the agreement allows {fm(allowed)} "
                            f"— this line asks {fm(L['comm'])}.")
        elif excess < -S["slack"]:
            v["flag"], v["under"] = "UNDERBILLED", -excess
        else:
            v["flag"] = "CLEAN"
        verdicts.append(v)

    def by(f):
        return [v for v in verdicts if v["flag"] == f]

    counts = {"resRows": r_rows, "stmtRows": s_rows, "termsRows": t_rows,
              "keptRes": len(res), "keptLines": len(lines), "held": len(held),
              "refusedRes": len(ref_r), "refusedStmt": len(ref_s), "refusedTerms": len(ref_t),
              "clean": len(by("CLEAN")), "underbilled": len(by("UNDERBILLED")),
              "wrongChannel": len(by("WRONG CHANNEL")), "billedTwice": len(by("BILLED TWICE")),
              "cancelledBilled": len(by("CANCELLED STAY BILLED")), "noShowBilled": len(by("NO-SHOW BILLED")),
              "overRate": len(by("OVER THE RATE")),
              "parkedNoAgreement": len(by("NO AGREEMENT ON FILE")), "parkedNoReservation": len(by("NO RESERVATION ON FILE")),
              "small": 0, "notYetBilled": 0}
    leak_rows = [v for v in verdicts if v["flag"] in LEAK_FLAGS]
    mny = {"billedTotal": sum(v["commission"] for v in verdicts),
           "leak": sum(v["leakAmt"] for v in leak_rows),
           "wrongChannelLeak": sum(v["leakAmt"] for v in by("WRONG CHANNEL")),
           "billedTwiceLeak": sum(v["leakAmt"] for v in by("BILLED TWICE")),
           "cancelledLeak": sum(v["leakAmt"] for v in by("CANCELLED STAY BILLED")),
           "noShowLeak": sum(v["leakAmt"] for v in by("NO-SHOW BILLED")),
           "overRateLeak": sum(v["leakAmt"] for v in by("OVER THE RATE")),
           "parkedTotal": sum(v["commission"] for v in by("NO AGREEMENT ON FILE")) + sum(v["commission"] for v in by("NO RESERVATION ON FILE")),
           "underbilledTotal": sum(v["under"] for v in by("UNDERBILLED")),
           "cleanCommission": sum(v["commission"] for v in by("CLEAN")),
           "notYetBilledTotal": 0, "smallLeak": 0}
    smalls = [v for v in leak_rows if v["leakAmt"] < S["floor"]]
    counts["small"] = len(smalls)
    mny["smallLeak"] = sum(v["leakAmt"] for v in smalls)

    billed_ids = set(L["resF"] for L in lines if L["resF"])
    billed_ids |= set(fold(h["id"]) for h in held)
    nyr = []
    for R in res.values():
        T = terms.get(R["chF"])
        if T is None or R["status"] != "stayed" or fold(R["id"]) in billed_ids:
            continue
        nyr.append({"reservation": R["id"], "guest": R["guest"], "expected": hud(R["rev"] * T["rateBp"], 10000)})
    nyr.sort(key=lambda r: (-r["expected"], r["reservation"]))
    counts["notYetBilled"] = len(nyr)
    mny["notYetBilledTotal"] = sum(r["expected"] for r in nyr)
    not_yet = {"count": len(nyr), "total": mny["notYetBilledTotal"], "top": nyr[:5]}

    per_channel = []
    for k in torder:
        T = terms[k]
        chv = [v for v in verdicts if fold(v["channel"]) == k and v["flag"] != "NO AGREEMENT ON FILE"]
        per_channel.append({"channel": T["channel"], "rateBp": T["rateBp"], "payFor": T["payFor"],
                            "lines": len(chv), "commission": sum(v["commission"] for v in chv),
                            "leak": sum(v["leakAmt"] for v in chv if v["flag"] in LEAK_FLAGS)})

    gi = {f: i for i, f in enumerate(GROUPS)}
    k_amt = lambda v: v["leakAmt"] if v["flag"] in LEAK_FLAGS else v["commission"]
    ordk = lambda v: (gi[v["flag"]], -k_amt(v), v["line"])
    shape = lambda v: {k: v[k] for k in ("line", "reservation", "guest", "channel", "flag", "commission", "leakAmt", "why")}
    findings = sorted([v for v in verdicts if (v["flag"] in LEAK_FLAGS and v["leakAmt"] >= S["floor"])
                       or v["flag"] in ("NO AGREEMENT ON FILE", "NO RESERVATION ON FILE")], key=ordk)
    findings = [shape(v) for v in findings]
    small = [shape(v) for v in sorted(smalls, key=ordk)]
    under = sorted([{"line": v["line"], "reservation": v["reservation"], "amount": v["under"]} for v in by("UNDERBILLED")],
                   key=lambda r: (-r["amount"], r["line"]))

    tie1 = counts["keptRes"] + counts["refusedRes"] == counts["resRows"]
    tie2 = counts["keptLines"] + counts["held"] + counts["refusedStmt"] == counts["stmtRows"]
    tie3 = len(per_channel) + counts["refusedTerms"] == counts["termsRows"]
    tie4 = (counts["clean"] + counts["underbilled"] + counts["wrongChannel"] + counts["billedTwice"] +
            counts["cancelledBilled"] + counts["noShowBilled"] + counts["overRate"] +
            counts["parkedNoAgreement"] + counts["parkedNoReservation"]) == counts["keptLines"]
    readd = (mny["wrongChannelLeak"] + mny["billedTwiceLeak"] + mny["cancelledLeak"] +
             mny["noShowLeak"] + mny["overRateLeak"])
    refound = sum(f["leakAmt"] for f in findings if f["flag"] in LEAK_FLAGS) + sum(f["leakAmt"] for f in small)
    tie5 = readd == mny["leak"] and refound == mny["leak"]
    sh_r, sh_s, sh_t = (pct_tenths(counts["refusedRes"], counts["resRows"]),
                        pct_tenths(counts["refusedStmt"], counts["stmtRows"]),
                        pct_tenths(counts["refusedTerms"], counts["termsRows"]))
    share_ok = sh_r <= 100 and sh_s <= 100 and sh_t <= 100
    trusted = tie1 and tie2 and tie3 and tie4 and tie5 and share_ok

    leak_pct = pct_tenths(mny["leak"], mny["billedTotal"])
    if not trusted:
        reason = "too many rows refused — fix the export and run it again" if not share_ok else "the audit's own arithmetic does not tie"
        banner = {"level": "bad", "title": "DO NOT TRUST THIS AUDIT", "text": f"— {reason}. Findings withheld."}
    elif leak_pct > 50:
        banner = {"level": "bad", "title": "DISPUTE THIS STATEMENT",
                  "text": f"{fm(mny['leak'])} of {fm(mny['billedTotal'])} billed — {leak_pct / 10:.1f}% — has no agreement behind it: cancelled stays, double lines, rates past the contract, revenue your register never saw."}
    elif leak_pct > 20:
        banner = {"level": "warn", "title": "QUESTIONS BEFORE YOU PAY",
                  "text": f"{fm(mny['leak'])} of {fm(mny['billedTotal'])} billed — {leak_pct / 10:.1f}% — has no agreement behind it: cancelled stays, double lines, rates past the contract, revenue your register never saw."}
    else:
        banner = {"level": "good", "title": "Nothing here worth a phone call",
                  "text": f"{fm(mny['leak'])} in question — {leak_pct / 10:.1f}% of {fm(mny['billedTotal'])} billed."}

    out = {"settings": S, "counts": counts, "money": mny, "leakPct_tenths": leak_pct,
           "perChannel": per_channel, "findings": findings, "small": small, "underbilled": under,
           "notYet": not_yet, "held": held, "refusedRes": ref_r, "refusedStmt": ref_s, "refusedTerms": ref_t,
           "recon": {"tie1": tie1, "tie2": tie2, "tie3": tie3, "tie4": tie4, "tie5": tie5,
                     "shareRes": sh_r, "shareStmt": sh_s, "shareTerms": sh_t, "trusted": trusted},
           "banner": banner}
    if not trusted:
        out["findings"] = []; out["small"] = []; out["underbilled"] = []; out["perChannel"] = []
        out["notYet"] = {"count": 0, "total": 0, "top": []}
        zc = dict(counts)
        for k in ("keptRes", "keptLines", "held", "clean", "underbilled", "wrongChannel", "billedTwice",
                  "cancelledBilled", "noShowBilled", "overRate", "parkedNoAgreement", "parkedNoReservation",
                  "small", "notYetBilled"):
            zc[k] = 0
        out["counts"] = zc; out["held"] = []
        out["money"] = {k: 0 for k in mny}
        out["leakPct_tenths"] = 0
    return out


if __name__ == "__main__":
    r = open(sys.argv[1]).read()
    s = open(sys.argv[2]).read()
    t = open(sys.argv[3]).read()
    st = json.loads(sys.argv[4]) if len(sys.argv) > 4 else None
    print(json.dumps(audit(r, s, t, st), indent=1))
