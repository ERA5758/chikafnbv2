# Chika POS F&B

Sistem Point of Sale (POS) untuk bisnis kuliner — kafe, restoran, dan
cloud kitchen — dengan katalog menu digital, program loyalitas, dan
fitur AI untuk operasional dan pemasaran.

Dokumentasi fitur lengkap: [APP_DOCUMENTATION.md](APP_DOCUMENTATION.md).
Brief panel superadmin platform: [SUPERADMIN_APP_BRIEF.md](SUPERADMIN_APP_BRIEF.md).

Aplikasi live di domain resmi https://fnb.era5758.biz.id
(domain vercel.app lama tetap aktif sebagai cadangan).

## Fitur utama

- **Kasir & manajemen meja** — status meja real-time, pencarian produk,
  barcode, pembayaran tunai/kartu/QRIS dinamis nominal pas, pesanan dapur.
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

## QRIS dinamis

Toko menyimpan payload QRIS statisnya sekali di Pengaturan Katalog
(diunggah sebagai gambar lalu dibaca otomatis, atau ditempel sebagai
teks). Setelah itu kasir dan katalog publik menampilkan QR dinamis
dengan nominal transaksi yang sudah terisi, dibuat dari payload statis
sesuai standar EMVCo (`src/lib/qris.ts`, diuji `npm run test:qris`).
Dana tetap masuk langsung ke merchant toko dan kasir mengonfirmasi
pembayaran diterima — ini bukan payment gateway dan tidak ada
deteksi mutasi otomatis. Tanpa payload, pembayaran jatuh kembali ke
gambar QRIS statis dengan nominal manual.

Top-up Pradana Token juga bisa dibayar QRIS dinamis: superadmin
menyimpan payload QRIS platform di panel Pengaturan
(`appSettings/qrisConfig`), lalu dialog top-up menampilkan QR dengan
nominal unik yang sudah terisi.

### Verifikasi otomatis dari mutasi GoPay Merchant

Top-up QRIS terverifikasi otomatis tanpa unggah bukti, memakai sesi
GoPay Merchant yang sama dengan MiraTrade (jalur tidak resmi; GoPay
Merchant tidak menyediakan API publik, polling dibuat sopan maks
1x/15 detik):

1. Di panel superadmin → Pengaturan → QRIS platform, isi payload QRIS
   dan Merchant ID GoPay (format `G...`), simpan.
2. Login OTP GoPay Merchant dari kartu yang sama (WhatsApp/SMS).
   Sesi tersimpan di koleksi `platformSecrets` yang ditolak rules
   klien; alternatifnya env `GOPAY_ACCESS_TOKEN`/`GOPAY_REFRESH_TOKEN`.
3. Toko memilih QRIS di dialog top-up: pengajuan dibuat dulu dengan
   nominal unik yang dikunci (tidak bentrok pengajuan pending lain),
   QR ditampilkan, pembayaran dicocokkan dari mutasi
   merchant-analytics, saldo token bertambah tepat satu kali dan
   satu mutasi hanya melunaskan satu top-up.
4. Pemicu cek: dialog toko (polling 10 detik), tombol "Cek Mutasi
   Sekarang" superadmin, atau cron `GET /api/cron/verify-topups`
   dengan `Authorization: Bearer $CRON_SECRET` (mis. tiap 5 menit).
5. Transfer bank tetap manual dengan bukti seperti sebelumnya, dan
   top-up QRIS yang tidak terdeteksi tetap bisa di-approve manual.

Catatan risiko: merchant yang sama dipakai MiraTrade, jadi nominal
top-up yang persis sama dengan invoice MiraTrade pada jendela waktu
yang sama bisa salah cocok; nominal top-up kelipatan Rp50.000 +
kode unik 100–999 membuat peluangnya kecil.

## Panel superadmin

Pemilik platform mengelola seluruh tenant di `/superadmin`: ringkasan
platform (toko, pengguna, saldo token, transaksi, pendapatan 6 bulan),
daftar & detail toko (karyawan, penyesuaian saldo token tercatat,
perpanjangan langganan katalog, aktif/nonaktif toko), verifikasi
top-up token (approve menambah saldo tepat satu kali, pelanggan
menerima notifikasi WhatsApp dari Cloud Function), dan pengaturan
global (`appSettings`: biaya platform, rekening top-up, WhatsApp,
promo login). Semua aksi tercatat di koleksi `superadminAuditLogs`.

API-nya di `src/app/api/superadmin/*` dan hanya menerima token
pengguna dengan custom claim `role=superadmin` atau dokumen
`users/{uid}` berperan superadmin aktif. Menjadikan akun sebagai
superadmin:

