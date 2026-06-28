import { Router } from 'express';
import { getAccount, listAccounts, getCachedMessages } from '../store.js';
import { liveAccount, syncAccount } from '../sync.js';
import * as imap from '../providers/imap.js';
import { sendSms } from '../providers/twilio.js';

export const api = Router();

// Every /api route needs a signed session.
api.use((req, res, next) => {
  if (!req.uid) return res.status(401).json({ error: 'not signed in — connect an email first' });
  next();
});

// GET /api/accounts — list connected mailboxes (no secrets)
api.get('/accounts', (req, res) => {
  res.json({ accounts: listAccounts(req.uid) });
});

// GET /api/inbox?account=you@x.com[&refresh=1]
// Serves the cached inbox instantly; the background job keeps it fresh.
// First load (empty cache) or ?refresh=1 forces a live pull.
api.get('/inbox', async (req, res) => {
  try {
    const email = req.query.account || listAccounts(req.uid)[0]?.email;
    if (!email) return res.status(400).json({ error: 'no connected account' });
    if (!getAccount(req.uid, email)) return res.status(404).json({ error: 'account not found' });

    const force = req.query.refresh === '1';
    let messages = getCachedMessages(req.uid, email);
    if (!messages.length || force) {
      const r = await syncAccount(req.uid, email);   // await so first load returns mail
      messages = r.messages || messages;
    } else {
      syncAccount(req.uid, email).catch(() => {});    // refresh in the background
    }
    res.json({ account: email, messages });
  } catch (e) {
    console.error('[inbox]', e.message);
    res.status(502).json({ error: 'could not fetch inbox', detail: e.message });
  }
});

// POST /api/send  { account, to, subject, text }
api.post('/send', async (req, res) => {
  try {
    const { account, to, subject, text } = req.body || {};
    if (!to || !text) return res.status(400).json({ error: 'to and text are required' });
    const email = account || listAccounts(req.uid)[0]?.email;
    const acct = await liveAccount(req.uid, email);
    if (!acct) return res.status(404).json({ error: 'account not found' });
    const result = acct.kind === 'imap'
      ? await imap.sendMessage(acct.tokens, { to, subject: subject || '(no subject)', text })
      : await acct.mod.sendMessage(acct.tokens.access_token, { to, subject: subject || '(no subject)', text });
    res.json({ ok: true, result });
  } catch (e) {
    console.error('[send]', e.message);
    res.status(502).json({ error: 'could not send email', detail: e.message });
  }
});

// POST /api/sms  { to, body }  — via Twilio
api.post('/sms', async (req, res) => {
  try {
    const { to, body } = req.body || {};
    if (!to || !body) return res.status(400).json({ error: 'to and body are required' });
    const result = await sendSms({ to, body });
    res.json({ ok: true, result });
  } catch (e) {
    console.error('[sms]', e.message);
    res.status(502).json({ error: 'could not send sms', detail: e.message });
  }
});
