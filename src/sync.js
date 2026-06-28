// Automated email sync.
// After one OAuth login we keep the refresh token; this module refreshes the
// access token on demand and pulls new mail — on a timer (background job) and
// on-demand from /api/inbox. Gmail uses incremental history.list; others list.
import {
  getAccount, updateTokens, cacheMessages, getCachedMessages, getMeta, allAccounts,
} from './store.js';
import * as google from './providers/google.js';
import * as microsoft from './providers/microsoft.js';
import * as imap from './providers/imap.js';

const PROVIDERS = { google, microsoft };

// Resolve an account with a guaranteed-fresh access token (persists refreshes).
export async function liveAccount(uid, email) {
  const acct = getAccount(uid, email);
  if (!acct) return null;
  if (acct.provider === 'imap') return { ...acct, kind: 'imap' };
  const mod = PROVIDERS[acct.provider];
  if (!mod) return null;
  const fresh = await mod.refresh(acct.tokens);          // uses refresh_token if expired
  if (fresh.access_token !== acct.tokens.access_token) {
    updateTokens(uid, email, fresh);                     // remember the new token
  }
  return { ...acct, tokens: fresh, mod, kind: 'oauth' };
}

// Pull new mail for one account and merge into the cache. Returns the cached list.
export async function syncAccount(uid, email) {
  const acct = await liveAccount(uid, email);
  if (!acct) return { ok: false, messages: [] };

  if (acct.kind === 'imap') {
    const messages = await imap.listMessages(acct.tokens);
    return { ok: true, messages: cacheMessages(uid, email, messages) };
  }

  if (acct.provider === 'google') {
    const meta = getMeta(uid, email);
    if (meta?.historyId) {
      try {
        const { ids, historyId, tooOld } =
          await google.listNewSince(acct.tokens.access_token, meta.historyId);
        if (!tooOld) {
          if (ids.length) {
            const msgs = (await Promise.all(
              ids.map(id => google.getMessage(acct.tokens.access_token, id))
            )).filter(Boolean);
            cacheMessages(uid, email, msgs, historyId);
          } else {
            cacheMessages(uid, email, [], historyId);    // nothing new; advance cursor
          }
          return { ok: true, messages: getCachedMessages(uid, email) };
        }
        // tooOld → cursor expired, fall through to a full re-list
      } catch (e) {
        console.error('[sync] history fallback', email, e.message);
      }
    }
    const messages = await google.listMessages(acct.tokens.access_token, 30);
    const hid = await google.currentHistoryId(acct.tokens.access_token).catch(() => undefined);
    return { ok: true, messages: cacheMessages(uid, email, messages, hid) };
  }

  // microsoft
  const messages = await acct.mod.listMessages(acct.tokens.access_token);
  return { ok: true, messages: cacheMessages(uid, email, messages) };
}

// Sweep every connected mailbox once (errors isolated per account).
export async function syncAll() {
  const accts = allAccounts();
  for (const { uid, email } of accts) {
    try { await syncAccount(uid, email); }
    catch (e) { console.error('[sync]', email, e.message); }
  }
  if (accts.length) {
    console.log(`[sync] ${accts.length} account(s) @ ${new Date().toISOString()}`);
  }
}

// Background job: initial sweep shortly after boot, then on an interval.
let timer = null;
export function startAutoSync(intervalMs) {
  const ms = intervalMs || Number(process.env.SYNC_INTERVAL_MS || 120000); // default 2 min
  if (timer) clearInterval(timer);
  setTimeout(() => { syncAll().catch(() => {}); }, 4000);
  timer = setInterval(() => { syncAll().catch(() => {}); }, ms);
  console.log(`[sync] auto-sync every ${Math.round(ms / 1000)}s`);
}
