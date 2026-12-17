// Checks the plan engine against every row of the original workbook (tests/expected-from-excel.json).
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const ctx = {};
vm.runInNewContext(readFileSync(new URL('../public/plan.js', import.meta.url), 'utf8'), ctx);
const { Plan } = ctx;
const want = JSON.parse(readFileSync(new URL('./expected-from-excel.json', import.meta.url), 'utf8'));
const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
let bad = 0, rows = 0;
const fail = (m) => { bad++; if (bad < 15) console.log('MISMATCH ' + m); };
const B = Plan.build(Plan.defaultPlan());
for (const y of B.years) {
  const w = want[y.year], mine = y.months.flatMap((m) => m.rows);
  if (mine.length !== w.rows.length) fail(`${y.year}: ${mine.length} days, workbook has ${w.rows.length}`);
  mine.forEach((r, i) => {
    const x = w.rows[i]; if (!x) return; rows++;
    if (r.month !== x.month) fail(`${y.year} row ${i} month ${r.month} vs ${x.month}`);
    for (const [k, v] of [['equity', x.equity], ['risk', x.risk], ['profit', x.profit], ['end', x.end], ['wd', x.wd], ...(x.lot === null ? [] : [['lot', x.lot]])]) {
      if (!near(r[k], v)) fail(`${y.year} ${r.month} day ${r.d} ${k}: ${r[k]} vs ${v}`);
    }
  });
  for (const [k, v] of [['withdrawn', w.withdrawn], ['gross', w.gross], ['carry', w.carry], ['net', w.net]]) if (!near(y[k], v)) fail(`${y.year} ${k}: ${y[k]} vs ${v}`);
}
if (!near(B.total, want.total)) fail(`total ${B.total} vs ${want.total}`);
console.log(`${rows} workbook rows, ${B.years.length} years, total ${Math.round(B.total)}, ${bad ? bad + ' mismatches' : 'all match'}`);
process.exit(bad ? 1 : 0);
