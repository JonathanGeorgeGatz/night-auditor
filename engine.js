// The Night Auditor — final engine (Episode 54). All money in integer cents; rates in integer
// basis points; dates in epoch days; every division through halfUpDiv so two implementations
// cannot drift. window.NA.audit(reservationsCsv, statementCsv, termsCsv, settings) -> report.
(function (root) {
  "use strict";
  const DEF = { lateCancelDays: 0, slack: 100, floor: 500 };

  function splitCsv(text) {
    const rows = [];
    let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === ",") { row.push(cell); cell = ""; }
      else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
      else if (ch !== "\r") cell += ch;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.length > 1 || (r[0] || "").trim() !== "");
  }

  const halfUpDiv = (a, b) => Math.floor((2 * a + b) / (2 * b));
  const pctTenths = (part, base) => base ? halfUpDiv(part * 1000, base) : 0;

  function money(s) {
    const m = /^\s*\$?\s*(\d[\d,]*)(?:\.(\d{1,2}))?\s*$/.exec(s || "");
    if (!m) return null;
    const frac = m[2] ? (m[2].length === 1 ? +m[2] * 10 : +m[2]) : 0;
    return parseInt(m[1].replace(/,/g, ""), 10) * 100 + frac;
  }
  const DIM = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  function epochDay(s) {
    const m = /^\s*(\d{4})-(\d{2})-(\d{2})\s*$/.exec(s || "");
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12) return null;
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const dim = mo === 2 && leap ? 29 : DIM[mo - 1];
    if (d < 1 || d > dim) return null;
    return Math.floor(Date.UTC(y, mo - 1, d) / 86400000);
  }
  function rateBp(s) {
    const m = /^\s*(\d{1,3})(?:\.(\d{1,2}))?\s*%?\s*$/.exec(s || "");
    if (!m) return null;
    const frac = m[2] ? (m[2].length === 1 ? +m[2] * 10 : +m[2]) : 0;
    const bp = +m[1] * 100 + frac;
    return (bp > 0 && bp <= 10000) ? bp : null;
  }
  const fold = s => (s || "").trim().toLowerCase();
  const fmtMoney = c => (c < 0 ? "-$" : "$") + Math.abs(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtRate = bp => (bp % 100 === 0 ? String(bp / 100) : (bp / 100).toFixed(2).replace(/0$/, "")) + "%";
  const fmtDays = n => n === 1 ? "1 day" : n + " days";

  function headerIndex(rows, need, fileName) {
    const h = rows[0].map(s => s.trim().toLowerCase());
    const idx = {};
    for (const n of need) {
      idx[n] = h.indexOf(n);
      if (idx[n] === -1) throw new Error("The " + fileName + " file is missing a “" + n + "” column.");
    }
    return idx;
  }

  function parse(resCsv, stmtCsv, termsCsv) {
    const rRows = splitCsv(resCsv), sRows = splitCsv(stmtCsv), tRows = splitCsv(termsCsv);
    if (rRows.length < 2 || sRows.length < 2 || tRows.length < 2)
      throw new Error("Load all three files (or try the sample inn).");
    const ri = headerIndex(rRows, ["reservation", "guest", "channel", "check in", "check out", "room revenue", "status", "cancelled on"], "reservations");
    const si = headerIndex(sRows, ["line", "channel", "reservation", "guest", "stay revenue", "commission"], "statement");
    const ti = headerIndex(tRows, ["channel", "rate", "pay for"], "terms");

    const refusedRes = [], refusedStmt = [], refusedTerms = [];
    const terms = new Map(); const termsOrder = [];
    let termsRows = 0;
    for (let r = 1; r < tRows.length; r++) {
      termsRows++;
      const row = tRows[r], line = r + 1;
      const g = i => (row[i] || "").trim();
      const ch = g(ti["channel"]);
      if (!ch) { refusedTerms.push({ line, id: "(blank)", reason: "no channel" }); continue; }
      if (terms.has(fold(ch))) { refusedTerms.push({ line, id: ch, reason: "duplicate channel — the first row was kept" }); continue; }
      const bp = rateBp(g(ti["rate"]));
      if (bp === null) { refusedTerms.push({ line, id: ch, reason: "rate unreadable: “" + g(ti["rate"]) + "”" }); continue; }
      const pf = fold(g(ti["pay for"]));
      if (pf !== "stays" && pf !== "all bookings") { refusedTerms.push({ line, id: ch, reason: "pay-for must be “stays” or “all bookings”: “" + g(ti["pay for"]) + "”" }); continue; }
      terms.set(fold(ch), { channel: ch, rateBp: bp, payFor: pf });
      termsOrder.push(fold(ch));
    }

    const res = new Map();
    let resRows = 0;
    for (let r = 1; r < rRows.length; r++) {
      resRows++;
      const row = rRows[r], line = r + 1;
      const g = i => (row[i] || "").trim();
      const id = g(ri["reservation"]);
      if (!id) { refusedRes.push({ line, id: "(blank)", reason: "no reservation id" }); continue; }
      if (res.has(fold(id))) { refusedRes.push({ line, id, reason: "duplicate reservation id — the first row was kept" }); continue; }
      const channel = g(ri["channel"]);
      if (!channel) { refusedRes.push({ line, id, reason: "no channel" }); continue; }
      const ci = epochDay(g(ri["check in"])), co = epochDay(g(ri["check out"]));
      if (ci === null) { refusedRes.push({ line, id, reason: "check-in unreadable: “" + g(ri["check in"]) + "”" }); continue; }
      if (co === null) { refusedRes.push({ line, id, reason: "check-out unreadable: “" + g(ri["check out"]) + "”" }); continue; }
      if (co <= ci) { refusedRes.push({ line, id, reason: "checkout on or before check-in" }); continue; }
      const rev = money(g(ri["room revenue"]));
      if (rev === null || rev <= 0) { refusedRes.push({ line, id, reason: "room revenue unreadable: “" + g(ri["room revenue"]) + "”" }); continue; }
      const status = fold(g(ri["status"]));
      if (status !== "stayed" && status !== "cancelled" && status !== "no-show") { refusedRes.push({ line, id, reason: "status must be stayed, cancelled or no-show: “" + g(ri["status"]) + "”" }); continue; }
      const cxlRaw = g(ri["cancelled on"]);
      let cxl = null;
      if (status === "cancelled") {
        cxl = epochDay(cxlRaw);
        if (cxl === null) { refusedRes.push({ line, id, reason: "a cancellation with no readable date" }); continue; }
      } else if (cxlRaw !== "") {
        refusedRes.push({ line, id, reason: "a cancellation date on a non-cancelled row" }); continue;
      }
      res.set(fold(id), { id, guest: g(ri["guest"]), channel, channelF: fold(channel), ci, co, rev, status, cxl, cxlRaw });
    }

    const lines = [];
    const held = [];
    const seenLineIds = new Set();
    let stmtRows = 0;
    const byRes = new Map();   // resIdF -> first kept line record
    for (let r = 1; r < sRows.length; r++) {
      stmtRows++;
      const row = sRows[r], line = r + 1;
      const g = i => (row[i] || "").trim();
      const id = g(si["line"]);
      if (!id) { refusedStmt.push({ line, id: "(blank)", reason: "no line id" }); continue; }
      if (seenLineIds.has(fold(id))) { refusedStmt.push({ line, id, reason: "duplicate line id — the first row was kept" }); continue; }
      const channel = g(si["channel"]);
      if (!channel) { refusedStmt.push({ line, id, reason: "no channel" }); continue; }
      const rev = money(g(si["stay revenue"]));
      if (rev === null || rev <= 0) { refusedStmt.push({ line, id, reason: "stay revenue unreadable: “" + g(si["stay revenue"]) + "”" }); continue; }
      const comm = money(g(si["commission"]));
      if (comm === null || comm <= 0) { refusedStmt.push({ line, id, reason: "no readable commission: “" + g(si["commission"]) + "”" }); continue; }
      seenLineIds.add(fold(id));
      const resId = g(si["reservation"]);
      const rec = { id, channel, channelF: fold(channel), resId, resIdF: fold(resId), guest: g(si["guest"]), rev, comm };
      if (resId && byRes.has(rec.resIdF)) {
        const first = byRes.get(rec.resIdF);
        if (first.channelF === rec.channelF && first.rev === rec.rev && first.comm === rec.comm) {
          held.push({ line: id, id: resId });
          continue;
        }
        rec.dupOf = first.id;
      } else if (resId) {
        byRes.set(rec.resIdF, rec);
      }
      lines.push(rec);
    }
    return { res, terms, termsOrder, lines, held, refusedRes, refusedStmt, refusedTerms, resRows, stmtRows, termsRows };
  }

  function audit(resCsv, stmtCsv, termsCsv, settings) {
    const S = Object.assign({}, DEF, settings || {});
    const P = parse(resCsv, stmtCsv, termsCsv);

    const verdicts = [];
    for (const L of P.lines) {
      const T = P.terms.get(L.channelF);
      const v = { line: L.id, reservation: L.resId, guest: L.guest, channel: L.channel, commission: L.comm, leakAmt: 0, flag: "", why: "" };
      if (!T) {
        v.flag = "NO AGREEMENT ON FILE";
        v.why = "No “" + L.channel + "” row in your terms file — add one or ask who they are.";
        verdicts.push(v); continue;
      }
      const R = L.resIdF ? P.res.get(L.resIdF) : null;
      if (!R) {
        v.flag = "NO RESERVATION ON FILE";
        v.why = "Reservation “" + (L.resId || "—") + "” is on no kept register row.";
        verdicts.push(v); continue;
      }
      if (R.channelF !== L.channelF) {
        v.flag = "WRONG CHANNEL"; v.leakAmt = L.comm;
        v.why = "Your register says this stay came through " + R.channel + " — " + L.channel + " billed it anyway.";
        verdicts.push(v); continue;
      }
      if (L.dupOf) {
        v.flag = "BILLED TWICE"; v.leakAmt = L.comm;
        v.why = "Line " + L.dupOf + " already billed this reservation.";
        verdicts.push(v); continue;
      }
      const chargeable = R.status === "stayed" || T.payFor === "all bookings" ||
        (R.status === "cancelled" && (R.ci - R.cxl) <= S.lateCancelDays);
      if (!chargeable) {
        if (R.status === "cancelled") {
          v.flag = "CANCELLED STAY BILLED"; v.leakAmt = L.comm;
          v.why = "Cancelled " + R.cxlRaw + ", " + fmtDays(R.ci - R.cxl) + " before check-in — your agreement pays on stays.";
        } else {
          v.flag = "NO-SHOW BILLED"; v.leakAmt = L.comm;
          v.why = "Marked no-show in your register — your agreement pays on stays.";
        }
        verdicts.push(v); continue;
      }
      const allowed = halfUpDiv(R.rev * T.rateBp, 10000);
      const excess = L.comm - allowed;
      if (excess > S.slack) {
        v.flag = "OVER THE RATE"; v.leakAmt = excess;
        v.why = L.rev !== R.rev
          ? "Billed on " + fmtMoney(L.rev) + " of revenue; your register recorded " + fmtMoney(R.rev) + ". At " + fmtRate(T.rateBp) + " the agreement allows " + fmtMoney(allowed) + "."
          : "At " + fmtRate(T.rateBp) + " of " + fmtMoney(R.rev) + " the agreement allows " + fmtMoney(allowed) + " — this line asks " + fmtMoney(L.comm) + ".";
      } else if (excess < -S.slack) {
        v.flag = "UNDERBILLED"; v.under = -excess;
      } else {
        v.flag = "CLEAN";
      }
      verdicts.push(v);
    }

    const LEAK_FLAGS = ["WRONG CHANNEL", "BILLED TWICE", "CANCELLED STAY BILLED", "NO-SHOW BILLED", "OVER THE RATE"];
    const by = f => verdicts.filter(v => v.flag === f);
    const sum = (arr, f) => arr.reduce((s, v) => s + f(v), 0);

    const counts = {
      resRows: P.resRows, stmtRows: P.stmtRows, termsRows: P.termsRows,
      keptRes: P.res.size, keptLines: P.lines.length, held: P.held.length,
      refusedRes: P.refusedRes.length, refusedStmt: P.refusedStmt.length, refusedTerms: P.refusedTerms.length,
      clean: by("CLEAN").length, underbilled: by("UNDERBILLED").length,
      wrongChannel: by("WRONG CHANNEL").length, billedTwice: by("BILLED TWICE").length,
      cancelledBilled: by("CANCELLED STAY BILLED").length, noShowBilled: by("NO-SHOW BILLED").length,
      overRate: by("OVER THE RATE").length,
      parkedNoAgreement: by("NO AGREEMENT ON FILE").length, parkedNoReservation: by("NO RESERVATION ON FILE").length,
      small: 0, notYetBilled: 0
    };

    const leakRows = verdicts.filter(v => LEAK_FLAGS.includes(v.flag));
    const money_ = {
      billedTotal: sum(verdicts, v => v.commission),
      leak: sum(leakRows, v => v.leakAmt),
      wrongChannelLeak: sum(by("WRONG CHANNEL"), v => v.leakAmt),
      billedTwiceLeak: sum(by("BILLED TWICE"), v => v.leakAmt),
      cancelledLeak: sum(by("CANCELLED STAY BILLED"), v => v.leakAmt),
      noShowLeak: sum(by("NO-SHOW BILLED"), v => v.leakAmt),
      overRateLeak: sum(by("OVER THE RATE"), v => v.leakAmt),
      parkedTotal: sum(by("NO AGREEMENT ON FILE"), v => v.commission) + sum(by("NO RESERVATION ON FILE"), v => v.commission),
      underbilledTotal: sum(by("UNDERBILLED"), v => v.under),
      cleanCommission: sum(by("CLEAN"), v => v.commission),
      notYetBilledTotal: 0, smallLeak: 0
    };

    // SMALL shelf
    const smalls = leakRows.filter(v => v.leakAmt < S.floor);
    counts.small = smalls.length;
    money_.smallLeak = sum(smalls, v => v.leakAmt);

    // NOT YET BILLED
    const billedResIds = new Set();
    for (const L of P.lines) if (L.resIdF) billedResIds.add(L.resIdF);
    for (const h of P.held) billedResIds.add(fold(h.id));
    const notYetRows = [];
    for (const R of P.res.values()) {
      const T = P.terms.get(R.channelF);
      if (!T || R.status !== "stayed" || billedResIds.has(fold(R.id))) continue;
      notYetRows.push({ reservation: R.id, guest: R.guest, expected: halfUpDiv(R.rev * T.rateBp, 10000) });
    }
    notYetRows.sort((a, b) => b.expected - a.expected || (a.reservation < b.reservation ? -1 : a.reservation > b.reservation ? 1 : 0));
    counts.notYetBilled = notYetRows.length;
    money_.notYetBilledTotal = sum(notYetRows, r => r.expected);
    const notYet = { count: notYetRows.length, total: money_.notYetBilledTotal, top: notYetRows.slice(0, 5) };

    // perChannel
    const perChannel = P.termsOrder.map(k => {
      const T = P.terms.get(k);
      const chLines = verdicts.filter(v => fold(v.channel) === k && v.flag !== "NO AGREEMENT ON FILE");
      return { channel: T.channel, rateBp: T.rateBp, payFor: T.payFor,
        lines: chLines.length, commission: sum(chLines, v => v.commission),
        leak: sum(chLines.filter(v => LEAK_FLAGS.includes(v.flag)), v => v.leakAmt) };
    });

    // findings / small ordering
    const GROUPS = ["WRONG CHANNEL", "BILLED TWICE", "CANCELLED STAY BILLED", "NO-SHOW BILLED", "OVER THE RATE", "NO AGREEMENT ON FILE", "NO RESERVATION ON FILE"];
    const gi = f => GROUPS.indexOf(f);
    const keyAmt = v => LEAK_FLAGS.includes(v.flag) ? v.leakAmt : v.commission;
    const ord = (a, b) => gi(a.flag) - gi(b.flag) || keyAmt(b) - keyAmt(a) || (a.line < b.line ? -1 : a.line > b.line ? 1 : 0);
    const shape = v => ({ line: v.line, reservation: v.reservation, guest: v.guest, channel: v.channel, flag: v.flag, commission: v.commission, leakAmt: v.leakAmt, why: v.why });
    const findings = verdicts.filter(v => (LEAK_FLAGS.includes(v.flag) && v.leakAmt >= S.floor) || v.flag === "NO AGREEMENT ON FILE" || v.flag === "NO RESERVATION ON FILE")
      .sort(ord).map(shape);
    const small = smalls.slice().sort(ord).map(shape);
    const underbilled = by("UNDERBILLED").map(v => ({ line: v.line, reservation: v.reservation, amount: v.under }))
      .sort((a, b) => b.amount - a.amount || (a.line < b.line ? -1 : a.line > b.line ? 1 : 0));

    // self-audit
    const tie1 = counts.keptRes + counts.refusedRes === counts.resRows;
    const tie2 = counts.keptLines + counts.held + counts.refusedStmt === counts.stmtRows;
    const tie3 = perChannel.length + counts.refusedTerms === counts.termsRows;
    const tie4 = counts.clean + counts.underbilled + counts.wrongChannel + counts.billedTwice +
      counts.cancelledBilled + counts.noShowBilled + counts.overRate +
      counts.parkedNoAgreement + counts.parkedNoReservation === counts.keptLines;
    const readd = money_.wrongChannelLeak + money_.billedTwiceLeak + money_.cancelledLeak + money_.noShowLeak + money_.overRateLeak;
    const refound = sum(findings.filter(f => LEAK_FLAGS.includes(f.flag)), f => f.leakAmt) + sum(small, f => f.leakAmt);
    const tie5 = readd === money_.leak && refound === money_.leak;
    const shareRes = pctTenths(counts.refusedRes, counts.resRows);
    const shareStmt = pctTenths(counts.refusedStmt, counts.stmtRows);
    const shareTerms = pctTenths(counts.refusedTerms, counts.termsRows);
    const shareOk = shareRes <= 100 && shareStmt <= 100 && shareTerms <= 100;
    const trusted = tie1 && tie2 && tie3 && tie4 && tie5 && shareOk;

    const leakPct_tenths = pctTenths(money_.leak, money_.billedTotal);
    let banner;
    if (!trusted) {
      const reason = !shareOk ? "too many rows refused — fix the export and run it again" : "the audit's own arithmetic does not tie";
      banner = { level: "bad", title: "DO NOT TRUST THIS AUDIT", text: "— " + reason + ". Findings withheld." };
    } else if (leakPct_tenths > 50) {
      banner = { level: "bad", title: "DISPUTE THIS STATEMENT", text: fmtMoney(money_.leak) + " of " + fmtMoney(money_.billedTotal) + " billed — " + (leakPct_tenths / 10).toFixed(1) + "% — has no agreement behind it: cancelled stays, double lines, rates past the contract, revenue your register never saw." };
    } else if (leakPct_tenths > 20) {
      banner = { level: "warn", title: "QUESTIONS BEFORE YOU PAY", text: fmtMoney(money_.leak) + " of " + fmtMoney(money_.billedTotal) + " billed — " + (leakPct_tenths / 10).toFixed(1) + "% — has no agreement behind it: cancelled stays, double lines, rates past the contract, revenue your register never saw." };
    } else {
      banner = { level: "good", title: "Nothing here worth a phone call", text: fmtMoney(money_.leak) + " in question — " + (leakPct_tenths / 10).toFixed(1) + "% of " + fmtMoney(money_.billedTotal) + " billed." };
    }

    const R = {
      settings: S, counts, money: money_, leakPct_tenths,
      perChannel, findings, small, underbilled, notYet,
      held: P.held, refusedRes: P.refusedRes, refusedStmt: P.refusedStmt, refusedTerms: P.refusedTerms,
      recon: { tie1, tie2, tie3, tie4, tie5, shareRes, shareStmt, shareTerms, trusted },
      banner
    };
    if (!trusted) {
      R.findings = []; R.small = []; R.underbilled = []; R.perChannel = [];
      R.notYet = { count: 0, total: 0, top: [] };
      const zc = Object.assign({}, counts);
      for (const k of ["keptRes", "keptLines", "held", "clean", "underbilled", "wrongChannel", "billedTwice", "cancelledBilled", "noShowBilled", "overRate", "parkedNoAgreement", "parkedNoReservation", "small", "notYetBilled"]) zc[k] = 0;
      R.counts = zc; R.held = [];
      R.money = { billedTotal: 0, leak: 0, wrongChannelLeak: 0, billedTwiceLeak: 0, cancelledLeak: 0, noShowLeak: 0, overRateLeak: 0, parkedTotal: 0, underbilledTotal: 0, cleanCommission: 0, notYetBilledTotal: 0, smallLeak: 0 };
      R.leakPct_tenths = 0;
    }
    return R;
  }

  root.NA = { audit, _money: money, _epochDay: epochDay, _rateBp: rateBp, _halfUpDiv: halfUpDiv, _fmtMoney: fmtMoney, _fmtRate: fmtRate };
})(typeof window !== "undefined" ? window : (typeof module !== "undefined" ? module.exports : this));
