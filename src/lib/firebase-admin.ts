// Inisialisasi Firebase Admin SDK hanya ada satu, di
// src/lib/server/firebase-admin.ts (lazy, lewat getFirebaseAdmin()).
// File ini dipertahankan sebagai penunjuk agar import lama tidak
// menginisialisasi Admin SDK saat modul dimuat — itu membuat
// `next build` gagal ketika environment variable belum terpasang.
export { getFirebaseAdmin } from './server/firebase-admin';
