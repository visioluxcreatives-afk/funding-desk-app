// Server-side input validation. Ranges match supabase/schema.sql and clean() in public/app.js.
const STAGES = ['Challenge', 'Verification', 'Funded'];
const DIRS = ['Buy', 'Sell'];
const EMOTIONS = ['Calm', 'Confident', 'Fear of missing out', 'Revenge', 'Fearful', 'Bored'];
export const MAX_TRADES = 10000;

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (field) => { throw new HttpError(400, `Invalid value for ${field}.`); };
const obj = (v, f) => (v && typeof v === 'object' && !Array.isArray(v) ? v : bad(f));
const num = (v, f, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : bad(f));
const int = (v, f, lo, hi) => (Number.isInteger(v) ? num(v, f, lo, hi) : bad(f));
const text = (v, f, max, min = 0) => (typeof v === 'string' && v.length >= min && v.length <= max && !v.includes('\0') ? v : bad(f));
const oneOf = (v, f, list) => (list.includes(v) ? v : bad(f));
const date = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= '1970-01-01' && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v ? v : bad('date'));

export const tradeId = (v) => int(Number(v), 'id', 1, Number.MAX_SAFE_INTEGER);

// API shape -> database row
export function tradeRow(input) {
  const t = obj(input, 'trade');
  return {
    id: int(t.id, 'id', 1, Number.MAX_SAFE_INTEGER),
    trade_date: date(t.date),
    pair: text(t.pair, 'instrument', 20, 1),
    dir: oneOf(t.dir, 'direction', DIRS),
    emo: oneOf(t.emo, 'state of mind', EMOTIONS),
    risk: num(t.risk, 'amount risked', 0, 1e12),
    pnl: num(t.pnl, 'result', -1e12, 1e12),
    plan: typeof t.plan === 'boolean' ? t.plan : bad('plan'),
    note: text(t.note, 'note', 2000),
  };
}
export const tradeOut = (r) => ({ id: Number(r.id), date: r.trade_date, pair: r.pair, dir: r.dir, emo: r.emo, risk: Number(r.risk), pnl: Number(r.pnl), plan: r.plan, note: r.note });

export function tradeRows(list) {
  if (!Array.isArray(list)) bad('trades');
  if (list.length > MAX_TRADES) throw new HttpError(413, `A journal can hold up to ${MAX_TRADES} trades.`);
  const rows = list.map(tradeRow);
  if (new Set(rows.map((r) => r.id)).size !== rows.length) bad('id (duplicate)');
  return rows;
}

const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

// The plan: years -> months -> trading days, risk, profit and withdrawal rules. Limits match public/plan.js.
export function planObj(input) {
  const p = obj(input, 'plan');
  const years = obj(p.years, 'years');
  const keys = Object.keys(years);
  if (keys.length < 1 || keys.length > 20) bad('years');
  const out = {};
  for (const key of keys.sort()) {
    if (!/^(19|20|21)\d\d$/.test(key)) bad('year');
    const y = obj(years[key], 'year ' + key);
    if (!Array.isArray(y.months) || y.months.length > 12) bad('months');
    const seen = new Set();
    out[key] = {
      start: num(y.start, 'start equity', 0, 1e12),
      carry: num(y.carry, 'start-up adjustment', -1e12, 1e12),
      months: y.months.map((raw) => {
        const m = obj(raw, 'month');
        if (seen.has(m.m)) bad('month (duplicate)');
        seen.add(m.m);
        return {
          m: oneOf(m.m, 'month', MONTHS),
          days: int(m.days, 'trading days', 1, 100),
          risk: num(m.risk, 'risk %', 0, 100),
          profit: num(m.profit, 'profit %', 0, 1000),
          wd: num(m.wd, 'withdrawal %', 0, 100),
          from: int(m.from, 'withdraw from day', 1, 100),
        };
      }),
    };
  }
  return { share: num(p.share, 'share', 0, 100), pips: num(p.pips, 'stop loss pips', 0.1, 10000), pipValue: num(p.pipValue, 'pip value', 0.01, 1e6), years: out };
}

export const settingsRow = (input) => ({ plan: planObj(obj(input, 'settings').plan) });
export const settingsOut = (r) => ({ plan: r.plan });
