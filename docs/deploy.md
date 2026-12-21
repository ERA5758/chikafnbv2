# Deploy & uji Chika POS

## Yang di-deploy

1. **Aplikasi** (Next.js) — Firebase App Hosting (`apphosting.yaml`
   sudah ada) atau Vercel, dari branch `main` repo ini.
2. **Firestore + Storage rules** — wajib, versi lama terbuka untuk
   publik (`allow read, write: if true`).
3. **Cloud Functions** (`functions/`) — notifikasi WhatsApp top-up
   dan sinkron riwayat; deploy bila berubah.

## Environment variable aplikasi

Lihat `.env.example`. Minimal:

- `NEXT_PUBLIC_FIREBASE_*` (6 nilai dari Firebase Console)
- `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`,
  `FIREBASE_PRIVATE_KEY` (service account, server saja)
- `OPENAI_API_KEY` untuk fitur AI
- `WHATSAPP_DEVICE_ID`, `WHATSAPP_ADMIN_GROUP` untuk notifikasi
- Opsional deteksi mutasi: `GOPAY_MERCHANT_ID`,
  `GOPAY_ACCESS_TOKEN`, `GOPAY_REFRESH_TOKEN`, `CRON_SECRET`

## Langkah deploy (Firebase)

```bash
npm ci
npx firebase login
npx firebase use <PROJECT_ID>
npx firebase deploy --only firestore:rules,storage
npx firebase deploy --only functions
# Aplikasi: Firebase Console > App Hosting > backend dari repo ini,
# atau: npx firebase deploy --only hosting
```

## Setelah deploy

1. Jadikan akun pemilik superadmin:
   `node scripts/set-superadmin.mjs email@contoh.com "Nama"`
   (env Admin SDK terpasang), lalu logout/login, buka `/superadmin`.
2. Panel superadmin → Pengaturan → QRIS platform: unggah gambar QRIS
   MiraTrade, isi Merchant ID GoPay, simpan, lalu login OTP GoPay
   Merchant untuk deteksi mutasi.
3. Pasang cron cek mutasi tiap 5 menit:
   `GET /api/cron/verify-topups` dengan header
   `Authorization: Bearer $CRON_SECRET`.

## Checklist uji

- [ ] Login admin toko: dashboard hanya menampilkan toko sendiri
- [ ] Login kasir: bisa transaksi, tidak bisa ubah saldo token
- [ ] Login superadmin: diarahkan ke `/superadmin`, data semua toko
- [ ] Katalog publik `/katalog/{slug}` terbuka tanpa login
- [ ] Kasir: metode QRIS menampilkan QR nominal pas, scan terbaca
      nama merchant + nominal benar di aplikasi pembayaran
- [ ] Katalog: dialog Bayar QRIS nominal sesuai total keranjang
- [ ] Top-up QRIS nominal kecil: terverifikasi otomatis < 1 menit,
      saldo token bertambah tepat satu kali
- [ ] Top-up transfer bank: bukti terunggah, approve di superadmin,
      saldo bertambah, notifikasi WhatsApp masuk
- [ ] Toko dinonaktifkan superadmin: login tenant tertolak
