// Connect ANY email provider over IMAP (read) + SMTP (send) using an app password.
// Covers Gmail, Outlook/Microsoft 365, Yahoo, and custom company domains.
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';

export const PRESETS = {
  gmail:   { imap: { host: 'imap.gmail.com',          port: 993, secure: true  }, smtp: { host: 'smtp.gmail.com',          port: 465, secure: true  } },
  outlook: { imap: { host: 'outlook.office365.com',   port: 993, secure: true  }, smtp: { host: 'smtp.office365.com',      port: 587, secure: false } },
  yahoo:   { imap: { host: 'imap.mail.yahoo.com',     port: 993, secure: true  }, smtp: { host: 'smtp.mail.yahoo.com',     port: 465, secure: true  } },
};

// Pick sensible IMAP/SMTP servers from the email domain, or use the host the user typed.
export function presetFor(email, override) {
  if (override && override.host) {
    return {
      imap: { host: override.host, port: override.port || 993, secure: true },
      smtp: { host: override.smtpHost || override.host.replace(/^imap\./, 'smtp.'), port: override.smtpPort || 465, secure: (override.smtpPort || 465) === 465 },
    };
  }
  const d = (email.split('@')[1] || '').toLowerCase();
  if (d.includes('gmail') || d.includes('googlemail')) return PRESETS.gmail;
  if (d.includes('outlook') || d.includes('hotmail') || d.includes('live') || d.includes('office365') || d.includes('microsoft')) return PRESETS.outlook;
  if (d.includes('yahoo') || d.includes('ymail')) return PRESETS.yahoo;
  return { imap: { host: 'imap.' + d, port: 993, secure: true }, smtp: { host: 'smtp.' + d, port: 465, secure: true } };
}

function client(creds) {
  return new ImapFlow({
    host: creds.imap.host, port: creds.imap.port, secure: creds.imap.secure,
    auth: { user: creds.user, pass: creds.pass }, logger: false,
  });
}

// Throws if the email + app password are wrong / IMAP is blocked.
export async function verify(creds) {
  const c = client(creds);
  await c.connect();
  await c.logout();
  return true;
}

export async function listMessages(creds, max = 50) {
  const c = client(creds);
  await c.connect();
  const out = [];
  try {
    const lock = await c.getMailboxLock('INBOX');
    try {
      const status = await c.status('INBOX', { messages: true });
      const total = status.messages || 0;
      if (total > 0) {
        const from = Math.max(1, total - max + 1);
        for await (const msg of c.fetch(`${from}:*`, { envelope: true, flags: true })) {
          const env = msg.envelope || {};
          const f = (env.from && env.from[0]) || {};
          out.push({
            id: String(msg.uid),
            from: f.name ? `${f.name} <${f.address}>` : (f.address || ''),
            subject: env.subject || '',
            snippet: '',
            date: env.date ? new Date(env.date).toISOString() : '',
            unread: !(msg.flags && msg.flags.has('\\Seen')),
          });
        }
      }
    } finally { lock.release(); }
  } finally { await c.logout(); }
  return out.reverse(); // newest first
}

export async function sendMessage(creds, { to, subject, text }) {
  const t = nodemailer.createTransport({
    host: creds.smtp.host, port: creds.smtp.port, secure: creds.smtp.secure,
    auth: { user: creds.user, pass: creds.pass },
  });
  await t.sendMail({ from: creds.user, to, subject, text });
  return { ok: true };
}
