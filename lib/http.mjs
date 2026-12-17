// Shared request handling, session cookies and Supabase calls. No npm dependencies.
import { HttpError } from './validate.mjs';
export { HttpError };

const MAX_BODY = 4 * 1024 * 1024;
const REFRESH_DAYS = 30;

function env() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || '';
  if (!url || !key) throw new HttpError(503, 'Accounts are not set up on this site yet.');
  // This app never needs a privileged key. Refuse one, because it would bypass row level security.
  if (key.startsWith('sb_secret_') || claims(key).role === 'service_role') {
    console.error('SUPABASE_PUBLISHABLE_KEY holds a secret key. Use the publishable (or anon) key.');
    throw new HttpError(503, 'Accounts are not set up on this site yet.');
  }
  return { url, key };
}

export function claims(jwt) {
  try { return JSON.parse(Buffer.from(String(jwt).split('.')[1], 'base64url').toString()); } catch { return {}; }
}

export async function supabase(path, { method = 'GET', token, body, headers = {} } = {}) {
  const { url, key } = env();
  let res;
  try {
    res = await fetch(url + path, {
      method,
      headers: {
        apikey: key,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
  } catch (e) {
    console.error('Supabase unreachable:', e.message);
    throw new HttpError(502, 'The database is not reachable. Try again shortly.');
  }
  const raw = await res.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { /* non-JSON error page */ }
  return { ok: res.ok, status: res.status, data, headers: res.headers };
}

function readCookies(req) {
  const out = {};
  for (const part of (req.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function cookie(req, name, value, maxAge) {
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${value}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}
export const setSession = (ctx, s) => {
  ctx.cookies = [
    cookie(ctx.req, 'fd_at', s.access_token, s.expires_in || 3600),
    cookie(ctx.req, 'fd_rt', s.refresh_token, REFRESH_DAYS * 86400),
  ];
};
export const clearSession = (ctx) => {
  ctx.cookies = [cookie(ctx.req, 'fd_at', '', 0), cookie(ctx.req, 'fd_rt', '', 0)];
};

// Returns a usable access token, refreshing it if needed, or null when signed out.
export async function accessToken(ctx, { force = false } = {}) {
  const c = readCookies(ctx.req);
  if (!force && c.fd_at && claims(c.fd_at).exp * 1000 > Date.now() + 30000) return c.fd_at;
  if (!c.fd_rt) return null;
  const r = await supabase('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: c.fd_rt } });
  if (r.ok) { setSession(ctx, r.data); return r.data.access_token; }
  if (r.status >= 500 || r.status === 429) throw new HttpError(502, 'Could not renew your session. Try again shortly.');
  clearSession(ctx);
  return null;
}

export async function readBody(req) {
  if (!(req.headers.get('content-type') || '').includes('application/json')) throw new HttpError(415, 'Send JSON.');
  const raw = await req.text();
  if (Buffer.byteLength(raw) > MAX_BODY) throw new HttpError(413, 'That is too much data to send at once.');
  try {
    const body = JSON.parse(raw);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* handled below */ }
  throw new HttpError(400, 'The request was not valid JSON.');
}

// Cross-site request forgery guard: changes need our custom header and a matching origin.
function checkOrigin(req) {
  if (req.method === 'GET') return;
  const origin = req.headers.get('origin');
  if (req.headers.get('x-requested-with') !== 'fundingdesk' || (origin && origin !== new URL(req.url).origin)) {
    throw new HttpError(403, 'Request refused.');
  }
}

export function handler(route) {
  return async (req) => {
    const ctx = { req, cookies: [] };
    let status = 200, body;
    try {
      checkOrigin(req);
      const path = new URL(req.url).pathname.replace(/\/+$/, '');
      body = await route(ctx, path);
    } catch (e) {
      status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      body = { error: e instanceof HttpError ? e.message : 'Something went wrong on the server.' };
    }
    const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    for (const c of ctx.cookies) headers.append('Set-Cookie', c);
    return new Response(JSON.stringify(body), { status, headers });
  };
}
