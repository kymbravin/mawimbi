const axios = require('axios');
require('dotenv').config();

const isSandbox = process.env.MPESA_ENV !== 'production';

const BASE_URL = isSandbox
  ? 'https://sandbox.safaricom.co.ke'
  : 'https://api.safaricom.co.ke';

// 1. Get Access Token
async function getAccessToken() {
  const auth = Buffer.from(
    `${process.env.CONSUMER_KEY}:${process.env.CONSUMER_SECRET}`
  ).toString('base64');

  const response = await axios.get(
    `${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`,
    {
      headers: { Authorization: `Basic ${auth}` }
    }
  );

  return response.data.access_token;
}

// 2. Generate Password & Timestamp
function getPassword() {
  const timestamp = new Date()
    .toISOString()
    .replace(/[^0-9]/g, '')
    .slice(0, 14);

  const password = Buffer.from(
    process.env.SHORTCODE + process.env.PASSKEY + timestamp
  ).toString('base64');

  return { password, timestamp };
}

// 3. STK Push
async function stkPush({ amount, phone, accountReference, description }) {
  const token = await getAccessToken();
  const { password, timestamp } = getPassword();

  // Format phone to 2547XXXXXXXX
  let formattedPhone = phone.replace(/\s+/g, '');
  if (formattedPhone.startsWith('0')) {
    formattedPhone = '254' + formattedPhone.slice(1);
  } else if (formattedPhone.startsWith('+')) {
    formattedPhone = formattedPhone.slice(1);
  }

  const payload = {
    BusinessShortCode: process.env.SHORTCODE,
    Password: password,
    Timestamp: timestamp,
    TransactionType: 'CustomerPayBillOnline',
    Amount: Math.ceil(amount),          // must be integer
    PartyA: formattedPhone,
    PartyB: process.env.SHORTCODE,
    PhoneNumber: formattedPhone,
    CallBackURL: process.env.CALLBACK_URL,
    AccountReference: accountReference || 'Mawimbi',
    TransactionDesc: description || 'Airtime purchase'
  };

  const response = await axios.post(
    `${BASE_URL}/mpesa/stkpush/v1/processrequest`,
    payload,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    }
  );

  return response.data;
}

module.exports = { stkPush, getAccessToken };