```bash
FIREBASE_PROJECT_ID=... FIREBASE_CLIENT_EMAIL=... FIREBASE_PRIVATE_KEY=... \
  node scripts/set-superadmin.mjs email@contoh.com "Nama Superadmin"
```

Setelah itu pengguna logout/login lagi; login superadmin otomatis
diarahkan ke `/superadmin`, bukan dashboard toko.

## Typecheck

`npx tsc --noEmit` bersih (0 error) dan build menegakkan cek tipe
(`ignoreBuildErrors` sudah dicabut). File duplikat lama di
`src/components/dashboard/views/` dan beberapa komponen dashboard
lama tidak diimpor kode hidup (dashboard memakai
`src/app/dashboard/views/*`); file-file itu dikeluarkan dari
typecheck lewat `exclude` di `tsconfig.json` dan aman dihapus dari
repo bila sudah yakin tidak dibutuhkan.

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

## Harga resmi

Paket per outlet/bulan (sumber: `src/lib/subscription-plans.ts`):
Starter Rp49.000 (kasir + katalog + QRIS, 300 WhatsApp, tanpa AI),
Growth Rp129.000 (AI CS 1.000 balasan, 1.500 WhatsApp),
Bisnis Rp299.000 (s.d. 3 outlet, AI CS 3.000 balasan, 4.500 WhatsApp).
Trial 14 hari fitur Growth untuk toko baru. Tahunan bayar 10 bulan.
Kelebihan kuota memakai saldo token bersama (top-up min Rp25.000):
WhatsApp Rp20/pesan, balasan AI Rp150/balasan. Token lama tenant
terkonversi Rp1.000/token dan tidak hangus — bisa langsung membayar
paket (Starter = 49 token lama) maupun kelebihan kuota.

Checkout QRIS langganan sekali klik: tombol **Bayar QRIS** di kartu
paket membuat QRIS berbingkai kop "Chika POS" (footer "System SaaS
by MiraHub"), total persis + kode unik, berlaku 1x24 jam, halaman
bayar publik `/bayar-langganan/[token]`, dan paket aktif otomatis
sesudah webhook `payment.paid` terverifikasi HMAC (idempotent;
kode unik bukan pendapatan). Riwayat order + kuitansi PDF tersedia
di kartu paket. Bayar memakai saldo token tetap pilihan kedua.
Checkout aktif bila env `PAYMENT_HUB_URL` + `PAYMENT_HUB_API_KEY` +
`PAYMENT_HUB_WEBHOOK_SECRET` terisi di Vercel; bila belum, tombol
menampilkan daftar env yang kurang.

## Provisioning MiraHub otomatis

Satu langganan Chika POS sudah termasuk MiraHub (MiraQRIS +
WhatsApp AI CS) beserta kuotanya: tenant MiraHub tipe `chika-fnb`
dibuat otomatis saat toko dibuat (trial 14 hari kuota Growth
1.500 WhatsApp + 1.000 AI) atau saat admin pertama membuka
Pengaturan -> Koneksi MiraHub, lalu kuotanya disinkronkan mengikuti
paket (Starter 300/0 tanpa AI, Growth 1.500/1.000, Bisnis
4.500/3.000; trial/paket habis atau toko nonaktif = 0/0) pada
checkout lunas, pembayaran paket dari saldo token, aksi superadmin,
dan lazy check saat halaman koneksi dibuka. Tenant provisioning
tidak melihat harga paket MiraHub, hanya kuota + top-up; owner
pairing WhatsApp + mengatur QRIS di dashboard MiraHub dengan email
owner toko yang terverifikasi.

Kredensial hasil provisioning (API key + webhook secret, terotasi
tiap panggilan sah) disimpan terenkripsi AES-256-GCM server-side di
koleksi `mirahubConnections` (rules server-only) dan tidak pernah
dikirim ke klien. Koneksi manual existing tidak pernah ditimpa
diam-diam: pindah ke otomatis hanya lewat tombol eksplisit
berperingatan di Pengaturan -> Koneksi MiraHub. Env provisioning
kosong/gagal = pesan jujur + fallback manual, registrasi toko tidak
pernah gagal karenanya. Env server: `CHIKA_PROVISIONING_SECRET`
(sama dengan secret provisioning sisi MiraHub) + `MIRAHUB_BASE_URL`
opsional (bawaan `https://hub.era5758.biz.id`), diisi langsung di
Vercel jangan lewat chat/commit. Webhook `payment.paid` tenant
diterima di `/api/webhooks/mirahub` (verifikasi HMAC, konvensi
external_id `chikafnb-{storeId}-...`); pelunasan order kasir/katalog
lewat MiraHub belum dibangun, webhook terverifikasi baru dicatat
sebagai tanda terima.
