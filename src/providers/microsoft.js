import { config } from '../config.js';

const SCOPES = ['openid', 'email', 'profile', 'offline_access', 'User.Read', 'Mail.Read', 'Mail.Send'].join(' ');

function authority() {
  return `https://login.microsoftonline.com/${config.microsoft.tenant}`;
}
function redirectUri() { return `${config.baseUrl}/auth/microsoft/callback`; }

export function authUrl(state) {
  const p = new URLSearchParams({
    client_id: config.microsoft.clientId,
    response_type: 'code',
    redirect_uri: redirectUri(),
    response_mode: 'query',
    scope: SCOPES,
    state,
  });
  return `${authority()}/oauth2/v2.0/authorize?${p}`;
}

async function tokenRequest(body) {
  const res = await fetch(`${authority()}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  if (!res.ok) throw new Error(`ms token: ${res.status} ${await res.text()}`);
  return res.json();
}

export async function exchangeCode(code) {
  const t = await tokenRequest({
    client_id: config.microsoft.clientId,
    client_secret: config.microsoft.clientSecret,
    code,
    redirect_uri: redirectUri(),
    grant_type: 'authorization_code',
    scope: SCOPES,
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
    client_id: config.microsoft.clientId,
    client_secret: config.microsoft.clientSecret,
    refresh_token: tokens.refresh_token,
    grant_type: 'refresh_token',
    scope: SCOPES,
  });
  return {
    access_token: t.access_token,
    refresh_token: t.refresh_token || tokens.refresh_token,
    expiry: Date.now() + (t.expires_in - 60) * 1000,
  };
}

async function profileEmail(accessToken) {
  const res = await fetch('https://graph.microsoft.com/v1.0/me', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const j = await res.json();
  return j.mail || j.userPrincipalName;
}

export async function listMessages(accessToken, max = 15) {
  const url = `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=${max}&$select=from,subject,bodyPreview,receivedDateTime,isRead`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`graph list: ${res.status} ${await res.text()}`);
  const { value = [] } = await res.json();
  return value.map(m => ({
    id: m.id,
    from: m.from?.emailAddress ? `${m.from.emailAddress.name} <${m.from.emailAddress.address}>` : '',
    subject: m.subject || '',
    snippet: m.bodyPreview || '',
    date: m.receivedDateTime || '',
    unread: m.isRead === false,
  }));
}

export async function sendMessage(accessToken, { to, subject, text }) {
  const res = await fetch('https://graph.microsoft.com/v1.0/me/sendMail', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        subject,
        body: { contentType: 'Text', content: text },
        toRecipients: [{ emailAddress: { address: to } }],
      },
      saveToSentItems: true,
    }),
  });
  if (!res.ok && res.status !== 202) throw new Error(`graph send: ${res.status} ${await res.text()}`);
  return { ok: true };
}
