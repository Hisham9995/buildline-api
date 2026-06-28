import { Router } from 'express';
import { config, providerConfigured } from '../config.js';
import { sign, unsign, randomId } from '../crypto.js';
import { ensureUser, upsertAccount, removeAccount } from '../store.js';
import * as google from '../providers/google.js';
import * as microsoft from '../providers/microsoft.js';
import * as imap from '../providers/imap.js';

const PROVIDERS = { google, microsoft };
export const auth = Router();

// IMAP / app-password sign-in for ANY provider (Gmail, Outlook, Yahoo, company domains).
// POST /auth/imap  { email, password, host?, port?, smtpHost?, smtpPort? }
auth.post('/imap', async (req, res) => {
  try {
    const { email, password, host, port, smtpHost, smtpPort } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'email and app password are required' });
    const preset = imap.presetFor(email, host ? { host, port, smtpHost, smtpPort } : null);
    const creds = { user: email, pass: password, imap: preset.imap, smtp: preset.smtp };
    await imap.verify(creds); // throws on bad credentials / blocked IMAP
    let uid = req.uid;
    if (!uid) { uid = randomId(); req.setSession(uid); }
    ensureUser(uid);
    upsertAccount(uid, { provider: 'imap', email, tokens: creds });
    res.json({ ok: true, email });
  } catch (e) {
    console.error('[imap auth]', e.message);
    res.status(401).json({ error: 'Could not sign in — check the email and app password (and that IMAP is enabled).', detail: e.message });
  }
});

// Step 1 — send the user to the provider's consent screen.
// GET /auth/google   |   GET /auth/microsoft
auth.get('/:provider', (req, res) => {
  const { provider } = req.params;
  const mod = PROVIDERS[provider];
  if (!mod || !providerConfigured(provider)) return res.status(404).send('Unknown or unconfigured provider');

  // signed state carries a nonce (CSRF) + the provider name
  const state = sign(JSON.stringify({ n: randomId(), p: provider }));
  res.redirect(mod.authUrl(state));
});

// Step 2 — provider redirects back here with ?code & ?state.
// GET /auth/google/callback   |   GET /auth/microsoft/callback
auth.get('/:provider/callback', async (req, res) => {
  const { provider } = req.params;
  const mod = PROVIDERS[provider];
  if (!mod) return res.status(404).send('Unknown provider');

  const raw = unsign(req.query.state);
  if (!raw) return res.status(400).send('Bad OAuth state');
  let parsed; try { parsed = JSON.parse(raw); } catch { return res.status(400).send('Bad state'); }
  if (parsed.p !== provider) return res.status(400).send('State/provider mismatch');
  if (!req.query.code) return res.status(400).send('Missing code');

  try {
    const { email, tokens } = await mod.exchangeCode(req.query.code);

    // Identify the Buildline user via the signed session cookie; create one if absent.
    let uid = req.uid;
    if (!uid) { uid = randomId(); req.setSession(uid); }
    ensureUser(uid);

    upsertAccount(uid, { provider, email, tokens });

    // Back to the app, which can show "connected".
    const url = new URL(config.appOrigin);
    url.searchParams.set('connected', email);
    res.redirect(url.toString());
  } catch (e) {
    console.error('[oauth callback]', e.message);
    res.status(500).send('OAuth failed: ' + e.message);
  }
});

// POST /auth/disconnect  { email }
auth.post('/disconnect', (req, res) => {
  if (!req.uid) return res.status(401).json({ error: 'not signed in' });
  const { email } = req.body || {};
  if (!email) return res.status(400).json({ error: 'email required' });
  removeAccount(req.uid, email);
  res.json({ ok: true });
});
