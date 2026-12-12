const express = require('express');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 3000;

// ==================== MIDDLEWARE ====================
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files (CSS, JS, images) from the "public" folder
app.use(express.static(path.join(__dirname, 'public')));

// ==================== IN-MEMORY DATABASE (Demo) ====================
const users = [];
const transactions = [];

// ==================== HELPER FUNCTIONS ====================
function generateReceipt() {
  return 'MWB' + Date.now().toString().slice(-8) + Math.random().toString(36).substring(2, 6).toUpperCase();
}

function generateMpesaCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 10; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

// ==================== ROUTES ====================

// Homepage
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Health check (useful for testing)
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'Mawimbi',
    time: new Date().toISOString()
  });
});

// Get all transactions
app.get('/api/transactions', (req, res) => {
  res.json({
    success: true,
    data: transactions.slice().reverse()
  });
});

// Register user
app.post('/api/register', (req, res) => {
  const { name, phone, email, password } = req.body;

  if (!name || !phone || !password) {
    return res.status(400).json({
      success: false,
      message: 'Name, phone and password are required'
    });
  }

  const existing = users.find(u => u.phone === phone);
  if (existing) {
    return res.status(400).json({
      success: false,
      message: 'Phone number already registered'
    });
  }

  const user = {
    id: uuidv4(),
    name,
    phone,
    email: email || null,
    password, // Note: In real production you must hash passwords
    createdAt: new Date().toISOString()
  };

  users.push(user);

  res.json({
    success: true,
    message: 'Account created successfully',
    user: { id: user.id, name: user.name, phone: user.phone }
  });
});

// Login
app.post('/api/login', (req, res) => {
  const { phone, password } = req.body;

  const user = users.find(u => u.phone === phone && u.password === password);
  if (!user) {
    return res.status(401).json({
      success: false,
      message: 'Invalid phone or password'
    });
  }

  res.json({
    success: true,
    message: 'Login successful',
    user: { id: user.id, name: user.name, phone: user.phone }
  });
});

// Buy Airtime (Simulated for now – works without real M-Pesa)
app.post('/api/buy-airtime', (req, res) => {
  const { amount, recipient, network, payerPhone } = req.body;

  if (!amount || !recipient || !payerPhone) {
    return res.status(400).json({
      success: false,
      message: 'Amount, recipient number and payer phone are required'
    });
  }

  const numAmount = Number(amount);
  if (isNaN(numAmount) || numAmount < 10 || numAmount > 10000) {
    return res.status(400).json({
      success: false,
      message: 'Amount must be between KES 10 and KES 10,000'
    });
  }

  const transaction = {
    id: uuidv4(),
    receipt: generateReceipt(),
    mpesaCode: null,
    amount: numAmount,
    recipient,
    network: (network || 'safaricom').toLowerCase(),
    payerPhone,
    status: 'pending',
    airtimeStatus: 'waiting',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  transactions.push(transaction);

  // Simulate STK Push delay
  setTimeout(() => {
    const paymentSuccess = Math.random() > 0.12; // ~88% success rate

    if (paymentSuccess) {
      transaction.status = 'paid';
      transaction.mpesaCode = generateMpesaCode();
      transaction.updatedAt = new Date().toISOString();

      // Simulate airtime delivery
      setTimeout(() => {
        transaction.airtimeStatus = 'delivered';
        transaction.status = 'completed';
        transaction.updatedAt = new Date().toISOString();
      }, 2500);
    } else {
      transaction.status = 'failed';
      transaction.airtimeStatus = 'cancelled';
      transaction.updatedAt = new Date().toISOString();
    }
  }, 3000);

  res.json({
    success: true,
    message: 'STK Push sent. Please check your phone and enter your M-Pesa PIN.',
    transaction: {
      id: transaction.id,
      receipt: transaction.receipt,
      amount: transaction.amount,
      recipient: transaction.recipient,
      status: transaction.status
    }
  });
});

// Check single transaction status
app.get('/api/transaction/:id', (req, res) => {
  const transaction = transactions.find(t => t.id === req.params.id);

  if (!transaction) {
    return res.status(404).json({
      success: false,
      message: 'Transaction not found'
    });
  }

  res.json({
    success: true,
    transaction
  });
});

// Get transactions by phone
app.get('/api/user-transactions/:phone', (req, res) => {
  const userTx = transactions
    .filter(t => t.payerPhone === req.params.phone)
    .reverse();

  res.json({
    success: true,
    data: userTx
  });
});

// ==================== START SERVER ====================
app.listen(PORT, () => {
  console.log(`🌊 Mawimbi is running on port ${PORT}`);
});