import crypto from 'node:crypto';
import { config } from './config.js';

// ── AES-256-GCM at-rest encryption for OAuth tokens ──────────────────────────
function key() {
  return Buffer.from(config.encryptionKey, 'hex'); // 32 bytes
}

export function encrypt(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join('.');
}

export function decrypt(blob) {
  const [ivB, tagB, ctB] = String(blob).split('.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(ivB, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ctB, 'base64')), decipher.final()]).toString('utf8');
}

export function encryptJSON(obj) { return encrypt(JSON.stringify(obj)); }
export function decryptJSON(blob) { return JSON.parse(decrypt(blob)); }

// ── HMAC signing for cookies and OAuth state (CSRF) ──────────────────────────
function hmac(data) {
  return crypto.createHmac('sha256', config.sessionSecret).update(data).digest('base64url');
}

export function sign(value) {
  const v = Buffer.from(String(value)).toString('base64url');
  return `${v}.${hmac(v)}`;
}

export function unsign(signed) {
  if (!signed || !signed.includes('.')) return null;
  const [v, sig] = signed.split('.');
  if (!crypto.timingSafeEqual(Buffer.from(hmac(v)), Buffer.from(sig || ''))) return null;
  return Buffer.from(v, 'base64url').toString('utf8');
}

export function randomId() {
  return crypto.randomBytes(16).toString('hex');
}
