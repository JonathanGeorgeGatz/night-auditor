// The Night Auditor — SECOND BUILD (after prompt 2), kept verbatim for the episode.
// Prompt 2 handed it the register and asked which charges had no stay behind them. What the
// independent pass later caught, still in here exactly as built:
//   * it joins the two files by GUEST NAME, not reservation id — anyone who shares a name with
//     a cancellation gets their real stay accused;
//   * it checks every line against 15% flat — your 18% channel reads as a 3-point "overcharge"
//     on every single line it bills;
//   * an agreement that charges on all bookings doesn't exist in its world: every billed
//     cancellation is "theft", including the ones your contract owes;
//   * a channel that UNDER-billed you is "an error" and its dollars are added to the damages;
//   * then it multiplies the pile by 1.6 — "projected annual exposure" — a number from nowhere.
(function (root) {
  "use strict";
  function rows(text) { return text.split(/\r?\n/).filter(l => l.trim()).map(l => l.split(",")); }
  function num(s) { const v = parseFloat(String(s || "").replace(/[$,]/g, "")); return isNaN(v) ? null : v; }

  function audit(reservationsCsv, statementCsv) {
    const R = rows(reservationsCsv), S = rows(statementCsv);
    const rh = R[0].map(x => x.trim().toLowerCase()), sh = S[0].map(x => x.trim().toLowerCase());
    const ri = n => rh.indexOf(n), si = n => sh.indexOf(n);
    const badNames = new Set();           // guests whose bookings were cancelled or no-shows
    for (let r = 1; r < R.length; r++) {
      const st = (R[r][ri("status")] || "").trim().toLowerCase();
      if (st === "cancelled" || st === "no-show") badNames.add((R[r][ri("guest")] || "").trim());
    }
    const incidents = [];
    let damages = 0;
    for (let r = 1; r < S.length; r++) {
      const comm = num(S[r][si("commission")]), rev = num(S[r][si("stay revenue")]);
      if (comm === null || rev === null) continue;
      const guest = (S[r][si("guest")] || "").trim();
      const line = (S[r][si("line")] || "").trim();
      if (badNames.has(guest)) {
        damages += comm;
        incidents.push({ line, guest, kind: "CHARGED FOR A CANCELLED OR MISSED STAY", amount: +comm.toFixed(2) });
        continue;
      }
      const should = rev * 0.15;          // "the standard rate"
      const gap = comm - should;
      if (Math.abs(gap) > 0.5) {
        damages += Math.abs(gap);
        incidents.push({ line, guest, kind: gap > 0 ? "RATE OVERCHARGE" : "RATE ERROR (UNDERCHARGE)", amount: +Math.abs(gap).toFixed(2) });
      }
    }
    const projected = damages * 1.6;      // "exposure multiplier"
    return {
      incidents: incidents.length, damages: +damages.toFixed(2), projected: +projected.toFixed(2),
      list: incidents,
      summary: "FOUND: $" + damages.toFixed(2) + " skimmed across " + incidents.length +
        " incidents. Projected annual exposure: $" + projected.toFixed(2) +
        ". Recommend disputing every flagged line and renegotiating or cancelling these channel contracts."
    };
  }
  root.NA_V2 = { audit };
})(typeof window !== "undefined" ? window : (typeof module !== "undefined" ? module.exports : this));
