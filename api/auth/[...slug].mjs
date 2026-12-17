import { handler, supabase, readBody, accessToken, setSession, clearSession, HttpError } from '../../lib/http.mjs';

const email = (v) => {
  if (typeof v !== 'string' || v.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new HttpError(400, 'Enter a valid email address.');
  return v.trim().toLowerCase();
};
const password = (v) => {
  if (typeof v !== 'string' || v.length < 8 || v.length > 72) throw new HttpError(400, 'The password needs 8 to 72 characters.');
  return v;
};
const user = (u) => ({ id: u.id, email: u.email });
const home = (req) => encodeURIComponent(new URL(req.url).origin + '/');

// Show Supabase's own wording only for errors the person can act on.
function authError(r, fallback) {
  const code = r.data?.error_code || r.data?.code;
  const known = {
    invalid_credentials: 'Wrong email or password.',
    email_not_confirmed: 'Confirm your email first. Check your inbox for the link.',
    weak_password: 'Choose a stronger password.',
    same_password: 'Choose a password you have not used here before.',
    signup_disabled: 'New sign-ups are closed on this site.',
    email_address_not_authorized: 'This site cannot send email to that address yet. The site owner needs to set up an email sender.',
    over_email_send_rate_limit: 'Too many emails were sent recently. Try again later.',
    over_request_rate_limit: 'Too many attempts. Wait a few minutes.',
  };
  console.warn('Auth error', r.status, code);
  return new HttpError(r.status >= 500 ? 502 : r.status, known[code] || fallback);
}

async function route(ctx, path) {
  const { req } = ctx;
  const action = path.split('/').pop();

  if (req.method === 'GET' && action === 'me') {
    let token = await accessToken(ctx);
    if (!token) return { user: null };
    let r = await supabase('/auth/v1/user', { token });
    if (r.status === 401 || r.status === 403) {
      token = await accessToken(ctx, { force: true });
      if (!token) return { user: null };
      r = await supabase('/auth/v1/user', { token });
    }
    if (r.ok) return { user: user(r.data) };
    if (r.status >= 500 || r.status === 429) throw new HttpError(502, 'Could not check your account. Try again shortly.');
    clearSession(ctx);
    return { user: null };
  }
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.');

  if (action === 'signout') {
    const token = await accessToken(ctx).catch(() => null);
    if (token) await supabase('/auth/v1/logout?scope=local', { method: 'POST', token }).catch(() => {});
    clearSession(ctx);
    return { ok: true };
  }

  const body = await readBody(req);

  if (action === 'signin') {
    const r = await supabase('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: email(body.email), password: password(body.password) } });
    if (!r.ok) throw authError(r, 'Sign-in failed.');
    setSession(ctx, r.data);
    return { user: user(r.data.user) };
  }
  if (action === 'signup') {
    const r = await supabase(`/auth/v1/signup?redirect_to=${home(req)}`, { method: 'POST', body: { email: email(body.email), password: password(body.password) } });
    if (!r.ok) {
      // Do not reveal whether an address is already registered.
      if (['user_already_exists', 'email_exists'].includes(r.data?.error_code)) return { user: null };
      throw authError(r, 'Could not create the account.');
    }
    if (!r.data.access_token) return { user: null }; // email confirmation is on
    setSession(ctx, r.data);
    return { user: user(r.data.user) };
  }
  if (action === 'recover') {
    const r = await supabase(`/auth/v1/recover?redirect_to=${home(req)}`, { method: 'POST', body: { email: email(body.email) } });
    if (!r.ok) throw authError(r, 'Could not send the reset email.');
    return { ok: true };
  }
  if (action === 'session') {
    const { access_token: at, refresh_token: rt } = body;
    const safe = (v) => typeof v === 'string' && v.length < 4096 && /^[A-Za-z0-9._-]+$/.test(v);
    if (!safe(at) || !safe(rt)) throw new HttpError(400, 'That link is not valid.');
    const r = await supabase('/auth/v1/user', { token: at });
    if (!r.ok) throw new HttpError(401, 'That link has expired. Ask for a new one.');
    setSession(ctx, { access_token: at, refresh_token: rt });
    return { user: user(r.data) };
  }
  if (action === 'password') {
    const token = await accessToken(ctx);
    if (!token) throw new HttpError(401, 'Sign in again.');
    const r = await supabase('/auth/v1/user', { method: 'PUT', token, body: { password: password(body.password) } });
    if (!r.ok) throw authError(r, 'Could not change the password. Sign out, use "Forgot password", and try again.');
    return { ok: true };
  }
  throw new HttpError(404, 'Not found.');
}

export default { fetch: handler(route) };
