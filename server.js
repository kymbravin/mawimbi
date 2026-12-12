require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const E = process.env;
const MOCK = E.MOCK !== 'false';
const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.get('/healthz', (req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, 'public')));

const BUNDLES = [ // edit prices/products to match your Africa's Talking data products
  { id: 'b1', label: '1 GB', note: '1 hour', price: 19, qty: 1, unit: 'GB', validity: 'Day' },
  { id: 'b2', label: '350 MB', note: '7 days', price: 47, qty: 350, unit: 'MB', validity: 'Week' },
  { id: 'b3', label: '2.5 GB', note: '7 days', price: 300, qty: 2.5, unit: 'GB', validity: 'Week' },
  { id: 'b4', label: '6 GB', note: '7 days', price: 700, qty: 6, unit: 'GB', validity: 'Week' }
];
app.get('/api/bundles', (req, res) => res.json(BUNDLES));
const otps = new Map();     // phone -> {code, exp, tries}
const tokens = new Map();   // token -> {phone, exp}
const orders = new Map();   // id -> order
const hits = new Map();     // ip -> [timestamps]

// ---------- helpers ----------
function normalize(p = '') {
  const d = String(p).replace(/\D/g, '');
  const m = d.match(/^(?:254|0)?([17]\d{8})$/);
  return m ? '254' + m[1] : null;
}
function limit(max, windowMs) {
  return (req, res, next) => {
    const now = Date.now();
    const arr = (hits.get(req.ip) || []).filter(t => now - t < windowMs);
    if (arr.length >= max) return res.status(429).json({ error: 'Too many requests. Try again in a minute.' });
    arr.push(now); hits.set(req.ip, arr); next();
  };
}
const log = o => fs.appendFile('orders.jsonl', JSON.stringify({ t: new Date().toISOString(), ...o }) + '\n', () => {});
const authed = (req, res, next) => {
  const t = tokens.get(req.body.token);
  if (!t || t.exp < Date.now()) return res.status(401).json({ error: 'Session expired. Please verify your number again.' });
  req.phone = t.phone; next();
};

// ---------- Africa's Talking ----------
const atBase = () => (E.AT_USERNAME === 'sandbox' ? 'https://api.sandbox.africastalking.com' : 'https://api.africastalking.com');
async function sendSms(phone, message) {
  if (MOCK || !E.AT_API_KEY) return console.log(`[SMS -> +${phone}] ${message}`);
  const r = await fetch(`${atBase()}/version1/messaging`, {
    method: 'POST',
    headers: { apiKey: E.AT_API_KEY, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ username: E.AT_USERNAME, to: '+' + phone, message })
  });
  if (!r.ok) throw new Error('SMS failed');
}
async function sendData(phone, b) {
  if (MOCK || !E.AT_API_KEY) return { status: 'Sent', ref: 'MOCK' + Date.now() };
  const r = await fetch('https://bundles.africastalking.com/mobile/data/request', {
    method: 'POST',
    headers: { apiKey: E.AT_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ username: E.AT_USERNAME, productName: E.AT_PRODUCT, recipients: [{ phoneNumber: '+' + phone, quantity: b.qty, unit: b.unit, validity: b.validity, metadata: {} }] })
  });
  const j = await r.json();
  const resp = (j.entries || [])[0] || {};
  return { status: resp.status || 'Failed', ref: resp.transactionId };
}
async function sendAirtime(phone, amount) {
  if (MOCK || !E.AT_API_KEY) return { status: 'Sent', ref: 'MOCK' + Date.now() };
  const r = await fetch(`${atBase()}/version1/airtime/send`, {
    method: 'POST',
    headers: { apiKey: E.AT_API_KEY, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      username: E.AT_USERNAME,
      recipients: JSON.stringify([{ phoneNumber: '+' + phone, amount: `KES ${amount}` }])
    })
  });
  const j = await r.json();
  const resp = (j.responses || [])[0] || {};
  return { status: resp.status || 'Failed', ref: resp.requestId };
}

// ---------- Daraja (M-Pesa) ----------
const darajaBase = () => (E.DARAJA_ENV === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke');
async function darajaAuth() {
  const auth = Buffer.from(`${E.DARAJA_KEY}:${E.DARAJA_SECRET}`).toString('base64');
  const tr = await fetch(`${darajaBase()}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${auth}` } });
  const { access_token } = await tr.json();
  const timestamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  const password = Buffer.from(E.DARAJA_SHORTCODE + E.DARAJA_PASSKEY + timestamp).toString('base64');
  return { access_token, timestamp, password };
}
async function stkPush(phone, amount, orderId) {
  const { access_token, timestamp, password } = await darajaAuth();
  const r = await fetch(`${darajaBase()}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      BusinessShortCode: E.DARAJA_SHORTCODE, Password: password, Timestamp: timestamp,
      TransactionType: E.DARAJA_TXN_TYPE || 'CustomerPayBillOnline', Amount: amount, PartyA: phone,
      PartyB: E.DARAJA_PARTYB || E.DARAJA_SHORTCODE, PhoneNumber: phone,
      CallBackURL: `${E.PUBLIC_URL}/api/mpesa/callback/${orderId}`,
      AccountReference: 'Mawimbi', TransactionDesc: 'Airtime'
    })
  });
  const j = await r.json();
  if (j.ResponseCode !== '0') throw new Error(j.errorMessage || j.ResponseDescription || 'STK push failed');
  return j.CheckoutRequestID;
}
// Ask Safaricom directly whether this checkout was paid. Never trust the callback body alone.
async function stkQuery(checkoutId) {
  const { access_token, timestamp, password } = await darajaAuth();
  const r = await fetch(`${darajaBase()}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ BusinessShortCode: E.DARAJA_SHORTCODE, Password: password, Timestamp: timestamp, CheckoutRequestID: checkoutId })
  });
  return r.json();
}
async function verify(order) {
  if (order.status !== 'pending' || order.verifying || !order.checkoutId) return;
  order.verifying = true;
  try {
    const j = await stkQuery(order.checkoutId);
    if (j.ResultCode === undefined) return;            // still processing
    if (String(j.ResultCode) === '0' && order.status === 'pending') {
      order.status = 'paying';
      order.mpesaReceipt = order.claimedReceipt;
      await fulfil(order);
    } else if (order.status === 'pending') {
      order.status = 'failed'; order.reason = j.ResultDesc; log(order);
    }
  } catch (e) { /* try again on next poll */ }
  finally { order.verifying = false; order.lastCheck = Date.now(); }
}

