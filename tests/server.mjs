// Local test server: the real site and functions, backed by a stand-in for Supabase's API
// that runs every query in a real PostgreSQL database under row level security.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID, randomBytes } from 'node:crypto';
import authMod from '../api/auth/[...slug].mjs';
import dataMod from '../api/data/[[...slug]].mjs';
const auth = authMod.fetch, data = dataMod.fetch;

const root = new URL('..', import.meta.url);
const DB = process.env.TEST_DB || 'fundingdesk_test';
const psql = (sql) => {
  const r = spawnSync('runuser', ['-u', 'postgres', '--', 'psql', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-d', DB], { input: sql, encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) {
    const code = /ERROR:\s+(\w{5}):/.exec(r.stderr)?.[1];
    throw Object.assign(new Error(r.stderr.trim()), { code });
  }
  return r.stdout.trim();
};
const lit = (v) => { if (v === null || v === undefined) return 'null'; const tag = `$t${randomBytes(6).toString('hex')}$`; return `${tag}${typeof v === 'object' ? JSON.stringify(v) : v}${tag}`; };

const users = new Map(), refresh = new Map();
export const outbox = [];
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = (u) => `${b64({ alg: 'none' })}.${b64({ sub: u.id, email: u.email, exp: Math.floor(Date.now() / 1000) + 3600 })}.test`;
const session = (u) => {
  const rt = randomBytes(12).toString('hex');
  refresh.set(rt, u);
  return { access_token: sign(u), refresh_token: rt, expires_in: 3600, user: { id: u.id, email: u.email } };
};
const userFrom = (headers) => {
  try {
    const sub = JSON.parse(Buffer.from(headers.authorization.split('.')[1], 'base64url')).sub;
    return [...users.values()].find((u) => u.id === sub);
  } catch { return null; }
};

function rest(user, method, url, body, prefer) {
  const as = (sql) => psql(`begin; set local role authenticated; select set_config('request.jwt.claims', ${lit({ sub: user.id })}, true) \\g /dev/null\n${sql}; commit;`);
  const name = url.pathname.slice('/rest/v1/'.length);
  if (name === 'rpc/replace_all') { as(`select public.replace_all(${lit(body.new_plan)}::jsonb, ${lit(body.new_trades)}::jsonb)`); return null; }
  if (!['trades', 'settings'].includes(name)) throw new Error('unknown table');
  const id = url.searchParams.get('id')?.replace('eq.', '');
  const where = id ? `where id = ${Number(id)}` : '';
  const rows = (sql) => JSON.parse(as(`with r as (${sql}) select coalesce(json_agg(r), '[]') from r`));
  if (method === 'GET') {
    const limit = Number(url.searchParams.get('limit') || 1000), offset = Number(url.searchParams.get('offset') || 0);
    return rows(`select * from public.${name} ${where} ${name === 'trades' ? 'order by id' : ''} limit ${limit} offset ${offset}`);
  }
  if (method === 'DELETE') return rows(`delete from public.${name} ${where} returning *`);
  if (method === 'PATCH') {
    const cols = Object.keys(body).join(',');
    return rows(`update public.${name} set (${cols}) = (select ${cols} from json_populate_record(null::public.${name}, ${lit(body)}::json)) ${where} returning *`);
  }
  const list = Array.isArray(body) ? body : [body];
  const cols = Object.keys(list[0]);
  const target = url.searchParams.get('on_conflict');
  let conflict = '';
  if (target) conflict = prefer.includes('merge-duplicates')
    ? `on conflict (${target}) do update set ${cols.filter((c) => !target.split(',').includes(c)).map((c) => `${c} = excluded.${c}`).join(', ')}`
    : `on conflict (${target}) do nothing`;
  const insert = `insert into public.${name} (${cols.join(',')}) select ${cols.join(',')} from json_populate_recordset(null::public.${name}, ${lit(list)}::json) ${conflict}`;
  if (prefer.includes('return=representation')) return rows(insert + ' returning *');
  as(insert);
  return null;
}

function fakeSupabase(method, url, headers, body) {
  const p = url.pathname;
  const err = (status, error_code) => [status, { error_code }];
  if (p === '/auth/v1/signup') {
    if (users.has(body.email)) return err(422, 'user_already_exists');
    const u = { id: randomUUID(), email: body.email, password: body.password };
    users.set(u.email, u);
    psql(`insert into auth.users values (${lit(u.id)}, ${lit(u.email)})`);
    return [200, session(u)];
  }
  if (p === '/auth/v1/token') {
    if (url.searchParams.get('grant_type') === 'password') {
      const u = users.get(body.email);
      return u && u.password === body.password ? [200, session(u)] : err(400, 'invalid_credentials');
    }
    const u = refresh.get(body.refresh_token);
    if (!u) return err(400, 'refresh_token_not_found');
    refresh.delete(body.refresh_token);
    return [200, session(u)];
  }
  if (p === '/auth/v1/recover') {
    const u = users.get(body.email);
    if (u) { const s = session(u); outbox.push(`#access_token=${s.access_token}&refresh_token=${s.refresh_token}&type=recovery`); }
    return [200, {}];
  }
  const user = userFrom(headers);
  if (!user) return err(401, 'bad_jwt');
  if (p === '/auth/v1/user') {
    if (method === 'PUT') user.password = body.password;
    return [200, { id: user.id, email: user.email }];
  }
  if (p === '/auth/v1/logout') return [204, null];
  try {
    return [method === 'POST' ? 201 : 200, rest(user, method, url, body, headers.prefer || '')];
  } catch (e) {
    return [e.code === '23505' ? 409 : e.code === '42501' ? 403 : 400, { code: e.code, message: e.message }];
  }
}

const readAll = async (req) => { const c = []; for await (const x of req) c.push(x); return Buffer.concat(c); };
const listen = (fn, port) => new Promise((done) => http.createServer((req, res) => fn(req, res).catch((e) => { console.error(e); res.writeHead(500).end(); })).listen(port, '127.0.0.1', done));

const vj = JSON.parse(readFileSync(new URL('vercel.json', root), 'utf8'));
const siteHeaders = Object.fromEntries(vj.headers[0].headers.map((h) => [h.key, h.value]));

const SITE = Number(process.env.PORT || 8888), API = SITE + 1;
process.env.SUPABASE_URL = `http://127.0.0.1:${API}`;
process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_local_test';

await listen(async (req, res) => {
  const raw = (await readAll(req)).toString();
  const [status, out] = fakeSupabase(req.method, new URL(req.url, 'http://x'), req.headers, raw ? JSON.parse(raw) : undefined);
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(out === null ? '' : JSON.stringify(out));
}, API);

await listen(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/__outbox') return res.end(JSON.stringify(outbox));
  const fn = url.pathname.startsWith('/api/auth/') ? auth : /^\/api\/data(\/|$)/.test(url.pathname) ? data : null;
  if (fn) {
    const body = await readAll(req);
    const out = await fn(new Request(url, { method: req.method, headers: req.headers, body: body.length ? body : undefined }));
    const headers = Object.fromEntries(out.headers);
    if (out.headers.getSetCookie().length) headers['set-cookie'] = out.headers.getSetCookie();
    return res.writeHead(out.status, headers).end(Buffer.from(await out.arrayBuffer()));
  }
  const file = { '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js', '/plan.js': 'plan.js', '/logo.svg': 'logo.svg', '/favicon-32.png': 'favicon-32.png', '/apple-touch-icon.png': 'apple-touch-icon.png', '/manifest.webmanifest': 'manifest.webmanifest', '/sw.js': 'sw.js', '/icon-192.png': 'icon-192.png', '/icon-512.png': 'icon-512.png' }[url.pathname];
  if (!file) return res.writeHead(404, siteHeaders).end('Not found');
  res.writeHead(200, { ...siteHeaders, 'Content-Type': file.endsWith('js') ? 'text/javascript' : file.endsWith('.webmanifest') ? 'application/manifest+json' : file.endsWith('svg') ? 'image/svg+xml' : file.endsWith('png') ? 'image/png' : 'text/html' }).end(readFileSync(new URL('public/' + file, root)));
}, SITE);
console.log(`ready http://localhost:${SITE}`);
