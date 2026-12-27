const express = require('express');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

// Muat file .env jika dotenv terpasang (opsional)
try { require('dotenv').config(); } catch (e) {}

const app = express();
const PORT = process.env.PORT || 3000;
const MIDTRANS_SERVER_KEY = (process.env.MIDTRANS_SERVER_KEY || '').trim();
const MIDTRANS_IS_PRODUCTION = String(process.env.MIDTRANS_IS_PRODUCTION || 'false').toLowerCase() === 'true';
const MIDTRANS_BASE_URL = MIDTRANS_IS_PRODUCTION
  ? 'https://api.midtrans.com'
  : 'https://api.sandbox.midtrans.com';

// CORS agar GitHub Pages / Vercel dapat memanggil API backend ini
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: '25mb' }));
app.use(express.static(path.join(__dirname, '..')));

const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
app.use('/downloads', express.static(uploadsDir));

// Penyimpanan status order di memori
const invoices = new Map();

function midtransAuthHeader() {
  return 'Basic ' + Buffer.from(`${MIDTRANS_SERVER_KEY}:`).toString('base64');
}

function mapMidtransStatus(txStatus, fraudStatus) {
  if ((txStatus === 'settlement' || txStatus === 'capture') && fraudStatus !== 'deny') return 'PAID';
  if (txStatus === 'expire') return 'EXPIRED';
  if (txStatus === 'cancel' || txStatus === 'deny') return 'FAILED';
  return 'PENDING';
}

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    midtransConfigured: Boolean(MIDTRANS_SERVER_KEY),
    environment: MIDTRANS_IS_PRODUCTION ? 'production' : 'sandbox'
  });
});

