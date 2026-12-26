# USANG — jangan deploy

Folder `functions/` ini **usang sejak 26 Des 2026** (keputusan
pengguna: "Gas ganti Cloud Functions, tanpa Blaze"). Project
Firebase bersama tetap paket Spark; tidak ada deploy Cloud
Functions baru dari repo ini, dan konfigurasi `functions`
(runtime nodejs20) sudah dicabut dari `firebase.json`.

Pengganti di aplikasi utama (Next.js):

- `onTopUpRequestCreate` (sinkron riwayat top-up ke subkoleksi
  toko) → `writeTopUpRequestWithHistory`
  (`src/lib/server/topup-history.ts`), dipanggil kedua jalur
  pembuatan pengajuan di `POST /api/top-up` (QRIS payment hub +
  transfer/QRIS lama), atomik satu batch, id sama.
- `onTopUpRequestUpdate` (sinkron status) → transaksi
  `decideTopUp` (`src/lib/server/topup-approval.ts`), jalur
  tunggal setujui/tolak/lunas (panel superadmin, webhook/check
  payment hub, verifikasi mutasi, cron verifikasi).
- `sendDailySalesSummary` → route `GET
  /api/cron/daily-sales-summary` (Bearer `CRON_SECRET`, idempoten
  per toko+tanggal+admin, dari nomor WhatsApp toko). Penjadwal
  Vercel Cron 00.01 WIB (`1 17 * * *` UTC) sengaja belum
  dipasang: konfigurasi cron langsung aktif begitu ter-deploy,
  jadi aktivasi menunggu function lama yang masih hidup di
  project bersama dihapus agar ringkasan tidak dobel.
- `processPujaseraQueue` / `processIndividualTenantOrder` →
  tidak dibutuhkan lagi. Audit 26 Des 2026: tidak ada penulis
  maupun pembaca `Pujaseraqueue`/`PujaseraIndividualQueue` di
  `src/` atau `scripts/` repo ini (hanya definisi function ini
  + aturan server-only di `firestore.rules`); order katalog
  F&B diproses langsung API `POST /api/catalog/order`.

Folder ini ditinggalkan sebagai arsip baca-saja agar riwayat
perilaku lama tetap bisa ditelusuri. Jangan deploy dari sini:
`firebase deploy` polos dari satu repo akan menimpa codebase
`default` project bersama. Penghapusan function lama yang
masih hidup di project bersama diatur terpisah (urutan:
pasang cron ringkasan harian sesudah `sendDailySalesSummary`
lama terhapus).
