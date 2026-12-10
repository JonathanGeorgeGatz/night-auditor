// The Night Auditor — FIRST BUILD (prompt 1), kept verbatim for the episode.
// Its sins, exactly as the naive build made them:
//   * it reads ONLY the commission statement — the inn's own register never enters the math;
//   * one number for the whole year: total commission over total statement revenue, called
//     "your effective rate", compared against the agreement rates by eyeball;
//   * rows it can't parse are silently skipped; a duplicated line is counted twice;
//   * floats and toFixed, not cents.
(function (root) {
  "use strict";
  function rows(text) { return text.split(/\r?\n/).filter(l => l.trim()).map(l => l.split(",")); }
  function num(s) { const v = parseFloat(String(s || "").replace(/[$,]/g, "")); return isNaN(v) ? null : v; }

  function audit(statementCsv) {
    const s = rows(statementCsv);
    const h = s[0].map(x => x.trim().toLowerCase());
    const i = n => h.indexOf(n);
    let totRev = 0, totComm = 0, n = 0;
    const byChannel = {};
    for (let r = 1; r < s.length; r++) {
      const rev = num(s[r][i("stay revenue")]), comm = num(s[r][i("commission")]);
      if (rev === null || comm === null) continue;            // silently skipped
      totRev += rev; totComm += comm; n++;                    // duplicates counted twice
      const ch = (s[r][i("channel")] || "").trim() || "(unknown)";
      byChannel[ch] = byChannel[ch] || { rev: 0, comm: 0, n: 0 };
      byChannel[ch].rev += rev; byChannel[ch].comm += comm; byChannel[ch].n++;
    }
    const eff = totRev ? (totComm / totRev) * 100 : 0;
    const channels = Object.entries(byChannel).map(([ch, v]) =>
      ({ channel: ch, lines: v.n, commission: +v.comm.toFixed(2), effPct: +((v.comm / v.rev) * 100).toFixed(1) }));
    return {
      lines: n, totalRevenue: +totRev.toFixed(2), totalCommission: +totComm.toFixed(2),
      effectivePct: +eff.toFixed(1), channels,
      summary: "Across " + n + " statement lines you paid $" + totComm.toFixed(2) +
        " in commission on $" + totRev.toFixed(2) + " of bookings — an effective rate of " +
        eff.toFixed(1) + "%. That sits inside the 15–18% your channels charge, so the " +
        "statement looks consistent with your agreements."
    };
  }
  root.NA_V1 = { audit };
})(typeof window !== "undefined" ? window : (typeof module !== "undefined" ? module.exports : this));