// 1. Buat QRIS Dinamis via Midtrans Core API (/v2/charge)
app.post('/api/create-qris', async (req, res) => {
  try {
    const { amount, packageName, prints } = req.body || {};
    const grossAmount = Math.round(Number(amount) || 0);
    if (grossAmount <= 0) {
      return res.status(400).json({ error: 'Nominal pembayaran harus lebih dari 0' });
    }
    if (!MIDTRANS_SERVER_KEY) {
      return res.status(500).json({ error: 'MIDTRANS_SERVER_KEY belum diisi di environment server' });
    }

    const orderId = `SB-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
    const payload = {
      payment_type: 'qris',
      transaction_details: {
        order_id: orderId,
        gross_amount: grossAmount
      },
      item_details: [
        {
          id: 'photobooth-session',
          price: grossAmount,
          quantity: 1,
          name: `${packageName || 'Sesi Photobooth'} (${prints || 1}x)`.slice(0, 50)
        }
      ],
      qris: {
        acquirer: 'gopay'
      }
    };

    const mtRes = await fetch(`${MIDTRANS_BASE_URL}/v2/charge`, {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'Authorization': midtransAuthHeader()
      },
      body: JSON.stringify(payload)
    });

    const data = await mtRes.json();
    if (!mtRes.ok || (data.status_code && !['200', '201'].includes(String(data.status_code)))) {
      return res.status(502).json({
        error: data.status_message || 'Midtrans menolak permintaan QRIS',
        details: data
      });
    }

    const qrAction = Array.isArray(data.actions)
      ? data.actions.find(a => a.name === 'generate-qr-code-v2' || a.name === 'generate-qr-code')
      : null;

    const record = {
      orderId,
      transactionId: data.transaction_id || '',
      amount: grossAmount,
      packageName: packageName || 'Paket Photobooth',
      status: 'PENDING',
      qrUrl: qrAction ? qrAction.url : '',
      qrString: data.qr_string || '',
      createdAt: new Date().toISOString()
    };

    invoices.set(orderId, record);
    return res.json(record);
  } catch (err) {
    console.error('Error create-qris:', err);
    return res.status(500).json({ error: 'Gagal menghubungi Midtrans: ' + err.message });
  }
});

// 2. Webhook Midtrans dengan Verifikasi Signature SHA-512
app.post('/api/webhook', (req, res) => {
  try {
    const {
      order_id,
      status_code,
      gross_amount,
      signature_key,
      transaction_status,
      fraud_status
    } = req.body || {};

    if (!order_id || !status_code || !gross_amount || !signature_key) {
      return res.status(400).json({ error: 'Payload webhook tidak lengkap' });
    }
    if (!MIDTRANS_SERVER_KEY) {
      return res.status(500).json({ error: 'MIDTRANS_SERVER_KEY belum dikonfigurasi' });
    }

    // Verifikasi resmi Midtrans: SHA512(order_id + status_code + gross_amount + ServerKey)
    const rawSign = `${order_id}${status_code}${gross_amount}${MIDTRANS_SERVER_KEY}`;
    const expectedSig = crypto.createHash('sha512').update(rawSign).digest('hex');

    const sigBuf = Buffer.from(String(signature_key), 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      console.warn('Signature Midtrans tidak valid untuk order:', order_id);
      return res.status(403).json({ error: 'Invalid signature_key' });
    }

    const existing = invoices.get(order_id) || { orderId: order_id, status: 'PENDING' };
    // Idempotency: jangan turunkan status jika sudah PAID
    if (existing.status !== 'PAID') {
      existing.status = mapMidtransStatus(transaction_status, fraud_status);
      existing.updatedAt = new Date().toISOString();
      invoices.set(order_id, existing);
    }

    return res.status(200).json({ ok: true, orderId: order_id, status: existing.status });
  } catch (err) {
    console.error('Error webhook:', err);
    return res.status(500).json({ error: 'Webhook error' });
  }
});

// 3. Cek Status Pembayaran (Auto-Polling dari Layar Kiosk + Fallback GET Status Midtrans)
app.get('/api/check-status/:orderId', async (req, res) => {
  const orderId = req.params.orderId;
  const inv = invoices.get(orderId);

  if (inv && inv.status === 'PAID') {
    return res.json({ orderId, status: 'PAID' });
  }

  // Fallback langsung cek ke API Status Midtrans jika webhook terlambat atau belum terpasang
  if (MIDTRANS_SERVER_KEY) {
    try {
      const mtRes = await fetch(`${MIDTRANS_BASE_URL}/v2/${encodeURIComponent(orderId)}/status`, {
        headers: {
          'Accept': 'application/json',
          'Authorization': midtransAuthHeader()
        }
      });
      if (mtRes.ok) {
        const data = await mtRes.json();
        const mapped = mapMidtransStatus(data.transaction_status, data.fraud_status);
        if (inv) {
          inv.status = mapped;
          invoices.set(orderId, inv);
        }
        return res.json({ orderId, status: mapped, rawStatus: data.transaction_status });
      }
    } catch (e) {
      // Gunakan status lokal jika jaringan sedang lambat
    }
  }

  if (!inv) return res.status(404).json({ error: 'Order tidak ditemukan' });
  return res.json({ orderId, status: inv.status });
});

// 4. Upload Hasil Strip PNG untuk Link Download QR Tamu
app.post('/api/upload', (req, res) => {
  try {
    const { sessionCode, imageBase64 } = req.body || {};
    if (!sessionCode || !imageBase64) {
      return res.status(400).json({ error: 'Data upload tidak lengkap' });
    }
    const cleanCode = String(sessionCode).replace(/[^a-zA-Z0-9_-]/g, '');
    const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, '');
    const filePath = path.join(uploadsDir, `${cleanCode}.png`);
    fs.writeFileSync(filePath, Buffer.from(base64Data, 'base64'));
    const baseUrl = (process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    return res.json({ ok: true, downloadUrl: `${baseUrl}/downloads/${cleanCode}.png` });
  } catch (err) {
    return res.status(500).json({ error: 'Gagal menyimpan foto' });
  }
});

app.listen(PORT, () => {
  console.log(`SnapBooth Pro Server aktif di port ${PORT} (Midtrans: ${MIDTRANS_IS_PRODUCTION ? 'PRODUCTION' : 'SANDBOX'})`);
});
