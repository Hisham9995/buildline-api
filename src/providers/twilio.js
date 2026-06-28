import { config } from '../config.js';

// Send an SMS via Twilio's REST API (no SDK needed).
export async function sendSms({ to, body }) {
  const { sid, token, from } = config.twilio;
  if (!sid || !token || !from) throw new Error('Twilio is not configured (set TWILIO_* in .env)');

  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: to, From: from, Body: body }),
    }
  );
  const j = await res.json();
  if (!res.ok) throw new Error(`twilio: ${res.status} ${j.message || ''}`);
  return { sid: j.sid, status: j.status };
}
