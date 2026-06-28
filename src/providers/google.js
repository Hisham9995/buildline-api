import { config } from '../config.js';

const SCOPES = [
  'openid', 'email', 'profile',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
].join(' ');

function redirectUri() { return `${config.baseUrl}/auth/google/callback`; }

export function authUrl(state) {
  const p = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',     // get a refresh_token
    prompt: 'consent',          // ensure refresh_token on re-consent
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

async function tokenRequest(body) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  if (!res.ok) throw new Error(`google token: ${res.status} ${await res.text()}`);
  return res.json();
}

export async function exchangeCode(code) {
  const t = await tokenRequest({
    code,
    client_id: config.google.clientId,
    client_secret: config.google.clientSecret,
    redirect_uri: redirectUri(),
    grant_type: 'authorization_code',
  });
  const tokens = {
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    expiry: Date.now() + (t.expires_in - 60) * 1000,
  };
  const email = await profileEmail(tokens.access_token);
  return { email, tokens };
}

export async function refresh(tokens) {
  if (Date.now() < tokens.expiry && tokens.access_token) return tokens;
  const t = await tokenRequest({
    client_id: config.google.clientId,
    client_secret: config.google.clientSecret,
    refresh_token: tokens.refresh_token,
    grant_type: 'refresh_token',
  });
  return {
    access_token: t.access_token,
    refresh_token: tokens.refresh_token, // Google doesn't resend it
    expiry: Date.now() + (t.expires_in - 60) * 1000,
  };
}

async function profileEmail(accessToken) {
  const res = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const j = await res.json();
  return j.email;
}

function header(headers, name) {
  return (headers.find(h => h.name.toLowerCase() === name) || {}).value || '';
}

export async function listMessages(accessToken, max = 15) {
  const listRes = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${max}&q=in:inbox`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!listRes.ok) throw new Error(`gmail list: ${listRes.status} ${await listRes.text()}`);
  const { messages = [] } = await listRes.json();
  const out = await Promise.all(messages.map(async ({ id }) => {
    const r = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const m = await r.json();
    const h = m.payload?.headers || [];
    return {
      id,
      from: header(h, 'from'),
      subject: header(h, 'subject'),
      snippet: m.snippet || '',
      date: header(h, 'date'),
      unread: (m.labelIds || []).includes('UNREAD'),
    };
  }));
  return out;
}

// One message's metadata, normalized to our shape.
export async function getMessage(accessToken, id) {
  const r = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!r.ok) return null;
  const m = await r.json();
  const h = m.payload?.headers || [];
  return {
    id,
    from: header(h, 'from'),
    subject: header(h, 'subject'),
    snippet: m.snippet || '',
    date: header(h, 'date'),
    unread: (m.labelIds || []).includes('UNREAD'),
  };
}

// Current mailbox historyId — the cursor we store to know "what's new since".
export async function currentHistoryId(accessToken) {
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const j = await r.json();
  return j.historyId;
}

// Incremental: ids added since startHistoryId. tooOld=true means the cursor expired
// (Gmail prunes history after ~a week) — caller should do a full re-list.
export async function listNewSince(accessToken, startHistoryId) {
  let pageToken, historyId = startHistoryId, tooOld = false;
  const ids = new Set();
  do {
    const u = new URL('https://gmail.googleapis.com/gmail/v1/users/me/history');
    u.searchParams.set('startHistoryId', startHistoryId);
    u.searchParams.set('historyTypes', 'messageAdded');
    if (pageToken) u.searchParams.set('pageToken', pageToken);
    const r = await fetch(u, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (r.status === 404) { tooOld = true; break; }
    if (!r.ok) throw new Error(`gmail history: ${r.status} ${await r.text()}`);
    const j = await r.json();
    (j.history || []).forEach(h => (h.messagesAdded || []).forEach(m => ids.add(m.message.id)));
    historyId = j.historyId || historyId;
    pageToken = j.nextPageToken;
  } while (pageToken);
  return { ids: [...ids], historyId, tooOld };
}

export async function sendMessage(accessToken, { to, subject, text }) {
  const raw = Buffer.from(
    `To: ${to}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${text}`
  ).toString('base64url');
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw }),
  });
  if (!res.ok) throw new Error(`gmail send: ${res.status} ${await res.text()}`);
  return res.json();
}
