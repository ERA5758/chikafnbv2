import { NextResponse } from 'next/server';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import {
  superappsSummaryAuth, summarizeChikaStores,
} from '@/lib/superapps-summary-core';

// GET /api/internal/superapps-summary — ringkasan read-only untuk
// dashboard SuperApps ERA5758 (Sprint 1, 27 Des 2026).
// Server-to-server, header x-superapps-secret dibandingkan
// konstan-waktu (hash) dengan env SUPERAPPS_SUMMARY_SECRET:
// env kosong = 503 nonaktif aman, secret salah/hilang = 401.
//
// Respons agregat saja, TANPA data pribadi toko/pengguna (tanpa
// nama/email/nomor), tanpa saldo token/biaya per toko, tanpa mutasi:
// { app:"chika-fnb", generatedAt:"<ISO>",
//   counts:{ stores, users, activeSubscriptions, trials,
//            expiringSoon },
//   usage:{ waUsed, aiUsed },
//   extra:{ unclassifiedStores, inactive, expired,
//           withoutSubscriptionExpiry } }
// Firestore bersama F&B+Retail: hanya toko storeType "fnb" yang
// dihitung untuk aplikasi ini (users difilter storeId toko fnb);
// toko belum terklasifikasi dilaporkan di extra, tidak ditebak.
// usage = pemakaian periode berjalan existing (YYYY-MM UTC).
// Query users gagal = counts.users dilewati, tidak dikarang.
export async function GET(req: Request) {
  const auth = superappsSummaryAuth(
    process.env.SUPERAPPS_SUMMARY_SECRET,
    req.headers.get('x-superapps-secret'),
  );
  if (auth === 'disabled') {
    return NextResponse.json({ ok: false, error: 'not_configured' }, { status: 503 });
  }
  if (auth !== 'ok') {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  if (!process.env.FIREBASE_PROJECT_ID
    || !process.env.FIREBASE_CLIENT_EMAIL
    || !process.env.FIREBASE_PRIVATE_KEY) {
    return NextResponse.json({ ok: false, error: 'not_configured' }, { status: 503 });
  }
  try {
    const { db } = getFirebaseAdmin();
    const now = Date.now();
    // Hanya field agregasi yang dibaca; identitas toko tidak ikut.
    const [storesSnap, userStoreIds] = await Promise.all([
      db.collection('stores')
        .select('storeType', 'status', 'subscriptionBilling',
          'subscriptionExpiry', 'usagePeriod',
          'whatsappUsedThisPeriod', 'aiUsedThisPeriod')
        .get(),
      db.collection('users').select('storeId').get()
        .then((snap) => snap.docs.map((d) => d.data().storeId))
        .catch(() => undefined),
    ]);
    const rows = storesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const summary = summarizeChikaStores(rows, {
      storeType: 'fnb', userStoreIds, nowMs: now,
    });
    return NextResponse.json(
      { app: 'chika-fnb', generatedAt: new Date(now).toISOString(), ...summary },
      { headers: { 'cache-control': 'private, no-store' } },
    );
  } catch {
    return NextResponse.json({ ok: false, error: 'internal' }, { status: 500 });
  }
}
