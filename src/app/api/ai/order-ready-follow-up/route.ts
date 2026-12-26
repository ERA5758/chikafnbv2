import { NextRequest, NextResponse } from 'next/server';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import {
  loadFollowUpActorContext,
  requireFollowUpAuth,
} from '@/lib/server/follow-up-context';
import {
  chargeFollowUpAction,
  checkFollowUpConsent,
} from '@/lib/server/follow-up-billing';
import {
  checkFollowUpRateLimit,
  recordFollowUpUsage,
} from '@/lib/server/follow-up-usage';
import { getOrderReadyFollowUp } from '@/ai/flows/order-ready-follow-up';
import { followUpChargeKey } from '@/lib/order-follow-up-core';

// Follow Up AI teks pantun/fakta (26 Des 2026): model OpenAI
// gpt-4o lewat API key platform. Memotong 0,1 Pradana Token
// per teks yang benar-benar dibuat (tarif gabungan teks+suara
// 0,25), hanya sesudah owner/admin menyetujui Follow Up Cerdas
// tarif ini di Pengaturan (default mati / persetujuan tarif
// lama: ditolak tanpa potong, modal mengarahkan ke Pengaturan
// untuk setuju ulang).
// Teks cache per transaksi (generatedFollowUpText) dikembalikan
// tanpa potong lagi kecuali forceRegenerate. Pesan template
// fallback saat AI gagal tidak dipotong. Wajib konteks
// transaksi toko sendiri yang sah, rate-limit 12/menit/
// pengguna, pemakaian dicatat agregat per toko. Data
// pelanggan/item diambil server dari transaksi.

export async function POST(request: NextRequest) {
  const authResult = await requireFollowUpAuth(request);
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }
  const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const storeId = typeof payload?.storeId === 'string' ? payload.storeId.trim() : '';
  const transactionId =
    typeof payload?.transactionId === 'string' ? payload.transactionId.trim() : '';
  const forceRegenerate = payload?.forceRegenerate === true;
  const requestId = typeof payload?.requestId === 'string' ? payload.requestId : '';
  if (!storeId || !transactionId) {
    return NextResponse.json(
      { error: 'Konteks pesanan (storeId, transactionId) wajib diisi.' },
      { status: 400 },
    );
  }
  try {
    const { db } = getFirebaseAdmin();
    const loaded = await loadFollowUpActorContext(
      db, authResult.uid, authResult.roleClaim, storeId, transactionId,
    );
    if (!loaded.ok) {
      return NextResponse.json({ error: loaded.error }, { status: loaded.status });
    }
    const { store, transaction, customerName } = loaded.ctx;

    // Cache per transaksi: tanpa buat ulang, tanpa potong,
    // tetap boleh dibaca walau persetujuan dimatikan sesudahnya.
    const cachedText = typeof transaction.generatedFollowUpText === 'string'
      ? transaction.generatedFollowUpText.trim()
      : '';
    if (cachedText && !forceRegenerate) {
      await recordFollowUpUsage(db, storeId, 'textCacheHit', cachedText.length);
      return NextResponse.json({
        followUpMessage: cachedText,
        cached: true,
        chargedToken: 0,
      });
    }

    // Aksi berbayar: persetujuan + saldo dicek sebelum AI jalan.
    const consent = checkFollowUpConsent(store, 'text');
    if (!consent.ok) {
      return NextResponse.json(
        { error: consent.message, code: consent.code },
        { status: consent.code === 'consent_off' ? 403 : 402 },
      );
    }
    const rate = checkFollowUpRateLimit('text', authResult.uid);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `Terlalu banyak permintaan Follow Up AI. Coba lagi dalam ${rate.retryAfterSeconds} detik.` },
        { status: 429 },
      );
    }

    const items = Array.isArray(transaction.items) ? transaction.items : [];
    const receiptSettings = (store.receiptSettings || {}) as Record<string, unknown>;
    const result = await getOrderReadyFollowUp({
      customerName,
      storeName: String(store.name || 'Toko'),
      itemsOrdered: items
        .map((item) => String((item as Record<string, unknown>)?.productName || ''))
        .filter(Boolean)
        .slice(0, 20),
      currentTime: new Date().toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Jakarta',
      }),
      notificationStyle: receiptSettings.notificationStyle === 'pantun' ? 'pantun' : 'fakta',
    });

    if (result.isFallback) {
      // Template cadangan, bukan teks AI: tidak dipotong.
      await recordFollowUpUsage(db, storeId, 'text', result.followUpMessage.length);
      return NextResponse.json({ ...result, cached: false, chargedToken: 0 });
    }

    const charge = await chargeFollowUpAction(db, {
      storeId,
      transactionId,
      action: 'text',
      chargeKey: followUpChargeKey({
        storeId, transactionId, action: 'text', requestId,
      }),
      actorUid: authResult.uid,
    });
    if (!charge.ok) {
      return NextResponse.json(
        { error: charge.message, code: charge.code },
        { status: charge.code === 'consent_off' ? 403 : 402 },
      );
    }
    // Cache server-side di transaksi: buka modal lagi memakai
    // teks ini tanpa buat ulang / tanpa potong lagi.
    await db.collection('stores').doc(storeId)
      .collection('transactions').doc(transactionId)
      .update({ generatedFollowUpText: result.followUpMessage })
      .catch(() => undefined);
    await recordFollowUpUsage(db, storeId, 'text', result.followUpMessage.length);
    return NextResponse.json({
      followUpMessage: result.followUpMessage,
      cached: false,
      chargedToken: charge.charged ? charge.chargeToken : 0,
      alreadyCharged: charge.alreadyCharged,
      pradanaTokenBalance: charge.balanceAfter,
    });
  } catch (error) {
    console.error('Error calling orderReadyFollowUp API route:', error);
    return NextResponse.json(
      { error: 'Gagal membuat teks follow up. Coba lagi sebentar.' },
      { status: 500 },
    );
  }
}
