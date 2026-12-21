# Chika POS F&B

Sistem Point of Sale (POS) untuk bisnis kuliner — kafe, restoran, dan
cloud kitchen — dengan katalog menu digital, program loyalitas, dan
fitur AI untuk operasional dan pemasaran.

Dokumentasi fitur lengkap: [APP_DOCUMENTATION.md](APP_DOCUMENTATION.md).
Brief panel superadmin platform: [SUPERADMIN_APP_BRIEF.md](SUPERADMIN_APP_BRIEF.md).

## Fitur utama

- **Kasir & manajemen meja** — status meja real-time, pencarian produk,
  barcode, pembayaran tunai/kartu/QRIS, pesanan dapur.
- **Katalog digital publik** — menu online per toko di `/katalog/{slug}`,
  akses via QR code di meja, asisten menu AI, pemesanan dari katalog.
- **Loyalitas pelanggan** — poin otomatis per transaksi dan rekomendasi
  penukaran poin oleh AI.
- **Notifikasi pesanan** — panggilan suara (TTS) dan WhatsApp saat
  pesanan siap.
- **Analisis & konsultasi AI** — dashboard omset/produk terlaris,
  papan peringkat karyawan, konsultan bisnis, AI business plan,
  generator tantangan dan promo.
- **Multi-tenant** — setiap toko terisolasi: data produk, pelanggan,
  transaksi, dan karyawan hanya bisa diakses anggota toko tersebut
  (lihat `firestore.rules` dan `storage.rules`).

## Teknologi

- Next.js (App Router) + React + TypeScript
- Tailwind CSS + shadcn/ui
- Firebase Auth, Firestore, Storage, Cloud Functions
- Genkit + OpenAI untuk fitur AI, ElevenLabs untuk TTS

## Menjalankan lokal

```bash
npm install
cp .env.example .env.local   # isi kredensial Firebase & API key
npm run dev                  # http://localhost:9002
```

Perintah lain:

```bash
npm run typecheck   # cek tipe TypeScript
npm run build       # build produksi
npm run start       # jalankan hasil build
```

## Struktur

```
src/app/          halaman (dashboard, katalog, login, register) + API routes
src/components/   komponen UI dan dashboard
src/contexts/     auth & data dashboard
src/lib/          tipe data, Firebase klien/server, pengaturan
src/ai/           flow Genkit
functions/        Firebase Cloud Functions
firestore.rules   aturan keamanan Firestore (isolasi antar-toko)
storage.rules     aturan keamanan Firebase Storage
```

## Keamanan

- Katalog publik dan pendaftaran toko berjalan lewat API route dengan
  Firebase Admin SDK; klien tidak punya akses publik langsung ke
  Firestore.
- Saldo Pradana Token, daftar admin toko, dan masa langganan katalog
  hanya bisa diubah dari server/superadmin.
- Kredensial hanya lewat environment variable (lihat `.env.example`),
  tidak pernah ditulis di kode.
- Setelah mengubah `firestore.rules` / `storage.rules`, deploy dengan
  `firebase deploy --only firestore:rules,storage` dan uji login
  admin, kasir, serta katalog publik sebelum dipakai pelanggan.
