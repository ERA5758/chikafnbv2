import { NextRequest, NextResponse } from 'next/server';
import { requireStoreAdmin } from '@/lib/server/store-admin-auth';
import { FOLLOW_UP_TOKEN_COST } from '@/lib/order-follow-up-core';

// Persetujuan "Follow Up Cerdas" toko (26 Des 2026): hanya
// owner/admin toko (atau superadmin) yang bisa menyetujui /
// mematikan, lewat kartu Follow Up Cerdas di Pengaturan.
// Default MATI untuk toko lama (field belum ada): selama mati
// teks AI + Panggil Suara server tidak jalan dan tidak ada
// potongan diam-diam. Sesudah disetujui, tiap aksi yang
// benar-benar dibuat memotong 0,1 Pradana Token; Kirim
// WhatsApp terhitung kuota WA MiraHub (kelebihan Rp20/pesan).
// Field ditulis server (Admin SDK) agar kasir tidak bisa
// menyalakan/mematikan persetujuan dari klien.

export async function GET(req: NextRequest) {
  const storeId = new URL(req.url).searchParams.get('storeId') || '';
  const auth = await requireStoreAdmin(req, storeId);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { db, store } = auth.ctx;
  // Riwayat potongan Follow Up Cerdas terakhir, terlihat tenant
  // di kartu Pengaturan (sumber: tokenAdjustments toko).
  let recentCharges: Array<Record<string, unknown>> = [];
  try {
    const snap = await db
      .collection('stores').doc(storeId).collection('tokenAdjustments')
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get();
    recentCharges = snap.docs
      .map((doc): Record<string, unknown> => ({ id: doc.id, ...(doc.data() as Record<string, unknown>) }))
      .filter((entry) => String(entry.reason || '').startsWith('Follow Up Cerdas'))
      .slice(0, 10)
      .map((entry) => ({
        id: entry.id,
        reason: entry.reason,
        amount: entry.amount,
        balanceAfter: entry.balanceAfter,
        createdAt: entry.createdAt,
      }));
  } catch (error) {
    console.error('Gagal membaca riwayat potongan follow up:', error);
  }
  return NextResponse.json({
    success: true,
    enabled: store.followUpCerdasEnabled === true,
    tokenCostPerAction: FOLLOW_UP_TOKEN_COST,
    pradanaTokenBalance:
      typeof store.pradanaTokenBalance === 'number' ? store.pradanaTokenBalance : 0,
    recentCharges,
  });
}

export async function PUT(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const storeId = String(body.storeId || '');
  const auth = await requireStoreAdmin(req, storeId);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (typeof body.enabled !== 'boolean') {
    return NextResponse.json({ error: 'enabled wajib boolean.' }, { status: 400 });
  }
  const enabled = body.enabled;
  await auth.ctx.db.collection('stores').doc(storeId).update({
    followUpCerdasEnabled: enabled,
    followUpCerdasConsentAtMs: Date.now(),
    followUpCerdasConsentByUid: auth.ctx.uid,
  });
  return NextResponse.json({ success: true, enabled });
}
