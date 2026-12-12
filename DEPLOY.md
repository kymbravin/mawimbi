# Going live checklist

## 1. Accounts (start these first, they take longest)
- [ ] M-Pesa Paybill or Till number registered to your business (Safaricom business team, not the dev portal)
- [ ] Daraja account (developer.safaricom.co.ke) -> Go Live -> get production Consumer Key/Secret + Passkey
- [ ] Africa's Talking LIVE app + API key; email airtime@africastalking.com to activate airtime; fund your airtime wallet
- [ ] A domain (e.g. mawimbi.co.ke) and a server with a public HTTPS URL

## 2. .env on the server
    MOCK=false
    PORT=3000
    PUBLIC_URL=https://mawimbi.co.ke
    DARAJA_ENV=production
    DARAJA_KEY=...  DARAJA_SECRET=...  DARAJA_SHORTCODE=...  DARAJA_PASSKEY=...
    AT_USERNAME=your_live_username  AT_API_KEY=...  AT_PRODUCT=...

## 3. Server (Ubuntu VPS)
    sudo apt update && sudo apt install -y nginx certbot python3-certbot-nginx
    curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt install -y nodejs
    sudo npm i -g pm2
    cd /var/www/mawimbi && npm install --omit=dev
    pm2 start server.js --name mawimbi && pm2 save && pm2 startup

    # /etc/nginx/sites-available/mawimbi
    server {
      server_name mawimbi.co.ke www.mawimbi.co.ke;
      location / { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $remote_addr; }
    }
    sudo ln -s /etc/nginx/sites-available/mawimbi /etc/nginx/sites-enabled/
    sudo certbot --nginx -d mawimbi.co.ke -d www.mawimbi.co.ke

## 4. Test with real money, small
1. Buy KES 10 airtime to your own number. Confirm: prompt arrives, PIN works, airtime lands.
2. Cancel a prompt. Confirm the page shows "Payment not completed".
3. Check orders.jsonl is being written.
