/* Plan engine: turns the plan settings into a day-by-day schedule. Same rules as the Five Years workbook.
   Used by the page (window.Plan) and by the tests. */
(function (g) {
  'use strict';
  const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
  // These limits are repeated in netlify/lib/validate.mjs and supabase/schema.sql.
  const LIM = { share: [0, 100], pips: [0.1, 10000], pipValue: [0.01, 1e6], start: [0, 1e12], carry: [-1e12, 1e12], days: [1, 100], risk: [0, 100], profit: [0, 1000], wd: [0, 100], from: [1, 100] };
  const num = (v, d, k) => {
    const n = v === null || v === undefined || v === '' || typeof v === 'boolean' ? NaN : +v;
    return Number.isFinite(n) ? Math.min(LIM[k][1], Math.max(LIM[k][0], n)) : d;
  };

  // Every month rule from the workbook: [month, trading days, risk %, profit %, withdraw % of profit, withdraw from day]
  function defaultPlan() {
    const year = (start, carry, rows) => ({ start, carry, months: rows.map((r) => ({ m: r[0], days: r[1], risk: r[2], profit: r[3], wd: r[4], from: r[5] })) });
    const same = (names, days, risk, profit, wd) => names.map((m) => [m, days, risk, profit, wd, 1]);
    const rest = ['AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER'];
    return {
      share: 70, pips: 25, pipValue: 10,
      years: {
        2027: year(25000, -100000, [
          ['JUNE', 10, 2.5, 5, 100, 10], ['JULY', 10, 2.5, 5, 50, 1], ['AUGUST', 12, 2.5, 5, 50, 1],
          ['SEPTEMBER', 10, 2.5, 5, 50, 6], ['OCTOBER', 10, 2.5, 5, 50, 6], ['NOVEMBER', 15, 2.5, 5, 50, 1], ['DECEMBER', 5, 2.5, 5, 50, 1],
        ]),
        2028: year(100000, 500000, [
          ['JANUARY', 10, 2, 6, 0, 1], ['FEBRUARY', 10, 2, 6, 50, 1], ['MARCH', 10, 2, 6, 50, 1],
          ...same(['APRIL', 'MAY', 'JUNE', ...rest], 10, 2, 4, 50),
        ]),
        2029: year(250000, 1000000, [
          ...same(['JANUARY', 'FEBRUARY', 'MARCH'], 10, 2, 4, 50), ['APRIL', 15, 2, 4, 50, 1],
          ...same(['MAY', 'JUNE', 'AUGUST', 'SEPTEMBER', 'OCTOBER'], 10, 2, 4, 50), ['NOVEMBER', 5, 2, 4, 50, 1],
        ]),
        2030: year(1000000, 0, [
          ['JANUARY', 8, 2, 4, 50, 1],
          ...same(['FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', ...rest], 10, 2, 4, 50),
        ]),
      },
    };
  }

  // Accepts anything (storage, a backup file, the server) and returns a valid plan. Bad values become defaults or are clamped.
  function cleanPlan(raw) {
    const d = defaultPlan();
    if (!raw || typeof raw !== 'object') return d;
    const ys = raw.years && typeof raw.years === 'object' && !Array.isArray(raw.years) ? raw.years : null;
    const p = { share: num(raw.share, d.share, 'share'), pips: num(raw.pips, d.pips, 'pips'), pipValue: num(raw.pipValue, d.pipValue, 'pipValue'), years: {} };
    Object.keys(ys || {}).filter((k) => /^(19|20|21)\d\d$/.test(k)).sort().slice(0, 20).forEach((k) => {
      const y = ys[k];
      if (!y || typeof y !== 'object') return;
      const seen = new Map();
      (Array.isArray(y.months) ? y.months : []).forEach((m) => {
        if (!m || typeof m !== 'object' || !MONTHS.includes(m.m) || seen.has(m.m)) return;
        seen.set(m.m, { m: m.m, days: Math.round(num(m.days, 10, 'days')), risk: num(m.risk, 2, 'risk'), profit: num(m.profit, 4, 'profit'), wd: num(m.wd, 0, 'wd'), from: Math.round(num(m.from, 1, 'from')) });
      });
      p.years[k] = { start: num(y.start, 0, 'start'), carry: num(y.carry, 0, 'carry'), months: [...seen.values()].sort((a, b) => MONTHS.indexOf(a.m) - MONTHS.indexOf(b.m)) };
    });
    if (!Object.keys(p.years).length) p.years = d.years;
    return p;
  }

  // The schedule. Each row is one trading day:
  //   risk $ = equity x risk %   profit $ = equity x profit %   lots = risk $ / (stop pips x pip value)
  //   withdrawal = profit x withdraw %, from the chosen day of the month   end equity = equity + profit - withdrawal
  // Year totals: gross equity = final equity + all withdrawals; net equity = gross + start-up adjustment.
  function build(plan) {
    const years = [], steps = [], unit = plan.pips * plan.pipValue;
    Object.keys(plan.years).sort().forEach((key) => {
      const Y = plan.years[key], first = steps.length;
      let eq = Y.start, withdrawn = 0, profit = 0, n = 0;
      const months = Y.months.map((M) => {
        const rows = [];
        for (let d = 1; d <= M.days; d++) {
          const risk = eq * M.risk / 100, gain = eq * M.profit / 100, wd = d >= M.from ? gain * M.wd / 100 : 0, end = gain + eq - wd;
          withdrawn += wd; profit += gain;
          const row = { year: +key, month: M.m, d, md: M.days, n: ++n, step: steps.length, equity: eq, riskPct: M.risk, risk, profitPct: M.profit, profit: gain, lot: unit > 0 ? risk / unit : 0, wd, end, cumProfit: profit };
          rows.push(row); steps.push(row); eq = end;
        }
        return { ...M, rows };
      });
      const gross = eq + withdrawn;
      years.push({ year: +key, start: Y.start, carry: Y.carry, months, first, days: n, final: eq, withdrawn, profit, gross, net: gross + Y.carry });
    });
    return { years, steps, total: years.reduce((s, y) => s + y.net, 0) };
  }

  g.Plan = { MONTHS, defaultPlan, cleanPlan, build };
})(typeof window !== 'undefined' ? window : globalThis);
