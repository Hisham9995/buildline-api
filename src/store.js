// Tiny file-backed store. Token blobs are encrypted at rest (see crypto.js).
// For production, swap this module for Postgres/Redis — the interface is small.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encryptJSON, decryptJSON } from './crypto.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(DIR, '..', 'data', 'store.json');

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); }
  catch { return { users: {} }; }
}
function save(db) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(db, null, 2));
}

export function ensureUser(uid) {
  const db = load();
  if (!db.users[uid]) { db.users[uid] = { accounts: {} }; save(db); }
  return uid;
}

// account = { provider, email, tokens:{access_token, refresh_token, expiry} }
export function upsertAccount(uid, account) {
  const db = load();
  db.users[uid] ??= { accounts: {} };
  db.users[uid].accounts[account.email] = {
    provider: account.provider,
    email: account.email,
    connectedAt: Date.now(),
    enc: encryptJSON(account.tokens), // tokens encrypted
  };
  save(db);
}

export function updateTokens(uid, email, tokens) {
  const db = load();
  const a = db.users[uid]?.accounts?.[email];
  if (!a) return;
  a.enc = encryptJSON(tokens);
  save(db);
}

export function getAccount(uid, email) {
  const db = load();
  const a = db.users[uid]?.accounts?.[email];
  if (!a) return null;
  return { provider: a.provider, email: a.email, tokens: decryptJSON(a.enc) };
}

export function listAccounts(uid) {
  const db = load();
  const accts = db.users[uid]?.accounts || {};
  // never return tokens to the client
  return Object.values(accts).map(a => ({ provider: a.provider, email: a.email, connectedAt: a.connectedAt }));
}

export function removeAccount(uid, email) {
  const db = load();
  if (db.users[uid]?.accounts?.[email]) {
    delete db.users[uid].accounts[email];
    save(db);
  }
}

// ── Cached inbox (so the app loads instantly; the background job keeps it fresh) ──
export function cacheMessages(uid, email, messages, historyId) {
  const db = load();
  const a = db.users[uid]?.accounts?.[email];
  if (!a) return [];
  const map = new Map((a.messages || []).map(m => [m.id, m]));
  for (const m of (messages || [])) map.set(m.id, m);
  const merged = [...map.values()].sort(
    (x, y) => (Date.parse(y.date) || 0) - (Date.parse(x.date) || 0)
  );
  a.messages = merged.slice(0, 100);
  if (historyId) a.historyId = historyId;
  a.lastSync = Date.now();
  save(db);
  return a.messages;
}
export function getCachedMessages(uid, email) {
  const db = load();
  return db.users[uid]?.accounts?.[email]?.messages || [];
}
export function getMeta(uid, email) {
  const db = load();
  const a = db.users[uid]?.accounts?.[email];
  return a ? { historyId: a.historyId, lastSync: a.lastSync } : null;
}
// Every connected mailbox across all users — used by the background sync loop.
export function allAccounts() {
  const db = load();
  const out = [];
  for (const [uid, u] of Object.entries(db.users || {})) {
    for (const email of Object.keys(u.accounts || {})) out.push({ uid, email });
  }
  return out;
}
