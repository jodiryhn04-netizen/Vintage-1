# SnapBooth Pro — Software Photobooth Bisnis + QRIS Midtrans

Paket lengkap aplikasi photobooth *self-service* dengan integrasi **QRIS Midtrans Core API** (`create-qris`, verifikasi webhook `SHA-512`, dan *auto-polling* status `PAID` langsung di layar kiosk).

## 1. Cara Update ke GitHub Pages
1. Ekstrak file ZIP ini dan timpa isi folder repositori lokal Anda (misal `Snapboth-Admin`).
2. Buka **GitHub Desktop** → klik **Commit to main** → klik **Push origin**.
3. Dalam 1 menit, tampilan web di GitHub Pages otomatis diperbarui.

## 2. Cara Mengaktifkan QRIS Midtrans Otomatis
1. **Deploy folder `server/`** ke layanan hosting Node.js gratis/murah seperti **Render.com** atau **Railway.app** (pilih Root Directory: `server`, Start Command: `npm start`).
2. **Pasang Environment Variables** di Render/Railway (lihat `server/.env.example`):
   - `MIDTRANS_SERVER_KEY` = Server Key dari Dashboard Midtrans (Sandbox atau Production).
   - `MIDTRANS_IS_PRODUCTION` = `false` (untuk tes Sandbox) atau `true` (untuk terima uang asli).
3. **Pasang Webhook di Dashboard Midtrans:**
   - Masuk ke **Settings → Configuration → Payment Notification URL**, isi dengan:
     `https://<domain-server-anda>/api/webhook`
4. **Hubungkan di Layar Admin Photobooth:**
   - Buka aplikasi web Anda → klik **Admin** (PIN default `1234`) → tab **Pengaturan Booth & Harga**.
   - Isi kolom **URL Server Backend QRIS Midtrans** dengan `https://<domain-server-anda>` lalu klik **Simpan**.
   - Selesai! Layar pembayaran sekarang otomatis membuat QRIS dinamis Midtrans dan langsung lanjut ke **Pilih Frame** begitu pembayaran berstatus `PAID`.