async function fulfil(order) {
  try {
    const res = order.bundle ? await sendData(order.recipient, order.bundle) : await sendAirtime(order.recipient, order.amount);
    order.status = /sent|success/i.test(res.status) ? 'complete' : 'paid_airtime_failed';
    order.airtimeRef = res.ref;
  } catch (e) { order.status = 'paid_airtime_failed'; }
  log(order);
}

// ---------- routes ----------
app.post('/api/otp/send', limit(5, 60000), async (req, res) => {
  const phone = normalize(req.body.phone);
  if (!phone) return res.status(400).json({ error: 'Enter a valid Kenyan number, e.g. 0712 345 678.' });
  const code = String(crypto.randomInt(100000, 1000000));
  otps.set(phone, { code, exp: Date.now() + 5 * 60000, tries: 0 });
  try { await sendSms(phone, `Your Mawimbi code is ${code}. It expires in 5 minutes.`); }
  catch { return res.status(502).json({ error: 'Could not send the code. Try again.' }); }
  res.json({ ok: true, phone, ...(MOCK ? { devCode: code } : {}) });
});

app.post('/api/otp/verify', limit(10, 60000), (req, res) => {
  const phone = normalize(req.body.phone);
  const o = phone && otps.get(phone);
  if (!o || o.exp < Date.now()) return res.status(400).json({ error: 'Code expired. Request a new one.' });
  if (++o.tries > 5) { otps.delete(phone); return res.status(429).json({ error: 'Too many attempts. Request a new code.' }); }
  if (o.code !== String(req.body.code)) return res.status(400).json({ error: 'That code is wrong. Check the SMS and try again.' });
  otps.delete(phone);
  const token = crypto.randomBytes(24).toString('hex');
  tokens.set(token, { phone, exp: Date.now() + 30 * 60000 });
  res.json({ token, phone });
});

app.post('/api/checkout', limit(10, 60000), authed, async (req, res) => {
  const bundle = BUNDLES.find(b => b.id === req.body.bundleId);
  const amount = bundle ? bundle.price : Math.floor(Number(req.body.amount));
  if (!bundle && !(amount >= 10 && amount <= 5000)) return res.status(400).json({ error: 'Choose an amount between KES 10 and 5,000.' });
  const recipient = normalize(req.body.recipient) || req.phone;
  const payer = req.phone;
  const id = crypto.randomUUID();
  const order = { id, bundle, amount, recipient, payer, status: 'pending', created: Date.now() };
  orders.set(id, order);
  try {
    if (MOCK) {
      setTimeout(() => { order.status = 'paying'; fulfil(order); }, 4000);
    } else {
      order.checkoutId = await stkPush(payer, amount, id);
    }
    res.json({ orderId: id });
  } catch (e) {
    order.status = 'failed'; res.status(502).json({ error: 'M-Pesa prompt failed: ' + e.message });
  }
});

// Safaricom calls this after the customer approves/cancels. We only use it as a nudge, then verify with Safaricom.
app.post('/api/mpesa/callback/:id', (req, res) => {
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  const order = orders.get(req.params.id);
  const cb = req.body?.Body?.stkCallback;
  if (!order || !cb || order.status !== 'pending') return;
  const items = cb.CallbackMetadata?.Item || [];
  order.claimedReceipt = (items.find(i => i.Name === 'MpesaReceiptNumber') || {}).Value;
  verify(order);
});

app.get('/api/order/:id', (req, res) => {
  const o = orders.get(req.params.id);
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  if (!MOCK && o.status === 'pending' && Date.now() - (o.lastCheck || o.created) > 6000) verify(o);
  const { id, bundle, amount, recipient, status, mpesaReceipt, reason, created } = o;
  res.json({ id, item: bundle ? bundle.label + ' data' : 'Airtime', amount, recipient, status, mpesaReceipt, reason, created });
});

setInterval(() => { const n = Date.now(); for (const [k, v] of tokens) if (v.exp < n) tokens.delete(k); }, 60000);
app.listen(E.PORT || 3000, () => console.log(`Mawimbi running on http://localhost:${E.PORT || 3000} (${MOCK ? 'MOCK mode' : 'LIVE mode'})`));
