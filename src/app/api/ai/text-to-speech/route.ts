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
import { getCachedTtsAudio, synthesizeTtsAudio } from '@/lib/server/tts';
import { buildOrderReadySpeechLines } from '@/lib/tts-voice';
import { followUpChargeKey } from '@/lib/order-follow-up-core';

// Panggil Suara: suara AI konsisten dari server (26 Des 2026) —
// OpenAI gpt-4o-mini-tts voice coral speed 0,95, satu suara
// perempuan Bahasa Indonesia hangat semua toko, jeda antar-
// baris pantun/fakta, nama + nomor nota jelas di awal/akhir,
// cache privat TTL 10 menit (putar ulang di klien tidak
// memanggil server). Memotong 0,15 Pradana Token per suara yang
// benar-benar dibuat (tarif gabungan teks+suara 0,25), hanya
// sesudah owner/admin menyetujui Follow Up Cerdas tarif ini di
// Pengaturan (default mati / persetujuan tarif lama: ditolak
// tanpa potong, wajib setuju ulang). Cache hit tidak memotong;
// server gagal/key tidak
// ada -> klien fallback TTS lokal perangkat dengan
// pemberitahuan, tanpa potongan. Rate-limit 12/menit/pengguna,
// pemakaian dicatat agregat per toko.
// Tanpa konteks pesanan hanya sampel suara Pengaturan (teks
// pendek, pengguna aktif, tetap rate-limit + tercatat, tanpa
// potongan karena bukan aksi follow-up pelanggan).

export async function POST(request: NextRequest) {
  const authResult = await requireFollowUpAuth(request);
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }
  const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const storeId = typeof payload?.storeId === 'string' ? payload.storeId.trim() : '';
  const transactionId =
    typeof payload?.transactionId === 'string' ? payload.transactionId.trim() : '';
  const message = typeof payload?.message === 'string' ? payload.message.trim() : '';
  const sampleText = typeof payload?.text === 'string' ? payload.text.trim() : '';
  const requestId = typeof payload?.requestId === 'string' ? payload.requestId : '';

  const rate = checkFollowUpRateLimit('tts', authResult.uid);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: `Terlalu banyak permintaan suara. Coba lagi dalam ${rate.retryAfterSeconds} detik.` },
      { status: 429 },
    );
  }

  try {
    const { db } = getFirebaseAdmin();

    if (storeId && transactionId) {
      if (!message || message.length > 1200) {
        return NextResponse.json({ error: 'Teks panggilan tidak valid.' }, { status: 400 });
      }
      const loaded = await loadFollowUpActorContext(
        db, authResult.uid, authResult.roleClaim, storeId, transactionId,
      );
      if (!loaded.ok) {
        return NextResponse.json({ error: loaded.error }, { status: loaded.status });
      }
      const { store, transaction, customerName } = loaded.ctx;
      const speechText = buildOrderReadySpeechLines({
        customerName,
        receiptNumber: transaction.receiptNumber as number | string | undefined,
        message,
      }).join('\n');

      // Cache hit: tidak buat ulang, tidak potong.
      const cachedAudio = getCachedTtsAudio(speechText);
      if (cachedAudio) {
        await recordFollowUpUsage(db, storeId, 'ttsCacheHit', speechText.length);
        return NextResponse.json({
          audioDataUri: cachedAudio,
          cacheHit: true,
          chargedToken: 0,
        });
      }

      // Aksi berbayar: persetujuan + saldo dicek sebelum sintesis.
      const consent = checkFollowUpConsent(store, 'tts');
      if (!consent.ok) {
        return NextResponse.json(
          { error: consent.message, code: consent.code },
          { status: consent.code === 'consent_off' ? 403 : 402 },
        );
      }

      let synthesized: { audioDataUri: string; cacheHit: boolean };
      try {
        synthesized = await synthesizeTtsAudio(speechText);
      } catch (error) {
        // Provider/key gagal: tidak dipotong, klien fallback lokal.
        console.error('Sintesis TTS server gagal:', error);
        return NextResponse.json(
          { error: 'Suara server tidak tersedia saat ini.', code: 'tts_unavailable' },
          { status: 502 },
        );
      }
      if (synthesized.cacheHit) {
        await recordFollowUpUsage(db, storeId, 'ttsCacheHit', speechText.length);
        return NextResponse.json({ ...synthesized, chargedToken: 0 });
      }
      const charge = await chargeFollowUpAction(db, {
        storeId,
        transactionId,
        action: 'tts',
        chargeKey: followUpChargeKey({
          storeId, transactionId, action: 'tts', requestId,
        }),
        actorUid: authResult.uid,
      });
      if (!charge.ok) {
        return NextResponse.json(
          { error: charge.message, code: charge.code },
          { status: charge.code === 'consent_off' ? 403 : 402 },
        );
      }
      await recordFollowUpUsage(db, storeId, 'tts', speechText.length);
      return NextResponse.json({
        ...synthesized,
        chargedToken: charge.charged ? charge.chargeToken : 0,
        alreadyCharged: charge.alreadyCharged,
        pradanaTokenBalance: charge.balanceAfter,
      });
    }

    // Sampel suara Pengaturan: pengguna aktif saja, teks pendek.
    if (!sampleText || sampleText.length > 200) {
      return NextResponse.json({ error: 'Teks sampel tidak valid.' }, { status: 400 });
    }
    const userSnap = await db.collection('users').doc(authResult.uid).get();
    const user = userSnap.exists ? userSnap.data() : null;
    if (!user || user.status !== 'active') {
      return NextResponse.json({ error: 'Akun tidak aktif.' }, { status: 403 });
    }
    try {
      const { audioDataUri, cacheHit } = await synthesizeTtsAudio(sampleText);
      await recordFollowUpUsage(
        db,
        String(user.storeId || ''),
        cacheHit ? 'ttsCacheHit' : 'tts',
        sampleText.length,
      );
      return NextResponse.json({ audioDataUri, cacheHit, chargedToken: 0 });
    } catch (error) {
      console.error('Sintesis sampel TTS gagal:', error);
      return NextResponse.json(
        { error: 'Suara server tidak tersedia saat ini.', code: 'tts_unavailable' },
        { status: 502 },
      );
    }
  } catch (error) {
    console.error('Error in text-to-speech API route:', error);
    return NextResponse.json(
      { error: 'Suara server tidak tersedia saat ini.' },
      { status: 502 },
    );
  }
}
