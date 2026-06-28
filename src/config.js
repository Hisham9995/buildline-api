import 'dotenv/config';

function req(name, fallback) {
  const v = process.env[name] ?? fallback;
  return v;
}

export const config = {
  port: parseInt(req('PORT', '8787'), 10),
  appOrigin: req('APP_ORIGIN', 'http://localhost:5173'),
  baseUrl: req('BASE_URL', 'http://localhost:8787'),
  sessionSecret: req('SESSION_SECRET', ''),
  encryptionKey: req('ENCRYPTION_KEY', ''),

  google: {
    clientId: req('GOOGLE_CLIENT_ID', ''),
    clientSecret: req('GOOGLE_CLIENT_SECRET', ''),
  },
  microsoft: {
    clientId: req('MS_CLIENT_ID', ''),
    clientSecret: req('MS_CLIENT_SECRET', ''),
    tenant: req('MS_TENANT', 'common'),
  },
  twilio: {
    sid: req('TWILIO_ACCOUNT_SID', ''),
    token: req('TWILIO_AUTH_TOKEN', ''),
    from: req('TWILIO_FROM', ''),
  },
};

export function assertSecrets() {
  const problems = [];
  if (!/^[0-9a-fA-F]{64}$/.test(config.encryptionKey))
    problems.push('ENCRYPTION_KEY must be 64 hex chars (run: openssl rand -hex 32)');
  if ((config.sessionSecret || '').length < 16)
    problems.push('SESSION_SECRET should be a long random string (run: openssl rand -hex 32)');
  if (problems.length) {
    console.error('\n[config] Fix your .env before starting:\n - ' + problems.join('\n - ') + '\n');
    process.exit(1);
  }
}

export function providerConfigured(p) {
  if (p === 'google') return !!(config.google.clientId && config.google.clientSecret);
  if (p === 'microsoft') return !!(config.microsoft.clientId && config.microsoft.clientSecret);
  return false;
}
