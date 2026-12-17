// Journal and settings. Every query runs with the signed-in user's token, so row level security applies.
import { handler, supabase, readBody, accessToken, claims, HttpError } from '../../lib/http.mjs';
import { tradeRow, tradeRows, tradeOut, tradeId, settingsRow, settingsOut, MAX_TRADES } from '../../lib/validate.mjs';

const PAGE = 1000;

async function db(ctx, path, options = {}) {
  let token = await accessToken(ctx);
  if (!token) throw new HttpError(401, 'Sign in to continue.');
  let r = await supabase('/rest/v1/' + path, { ...options, token });
  if (r.status === 401) {
    token = await accessToken(ctx, { force: true });
    if (!token) throw new HttpError(401, 'Sign in to continue.');
    r = await supabase('/rest/v1/' + path, { ...options, token });
  }
  if (!r.ok) {
    console.error('Database error', r.status, r.data?.code, r.data?.message);
    if (r.status === 401) throw new HttpError(401, 'Sign in to continue.');
    if (r.data?.code === '23505') throw new HttpError(409, 'That trade is already saved.');
    if (r.data?.message?.includes('trade_limit')) throw new HttpError(413, `A journal can hold up to ${MAX_TRADES} trades.`);
    throw new HttpError(502, 'The database refused the request.');
  }
  return r.data;
}
const uid = async (ctx) => {
  const token = await accessToken(ctx);
  if (!token) throw new HttpError(401, 'Sign in to continue.');
  return claims(token).sub;
};

async function readAll(ctx) {
  const trades = [];
  for (let offset = 0; offset < MAX_TRADES; offset += PAGE) {
    const page = await db(ctx, `trades?select=*&order=id.asc&limit=${PAGE}&offset=${offset}`);
    trades.push(...page);
    if (page.length < PAGE) break;
  }
  const [settings] = await db(ctx, 'settings?select=*&limit=1');
  return { settings: settings ? settingsOut(settings) : null, trades: trades.map(tradeOut) };
}

async function route(ctx, path) {
  const { method } = ctx.req;
  const rest = path.replace(/^\/api\/data\/?/, '').split('/').filter(Boolean);
  const [resource, id] = rest;
  if (rest.length > 2 || (id && resource !== 'trades')) throw new HttpError(404, 'Not found.');

  if (!resource) {
    if (method === 'GET') return readAll(ctx);
    if (method === 'PUT') { // restore a backup: replaces everything in one transaction
      const body = await readBody(ctx.req);
      await db(ctx, 'rpc/replace_all', { method: 'POST', body: { new_plan: settingsRow(body).plan, new_trades: tradeRows(body.t) } });
      return { ok: true };
    }
    if (method === 'DELETE') {
      await db(ctx, 'rpc/replace_all', { method: 'POST', body: { new_plan: null, new_trades: [] } });
      return { ok: true };
    }
  }

  if (resource === 'settings' && method === 'PUT') {
    const row = settingsRow(await readBody(ctx.req));
    await db(ctx, 'settings?on_conflict=user_id', {
      method: 'POST', body: { user_id: await uid(ctx), ...row },
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    });
    return { ok: true };
  }

  if (resource === 'merge' && method === 'POST') { // first sign-in: add device data, never overwrite
    const body = await readBody(ctx.req);
    const settings = settingsRow(body);
    const rows = tradeRows(body.t);
    const user_id = await uid(ctx);
    const keep = { Prefer: 'resolution=ignore-duplicates,return=minimal' };
    if (rows.length) await db(ctx, 'trades?on_conflict=user_id,id', { method: 'POST', body: rows.map((r) => ({ user_id, ...r })), headers: keep });
    await db(ctx, 'settings?on_conflict=user_id', { method: 'POST', body: { user_id, ...settings }, headers: keep });
    return { ok: true };
  }

  if (resource === 'trades' && !id && method === 'POST') {
    const row = tradeRow(await readBody(ctx.req));
    const [saved] = await db(ctx, 'trades', { method: 'POST', body: { user_id: await uid(ctx), ...row }, headers: { Prefer: 'return=representation' } });
    return { trade: tradeOut(saved) };
  }

  if (resource === 'trades' && id && (method === 'PUT' || method === 'DELETE')) {
    const key = tradeId(id);
    const options = { method: method === 'PUT' ? 'PATCH' : 'DELETE', headers: { Prefer: 'return=representation' } };
    if (method === 'PUT') {
      const { id: _ignored, ...row } = tradeRow({ ...(await readBody(ctx.req)), id: key });
      options.body = row;
    }
    const [row] = await db(ctx, `trades?id=eq.${key}`, options);
    if (!row) throw new HttpError(404, 'That trade no longer exists. Reload the page.');
    return method === 'PUT' ? { trade: tradeOut(row) } : { ok: true };
  }

  throw new HttpError(404, 'Not found.');
}

export default { fetch: handler(route) };
