# Mawimbi — airtime on the wind

Node/Express backend + static frontend.

## Run (demo mode, no keys needed)
    npm install
    cp .env.example .env
    npm start        # http://localhost:3000

MOCK=true simulates the SMS code (shown on screen), the M-Pesa prompt and the airtime delivery.

## Go live
1. Set MOCK=false in .env.
2. Daraja: create an app at developer.safaricom.co.ke, add key/secret/shortcode/passkey, DARAJA_ENV=production.
3. Africa's Talking: add AT_USERNAME + AT_API_KEY (fund the airtime wallet).
4. Host on HTTPS and set PUBLIC_URL so Safaricom can reach /api/mpesa/callback/:id.
5. Before real money: swap the in-memory stores for a database (SQLite/Postgres) and verify the callback source.
