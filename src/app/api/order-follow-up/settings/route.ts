import { NextRequest, NextResponse } from 'next/server';
import { requireStoreAdmin } from '@/lib/server/store-admin-auth';
import {
  FOLLOW_UP_CONSENT_VERSION,
  FOLLOW_UP_TEXT_TOKEN_COST,
  FOLLOW_UP_TOKEN_COST_TOTAL,
  FOLLOW_UP_TTS_TOKEN_COST,
  isFollowUpConsentCurrent,
} from '@/lib/order-follow-up-core';

// Persetujuan "Follow Up Cerdas" toko (26 Des 2026): hanya
// owner/admin toko (atau superadmin) yang bisa menyetujui /
// mematikan, lewat kartu Follow Up Cerdas di Pengaturan.
// Default MATI untuk toko lama (field belum ada): selama mati
// teks AI + Panggil Suara server tidak jalan dan tidak ada
// potongan diam-diam. Tarif gabungan 0,25 Pradana Token
// (teks AI 0,1 + Panggil Suara 0,15, cache/putar ulang
// gratis); Kirim WhatsApp terhitung kuota WhatsApp MiraHub
// (rincian kuota/harga internal tidak ditampilkan ke tenant).
// Persetujuan tarif lama (enabled true tanpa
// followUpCerdasConsentVersion = versi sekarang) TIDAK
// berlaku: GET melaporkan enabled false + needsReconsent
// true, dan owner/admin menyalakan lagi di Pengaturan untuk
// menyetujui ulang tarif baru (PUT enabled true menulis
// versi sekarang). Field ditulis server (Admin SDK) agar
// kasir tidak bisa menyalakan/mematikan persetujuan dari klien.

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
  const consentCurrent = isFollowUpConsentCurrent(store);
  return NextResponse.json({
    success: true,
    // enabled = persetujuan tarif sekarang; persetujuan lama
    // tampil mati + needsReconsent agar disetujui ulang.
    enabled: consentCurrent,
    needsReconsent: store.followUpCerdasEnabled === true && !consentCurrent,
    consentVersion: FOLLOW_UP_CONSENT_VERSION,
    tokenCosts: {
      text: FOLLOW_UP_TEXT_TOKEN_COST,
      tts: FOLLOW_UP_TTS_TOKEN_COST,
      total: FOLLOW_UP_TOKEN_COST_TOTAL,
    },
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
    // Menyalakan = menyetujui tarif gabungan sekarang; tarif
    // baru di masa depan menaikkan versi dan mewajibkan
    // setuju ulang lagi. Mematikan tidak mengubah versi.
    ...(enabled
      ? { followUpCerdasConsentVersion: FOLLOW_UP_CONSENT_VERSION }
      : {}),
    followUpCerdasConsentAtMs: Date.now(),
    followUpCerdasConsentByUid: auth.ctx.uid,
  });
  return NextResponse.json({
    success: true,
    enabled,
    consentVersion: FOLLOW_UP_CONSENT_VERSION,
  });
}
