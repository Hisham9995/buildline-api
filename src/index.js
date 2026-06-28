import express from 'express';
import cors from 'cors';
import { config, assertSecrets, providerConfigured } from './config.js';
import { sign, unsign } from './crypto.js';
import { auth } from './routes/auth.js';
import { api } from './routes/api.js';
import { startAutoSync } from './sync.js';

assertSecrets();

const app = express();
const isHttps = config.baseUrl.startsWith('https');

app.use(express.json());
app.use(cors({ origin: config.appOrigin, credentials: true }));

// ── Minimal signed-cookie session (no extra deps) ────────────────────────────
const COOKIE = 'bl_uid';
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > -1) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
app.use((req, res, next) => {
  req.uid = unsign(parseCookies(req)[COOKIE]) || null;
  req.setSession = (uid) => {
    const attrs = [
      `${COOKIE}=${encodeURIComponent(sign(uid))}`,
      'Path=/', 'HttpOnly', 'Max-Age=' + 60 * 60 * 24 * 90,
      'SameSite=' + (isHttps ? 'None' : 'Lax'),
    ];
    if (isHttps) attrs.push('Secure');
    res.append('Set-Cookie', attrs.join('; '));
    req.uid = uid;
  };
  next();
});

app.get('/healthz', (_req, res) => res.json({ ok: true, ts: Date.now() }));

app.use('/auth', auth);
app.use('/api', api);

// Friendly landing page so a developer can sanity-check OAuth in the browser.
app.get('/', (_req, res) => {
  const g = providerConfigured('google');
  const m = providerConfigured('microsoft');
  res.type('html').send(`<!doctype html><meta charset="utf8">
  <title>Buildline server</title>
  <style>body{font:15px/1.6 system-ui;max-width:640px;margin:48px auto;padding:0 20px;color:#1b1f27}
  a.btn{display:inline-block;margin:6px 8px 6px 0;padding:10px 16px;border-radius:10px;background:#5468FF;color:#fff;text-decoration:none;font-weight:600}
  a.off{background:#aab;pointer-events:none}code{background:#f1f2f6;padding:2px 6px;border-radius:6px}</style>
  <h1>Buildline server</h1>
  <p>OAuth email + Twilio backend. Connect an account, then call the API with <code>credentials:'include'</code>.</p>
  <p>
    <a class="btn ${g ? '' : 'off'}" href="/auth/google">Connect Google</a>
    <a class="btn ${m ? '' : 'off'}" href="/auth/microsoft">Connect Microsoft</a>
  </p>
  <h3>Endpoints</h3>
  <ul>
    <li><code>GET /api/accounts</code></li>
    <li><code>GET /api/inbox?account=you@example.com</code></li>
    <li><code>POST /api/send</code> — { account, to, subject, text }</li>
    <li><code>POST /api/sms</code> — { to, body }</li>
    <li><code>POST /auth/disconnect</code> — { email }</li>
  </ul>
  <p style="color:#778">Google configured: <b>${g}</b> · Microsoft configured: <b>${m}</b></p>`);
});

app.listen(config.port, '0.0.0.0', () => {
  console.log(`Buildline server → http://localhost:${config.port}`);
  console.log(`CORS allows      → ${config.appOrigin}`);
  console.log(`OAuth base URL   → ${config.baseUrl}`);
  startAutoSync(); // background email sync (refresh tokens + incremental fetch)
});
